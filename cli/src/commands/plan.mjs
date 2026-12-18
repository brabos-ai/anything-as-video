import fs from 'node:fs';
import path from 'node:path';
import { EavError, exists, slugify, timestampId, writeJson, writeText } from '../lib/util.mjs';
import { defaultRunsDir, kitDir } from '../lib/paths.mjs';
import { ensureGitignore, gitRoot } from '../lib/gitignore.mjs';
import { collectGeneric, genericDraft } from '../adapters/generic.mjs';
import { collectPr, prDraft } from '../adapters/pr.mjs';
import { collectLogs, logDraft, looksLikeLog } from '../adapters/log.mjs';
import { collectDocs, docDraft, isDocument } from '../adapters/doc.mjs';
import { collectTerminal, recordTape, terminalDraft } from '../adapters/terminal.mjs';
import { collectTopic, topicDraft } from '../adapters/topic.mjs';
import { collectSite, siteDraft } from '../adapters/site.mjs';
import { requireEngine } from '../lib/engine.mjs';
import { schemaValidator } from '../lib/spec.mjs';
import { parseEntry, specFormats } from '../lib/format.mjs';

export const summary = 'Creates the run folder with the materials (any input); adapters read PRs, logs, documents, sites, terminal sessions and topics; --draft writes a draft spec';
export const usage = `eav plan [files | folders | URLs | "text"...] [--pr base..head --repo <folder>] [--log <file>] [--doc <file>]
         [--site <url>] [--terminal "command" ... --cwd <folder> --timeout <s>] [--tape <file.tape>] [--topic "question"]
         [--title "..."] [--lang en-US|pt-BR] [--draft] [--format 9:16|instagram-reels|1080x1620] [--variants a,b] [--out <folder>] [--json]`;
export const details = `This is part of the planning session (with network). The agent reads materials.json and analysis.json,
completes the analysis with evidence, picks the format in direction/formats.md and writes video.spec.json.
The render later reads only the run folder.

Adapters (each one only improves an input that the generic path already accepts):
  --log <file>         log with timestamps: masked copy, events.json and a timeline draft (.log files are detected)
  --doc <file>         PDF, Word, PowerPoint, Excel (needs eav setup --docs) or CSV/TSV: text, tables.json, chart draft
                       (these extensions are detected among the inputs)
  --site <url>         opens the page in the local Chromium (read only): text, headings and up to 3 screenshots
  --terminal "cmd"     runs the command (repeat the flag for several, in order) in --cwd and records its real output
  --tape <file.tape>   records a VHS tape with the VHS you installed (eav never runs "vhs publish")
  --topic "question"   a theme or theory to research; record each source with eav source add

Size (with --draft): --format sets the draft's size (an aspect like 9:16, a placement like instagram-reels, or WxH);
--variants adds more sizes rendered from the same spec. eav formats lists them all.`;
export const options = {
  pr: { type: 'string' },
  repo: { type: 'string' },
  title: { type: 'string' },
  lang: { type: 'string' },
  draft: { type: 'boolean' },
  out: { type: 'string' },
  log: { type: 'list' },
  doc: { type: 'list' },
  site: { type: 'list' },
  terminal: { type: 'multi' },
  cwd: { type: 'string' },
  timeout: { type: 'string' },
  tape: { type: 'string' },
  topic: { type: 'string' },
  format: { type: 'string' },
  variants: { type: 'string' },
  project: { type: 'boolean' },
  global: { type: 'boolean' },
};

function safeHost(raw) {
  try {
    return new URL(raw).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

export async function run(v, inputs) {
  const adapted = Boolean(v.pr || v.log?.length || v.doc?.length || v.site?.length || v.terminal?.length || v.tape || v.topic);
  if (!inputs.length && !adapted) throw new EavError('Say what to explain: files, folders, URLs, a quoted text, --pr, --log, --doc, --site, --terminal, --tape or --topic.');
  const language = v.lang ?? 'en-US';
  if (!['pt-BR', 'en-US'].includes(language)) throw new EavError('--lang accepts en-US or pt-BR.');
  // The default PR title is shown in the video, so a pt-BR video keeps a Portuguese title.
  const prHead = v.pr ? v.pr.split(/\.\.\.?/).pop() : null;
  const firstInput = String(inputs[0] ?? v.log?.[0] ?? v.doc?.[0] ?? v.site?.[0] ?? v.tape ?? v.terminal?.[0] ?? '');
  // A web address names the video by its host, so a query or fragment (often a session) never reaches the title.
  const firstName = (/^https?:\/\//i.test(firstInput) ? safeHost(firstInput) : firstInput.split(/[\\/]/).filter(Boolean).pop()) || 'video';
  const title = v.title ?? (v.pr ? (language === 'pt-BR' ? `O que muda em ${prHead}` : `What changes in ${prHead}`) : v.topic ? String(v.topic).slice(0, 60) : firstName.slice(0, 60));
  let runDir;
  if (v.out) runDir = path.resolve(v.out);
  else {
    const base = defaultRunsDir(v) ?? path.join(process.cwd(), '.eav', 'runs');
    runDir = path.join(base, `${timestampId()}-${slugify(title, 32)}`);
  }
  if (exists(runDir) && fs.readdirSync(runDir).length) throw new EavError(`The run folder already exists and is not empty: ${runDir}`);
  fs.mkdirSync(path.join(runDir, 'assets'), { recursive: true });
  // Run inside a git repository: the folder created by eav gets a .gitignore with "*"
  if (!defaultRunsDir(v) && !v.out) ensureGitignore(path.join(process.cwd(), '.eav'));
  else if (v.out && gitRoot(runDir)) ensureGitignore(runDir);

  // Files that an adapter reads better leave the generic path.
  const isFile = (p) => exists(path.resolve(p)) && fs.statSync(path.resolve(p)).isFile();
  const logFiles = [...(v.log ?? [])];
  const docFiles = [...(v.doc ?? [])];
  const rest = [];
  for (const raw of inputs) {
    if (isFile(raw) && isDocument(raw)) docFiles.push(raw);
    else if (isFile(raw) && (path.extname(raw).toLowerCase() === '.log' || (fs.statSync(path.resolve(raw)).size < 50 * 1024 * 1024 && /\.(txt|out)$/i.test(raw) && looksLikeLog(fs.readFileSync(path.resolve(raw), 'utf8'))))) logFiles.push(raw);
    else rest.push(raw);
  }
  for (const f of [...logFiles, ...docFiles, ...(v.tape ? [v.tape] : [])]) if (!isFile(f)) throw new EavError(`File not found: ${f}`);
  const kit = kitDir(v);
  const progress = [];
  const materials = collectGeneric(rest, runDir);
  const extraClaims = [];
  const extra = {};
  if (logFiles.length) extra.log = collectLogs(logFiles, runDir);
  if (docFiles.length) extra.doc = collectDocs(docFiles, runDir, { kit, opts: v });
  if (v.site?.length) extra.site = await collectSite({ urls: v.site, runDir, engine: requireEngine(v), log: (m) => progress.push(m) });
  if (v.terminal?.length) {
    const timeout = v.timeout ? Number(v.timeout) : 30;
    if (!(timeout > 0 && timeout <= 600)) throw new EavError('--timeout is in seconds, from 1 to 600.');
    extra.terminal = await collectTerminal({ commands: v.terminal, cwd: v.cwd, runDir, timeoutSeconds: timeout, log: (m) => progress.push(m) });
  }
  if (v.tape) extra.tape = recordTape({ tapeFile: v.tape, runDir, cwd: v.cwd, log: (m) => progress.push(m) });
  if (v.topic) extra.topic = collectTopic({ question: v.topic, runDir });
  for (const c of [extra.log, extra.doc, extra.site]) {
    if (!c) continue;
    materials.push(...c.materials);
    extraClaims.push(...c.claims);
  }
  if (extra.terminal) {
    materials.push(extra.terminal.material);
    extraClaims.push(...extra.terminal.claims);
  }
  if (extra.tape) materials.push(extra.tape.material);
  if (extra.topic) materials.push(extra.topic.material);
  let analysis = null;
  let collected = null;
  if (v.pr) {
    collected = collectPr({ repo: path.resolve(v.repo ?? process.cwd()), range: v.pr, runDir });
    materials.unshift(collected.material);
    analysis = collected.analysis;
    analysis.materials = materials.map((m) => m.id);
    analysis.claims.push(...extraClaims);
  } else {
    analysis = {
      schemaVersion: 1,
      subject: v.topic ?? title,
      summary: '',
      materials: materials.map((m) => m.id),
      claims: extraClaims,
      openQuestions: v.topic
        ? ['What should the viewer understand by the end of the video?', 'Which sources (primary first) support each point, and where do they disagree?']
        : ['What should the viewer understand by the end of the video?', 'Which parts of the materials prove each point?'],
      draft: true,
    };
  }
  writeJson(path.join(runDir, 'materials.json'), materials);
  writeJson(path.join(runDir, 'analysis.json'), analysis);
  const av = schemaValidator(kit, 'analysis');
  const analysisOk = av(analysis);

  let draft = null;
  if (v.draft) {
    if (collected) draft = prDraft({ title, language, collected });
    else if (extra.terminal || extra.tape) draft = terminalDraft({ title, language, collected: extra.terminal ?? null, tape: extra.tape ?? null });
    else if (extra.log) draft = logDraft({ title, language, collected: extra.log });
    else if (extra.site) draft = siteDraft({ title, language, collected: extra.site });
    else if (extra.doc) draft = docDraft({ title, language, collected: extra.doc });
    else if (extra.topic) draft = topicDraft({ title, language, collected: extra.topic });
    else draft = genericDraft({ title, language, materials, runDir });
    if (v.format || v.variants) {
      // the size the person asked for; the adapters draft 16:9
      const fps = draft.format?.fps ?? 30;
      const main = v.format ? parseEntry(v.format) : { preset: '16:9' };
      const variants = v.variants ? v.variants.split(',').map((x) => x.trim()).filter(Boolean) : [];
      draft.format = { ...main, fps, ...(variants.length ? { variants } : {}) };
      try {
        specFormats(draft, kit);
      } catch (err) {
        throw new EavError(err.message, { hint: err.hint ?? 'eav formats lists the sizes.' });
      }
    }
    writeJson(path.join(runDir, 'video.spec.json'), draft);
  }
  writeText(
    path.join(runDir, 'plan.md'),
    [
      `# Plan: ${title}`,
      '',
      `Run created at ${new Date().toISOString()}.`,
      '',
      '## Materials',
      ...materials.map((m) => `- ${m.id} (${m.kind}): ${m.path ?? m.ref}${m.redactions ? ` (${m.redactions} secrets masked)` : ''}`),
      '',
      '## Next steps (skill eav-plan)',
      '1. Complete analysis.json: every claim with evidence (code, observed, inference or web).',
      '2. Pick the format in direction/formats.md and write the script here.',
      '3. Write video.spec.json following the direction guides; remove meta.draft once reviewed.',
      '4. Run eav spec validate and eav qa --spec-only until there are no errors.',
      '5. In an isolated session: eav render <run> --offline.',
      '',
    ].join('\n'),
  );
  writeJson(path.join(runDir, 'manifest.json'), { run: path.basename(runDir), title, language, createdAt: new Date().toISOString(), inputs: materials.map((m) => m.id), draft: Boolean(draft) });
  const redactions = materials.reduce((n, m) => n + (m.redactions ?? 0), 0);
  const result = {
    status: 'done',
    run: runDir,
    materials: materials.length,
    claims: analysis.claims.length,
    redactions,
    analysisValid: analysisOk,
    spec: draft ? path.join(runDir, 'video.spec.json') : null,
    next: draft ? 'Review the draft spec (skill eav-plan) and run eav spec validate.' : 'Write analysis.json and video.spec.json (skills eav-analyze and eav-plan).',
  };
  const text = [
    `Run created: ${runDir}`,
    ...progress.map((m) => `  ${m}`),
    `  ${materials.length} materials, ${analysis.claims.length} initial claims${redactions ? `, ${redactions} secrets masked` : ''}`,
    ...materials.filter((m) => /not converted|could not convert/.test(m.note ?? '')).map((m) => `  ${m.id}: ${m.note}`),
    ...(v.topic ? ['  research the topic and record each source: eav source add <run> <url> --title "..." --quote "..." --check'] : []),
    draft ? `  draft spec: ${result.spec}` : '  no spec yet (use --draft for a draft)',
    `  next step: ${result.next}`,
  ].join('\n');
  return { result, text };
}
