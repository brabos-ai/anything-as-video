import fs from 'node:fs';
import path from 'node:path';
import { EavError, exists, slugify, timestampId, writeJson, writeText } from '../lib/util.mjs';
import { defaultRunsDir, kitDir } from '../lib/paths.mjs';
import { ensureGitignore, gitRoot } from '../lib/gitignore.mjs';
import { collectGeneric, genericDraft } from '../adapters/generic.mjs';
import { collectPr, prDraft } from '../adapters/pr.mjs';
import { schemaValidator } from '../lib/spec.mjs';

export const summary = 'Creates the run folder with the materials (any input) and, with --pr, collects the diff; --draft writes a draft spec';
export const usage = 'eav plan [files | folders | URLs | "text"...] [--pr base..head --repo <folder>] [--title "..."] [--lang en-US|pt-BR] [--draft] [--out <folder>] [--json]';
export const details = `This is part of the planning session (with network). The agent reads materials.json and analysis.json,
completes the analysis with evidence, picks the format in direction/formats.md and writes video.spec.json.
The render later reads only the run folder.`;
export const options = {
  pr: { type: 'string' },
  repo: { type: 'string' },
  title: { type: 'string' },
  lang: { type: 'string' },
  draft: { type: 'boolean' },
  out: { type: 'string' },
  project: { type: 'boolean' },
  global: { type: 'boolean' },
};

export async function run(v, inputs) {
  if (!inputs.length && !v.pr) throw new EavError('Say what to explain: files, folders, URLs, a quoted text or --pr base..head.');
  const language = v.lang ?? 'en-US';
  if (!['pt-BR', 'en-US'].includes(language)) throw new EavError('--lang accepts en-US or pt-BR.');
  // The default PR title is shown in the video, so a pt-BR video keeps a Portuguese title.
  const prHead = v.pr ? v.pr.split(/\.\.\.?/).pop() : null;
  const title = v.title ?? (v.pr ? (language === 'pt-BR' ? `O que muda em ${prHead}` : `What changes in ${prHead}`) : String(inputs[0]).split(/[\\/]/).pop().slice(0, 60));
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

  const materials = collectGeneric(inputs, runDir);
  let analysis = null;
  let collected = null;
  if (v.pr) {
    collected = collectPr({ repo: path.resolve(v.repo ?? process.cwd()), range: v.pr, runDir });
    materials.unshift(collected.material);
    analysis = collected.analysis;
    analysis.materials = materials.map((m) => m.id);
  } else {
    analysis = {
      schemaVersion: 1,
      subject: title,
      summary: '',
      materials: materials.map((m) => m.id),
      claims: [],
      openQuestions: ['What should the viewer understand by the end of the video?', 'Which parts of the materials prove each point?'],
      draft: true,
    };
  }
  writeJson(path.join(runDir, 'materials.json'), materials);
  writeJson(path.join(runDir, 'analysis.json'), analysis);
  const kit = kitDir(v);
  const av = schemaValidator(kit, 'analysis');
  const analysisOk = av(analysis);

  let draft = null;
  if (v.draft) {
    draft = collected ? prDraft({ title, language, collected }) : genericDraft({ title, language, materials, runDir });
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
    `  ${materials.length} materials, ${analysis.claims.length} initial claims${redactions ? `, ${redactions} secrets masked` : ''}`,
    draft ? `  draft spec: ${result.spec}` : '  no spec yet (use --draft for a draft)',
    `  next step: ${result.next}`,
  ].join('\n');
  return { result, text };
}
