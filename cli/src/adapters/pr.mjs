import path from 'node:path';
import { EavError, run, writeJson, writeText } from '../lib/util.mjs';
import { redact } from '../lib/secrets.mjs';
import { hunkRange, parseDiff, windowHunk } from '../lib/diff.mjs';

const TEST_RE = /(^|\/)(test|tests|__tests__|spec)\/|\.(test|spec)\.[a-z]+$/i;

// Draft text that ends up on screen or in the narration. The 'pt-BR' entry is used for pt-BR videos,
// so it stays Portuguese; every other language gets the English text.
const DRAFT_TEXT = {
  'pt-BR': {
    counts: (files, commits) => `${files} arquivos, ${commits} commits`,
    changes: (n, list) => `O PR faz ${n} mudanças. ${list}.`,
    whatChanges: 'O que muda',
    codeNarration: (file) => `Em ${file}, as linhas destacadas mostram a mudança.`,
    stepNote: 'O que entra neste trecho',
    testsNarration: (file) => `Os testes em ${file} cobrem a mudança.`,
    tests: 'Testes',
    closing: 'Esse é o resumo do PR.',
    summary: 'Resumo',
  },
  'en-US': {
    counts: (files, commits) => `${files} files, ${commits} commits`,
    changes: (n, list) => `The PR makes ${n} changes. ${list}.`,
    whatChanges: 'What changes',
    codeNarration: (file) => `In ${file}, the highlighted lines show the change.`,
    stepNote: 'What this part adds',
    testsNarration: (file) => `The tests in ${file} cover the change.`,
    tests: 'Tests',
    closing: 'That is the summary of the PR.',
    summary: 'Summary',
  },
};

function git(repo, args) {
  const r = run('git', ['-C', repo, ...args]);
  if (r.status !== 0) throw new EavError(`git ${args.join(' ')} failed: ${r.stderr.trim()}`);
  return r.stdout;
}

/**
 * PR adapter: collects the log, files and diff of base..head in a local repository,
 * masks secrets and writes inputs/pr/ and an initial analysis.json.
 */
export function collectPr({ repo, range, runDir }) {
  const m = String(range).match(/^(.+?)\.\.\.?(.+)$/);
  if (!m) throw new EavError('--pr expects base..head (e.g. main..feature/signup).');
  const [, base, head] = m;
  const repoRoot = git(repo, ['rev-parse', '--show-toplevel']).trim();
  const baseSha = git(repoRoot, ['rev-parse', '--short', base]).trim();
  const headSha = git(repoRoot, ['rev-parse', '--short', head]).trim();
  const mergeBase = git(repoRoot, ['merge-base', base, head]).trim();
  const log = git(repoRoot, ['log', '--reverse', '--format=%h%x09%s', `${mergeBase}..${head}`]).trim();
  const commits = log ? log.split('\n').map((l) => {
    const [sha, ...rest] = l.split('\t');
    return { sha, subject: redact(rest.join('\t')).text };
  }) : [];
  const rawDiff = git(repoRoot, ['diff', '--no-color', '--no-ext-diff', '-U3', `${mergeBase}..${head}`]);
  const { text: diff, count: redactions } = redact(rawDiff);
  const files = parseDiff(diff).filter((f) => !f.binary);
  const prDir = path.join(runDir, 'inputs', 'pr');
  writeText(path.join(prDir, 'diff.patch'), diff);
  writeJson(path.join(prDir, 'commits.json'), commits);
  writeJson(path.join(prDir, 'files.json'), files.map((f) => ({ path: f.path, status: f.status, additions: f.additions, deletions: f.deletions, test: TEST_RE.test(f.path) })));

  // Initial claims: one per changed hunk, with the snippet as evidence.
  const claims = [];
  let k = 0;
  for (const f of files) {
    for (const h of f.hunks) {
      k++;
      const adds = h.lines.filter((l) => l.type === 'add').length;
      const dels = h.lines.filter((l) => l.type === 'del').length;
      const lines = hunkRange(h);
      claims.push({
        id: `c${k}`,
        type: 'code',
        statement: `${f.path}${lines ? `:${lines}` : ''} ${f.status === 'added' ? 'is new' : 'changes'} (${adds} lines added, ${dels} removed)${h.header ? ` in ${h.header.trim()}` : ''}`,
        confidence: 'high',
        refs: [{ path: f.path, lines: lines ?? undefined, revision: headSha }],
      });
    }
  }
  const material = { id: 'pr', kind: 'pr', path: 'inputs/pr/diff.patch', repo: repoRoot, base, head, baseSha, headSha, commits: commits.length, files: files.length, redactions };
  const analysis = {
    schemaVersion: 1,
    subject: `PR ${base}..${head}`,
    summary: commits.map((c) => c.subject).join('; ') || 'no commits in the range',
    materials: [material.id],
    claims,
    openQuestions: [
      'What problem does the PR solve, in one sentence for someone who has not read the code?',
      'Which hunks explain the change and which are just adjustments?',
      ...(files.some((f) => TEST_RE.test(f.path)) ? [] : ['The PR does not change tests: does that need to show up in the video?']),
    ],
    draft: true,
  };
  return { material, analysis, files, commits, headSha };
}

/** Draft spec in the pr-before-after format, built from the diff. */
export function prDraft({ title, language, collected }) {
  const T = DRAFT_TEXT[language] ?? DRAFT_TEXT['en-US'];
  const { files, commits, material, headSha } = collected;
  const code = files.filter((f) => !/\.test\.|\.spec\.|(^|\/)tests?\//i.test(f.path) && f.hunks.length);
  const tests = files.filter((f) => /\.test\.|\.spec\.|(^|\/)tests?\//i.test(f.path));
  const evidence = [];
  const scenes = [];
  const evFor = (f, h, claim) => {
    const id = `ev${evidence.length + 1}`;
    evidence.push({ id, type: 'code', claim, ref: { path: f.path, lines: hunkRange(h) ?? undefined, revision: headSha } });
    return id;
  };
  scenes.push({ id: 'opening', type: 'TitleScene', duration: 5, transitionIn: 'fade', narration: `${title}.`, props: { kicker: `PR ${material.base}..${material.head}`, title, subtitle: T.counts(material.files, material.commits) } });
  const allEv = [];
  const bullets = commits.slice(0, 4).map((c) => c.subject.split(/\s+/).slice(0, 7).join(' '));
  if (bullets.length) {
    const ev = files[0]?.hunks[0] ? evFor(files[0], files[0].hunks[0], 'The PR changes these files.') : null;
    if (ev) allEv.push(ev);
    scenes.push({ id: 'summary', type: 'BulletScene', duration: 8, narration: T.changes(bullets.length, bullets.join('. ')), evidenceIds: ev ? [ev] : [], props: { title: T.whatChanges, bullets } });
  }
  for (const f of code.slice(0, 3)) {
    const h = f.hunks.reduce((a, b) => (b.lines.filter((l) => l.type !== 'ctx').length > a.lines.filter((l) => l.type !== 'ctx').length ? b : a));
    const win = windowHunk(h, 12);
    const changed = win.map((l, i) => (l.type === 'add' ? i + 1 : 0)).filter(Boolean);
    const ev = evFor(f, h, `${f.path} changes in lines ${hunkRange(h)}.`);
    allEv.push(ev);
    const firstNew = win.find((l) => l.new !== null)?.new ?? 1;
    scenes.push({
      id: `code-${scenes.length}`,
      type: 'CodeDiffScene',
      duration: 10,
      narration: T.codeNarration(path.basename(f.path)),
      evidenceIds: [ev],
      props: {
        title: path.basename(f.path),
        file: f.path,
        startLine: firstNew,
        lines: win.map((l) => ({ type: l.type, text: l.text.replace(/\t/g, '  ') })),
        steps: changed.length ? [{ at: 1.5, lines: changed.slice(0, 6), note: T.stepNote }] : [],
      },
    });
  }
  if (tests.length) {
    const t = tests[0];
    const ev = evFor(t, t.hunks[0], `${t.path} covers the change.`);
    allEv.push(ev);
    scenes.push({ id: 'tests', type: 'ResultScene', duration: 6, transitionIn: 'fade', narration: T.testsNarration(path.basename(t.path)), evidenceIds: [ev], props: { title: T.tests, points: tests.slice(0, 3).map((x) => path.basename(x.path)) } });
  } else {
    scenes.push({ id: 'closing', type: 'ResultScene', duration: 6, transitionIn: 'fade', narration: T.closing, evidenceIds: allEv.slice(0, 1), props: { title: T.summary, points: bullets.slice(0, 3) } });
  }
  return {
    schemaVersion: 1,
    meta: {
      title,
      language,
      recipe: 'pr-before-after',
      recipeReason: 'input is a PR: problem, code change and proof in the tests',
      draft: true,
      createdAt: new Date().toISOString(),
      sources: [{ kind: 'pr', ref: `${material.base}..${material.head}`, revision: headSha, note: `${material.files} files, ${material.commits} commits` }],
    },
    format: { preset: 'landscape', fps: 30 },
    theme: 'default',
    voice: null,
    assets: [],
    evidence,
    scenes,
  };
}
