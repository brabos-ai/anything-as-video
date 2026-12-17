import path from 'node:path';
import { EavError, run, writeJson, writeText } from '../lib/util.mjs';
import { redact } from '../lib/secrets.mjs';
import { hunkRange, parseDiff, windowHunk } from '../lib/diff.mjs';

const TEST_RE = /(^|\/)(test|tests|__tests__|spec)\/|\.(test|spec)\.[a-z]+$/i;

function git(repo, args) {
  const r = run('git', ['-C', repo, ...args]);
  if (r.status !== 0) throw new EavError(`git ${args.join(' ')} falhou: ${r.stderr.trim()}`);
  return r.stdout;
}

/**
 * Adaptador de PR: coleta log, arquivos e diff de base..head num repositório local,
 * mascara segredo e escreve inputs/pr/ e um analysis.json inicial.
 */
export function collectPr({ repo, range, runDir }) {
  const m = String(range).match(/^(.+?)\.\.\.?(.+)$/);
  if (!m) throw new EavError('--pr espera base..head (ex.: main..feature/signup).');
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

  // Afirmações iniciais: uma por bloco alterado, com o trecho como prova.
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
        statement: `${f.path}${lines ? `:${lines}` : ''} ${f.status === 'added' ? 'é novo' : 'muda'} (${adds} linhas entram, ${dels} saem)${h.header ? ` em ${h.header.trim()}` : ''}`,
        confidence: 'high',
        refs: [{ path: f.path, lines: lines ?? undefined, revision: headSha }],
      });
    }
  }
  const material = { id: 'pr', kind: 'pr', path: 'inputs/pr/diff.patch', repo: repoRoot, base, head, baseSha, headSha, commits: commits.length, files: files.length, redactions };
  const analysis = {
    schemaVersion: 1,
    subject: `PR ${base}..${head}`,
    summary: commits.map((c) => c.subject).join('; ') || 'sem commits no intervalo',
    materials: [material.id],
    claims,
    openQuestions: [
      'Qual é o problema que o PR resolve, em uma frase para quem não leu o código?',
      'Quais blocos explicam a mudança e quais são só ajuste?',
      ...(files.some((f) => TEST_RE.test(f.path)) ? [] : ['O PR não muda testes: isso precisa aparecer no vídeo?']),
    ],
    draft: true,
  };
  return { material, analysis, files, commits, headSha };
}

/** Rascunho de spec no formato pr-antes-depois a partir do diff. */
export function prDraft({ title, language, collected }) {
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
  scenes.push({ id: 'abertura', type: 'TitleScene', duration: 5, transitionIn: 'fade', narration: `${title}.`, props: { kicker: `PR ${material.base}..${material.head}`, title, subtitle: `${material.files} arquivos, ${material.commits} commits` } });
  const allEv = [];
  const bullets = commits.slice(0, 4).map((c) => c.subject.split(/\s+/).slice(0, 7).join(' '));
  if (bullets.length) {
    const ev = files[0]?.hunks[0] ? evFor(files[0], files[0].hunks[0], 'O PR muda estes arquivos.') : null;
    if (ev) allEv.push(ev);
    scenes.push({ id: 'resumo', type: 'BulletScene', duration: 8, narration: `O PR faz ${bullets.length} mudanças. ${bullets.join('. ')}.`, evidenceIds: ev ? [ev] : [], props: { title: 'O que muda', bullets } });
  }
  for (const f of code.slice(0, 3)) {
    const h = f.hunks.reduce((a, b) => (b.lines.filter((l) => l.type !== 'ctx').length > a.lines.filter((l) => l.type !== 'ctx').length ? b : a));
    const win = windowHunk(h, 12);
    const changed = win.map((l, i) => (l.type === 'add' ? i + 1 : 0)).filter(Boolean);
    const ev = evFor(f, h, `${f.path} muda nas linhas ${hunkRange(h)}.`);
    allEv.push(ev);
    const firstNew = win.find((l) => l.new !== null)?.new ?? 1;
    scenes.push({
      id: `codigo-${scenes.length}`,
      type: 'CodeDiffScene',
      duration: 10,
      narration: `Em ${path.basename(f.path)}, as linhas destacadas mostram a mudança.`,
      evidenceIds: [ev],
      props: {
        title: path.basename(f.path),
        file: f.path,
        startLine: firstNew,
        lines: win.map((l) => ({ type: l.type, text: l.text.replace(/\t/g, '  ') })),
        steps: changed.length ? [{ at: 1.5, lines: changed.slice(0, 6), note: 'O que entra neste trecho' }] : [],
      },
    });
  }
  if (tests.length) {
    const t = tests[0];
    const ev = evFor(t, t.hunks[0], `${t.path} cobre a mudança.`);
    allEv.push(ev);
    scenes.push({ id: 'testes', type: 'ResultScene', duration: 6, transitionIn: 'fade', narration: `Os testes em ${path.basename(t.path)} cobrem a mudança.`, evidenceIds: [ev], props: { title: 'Testes', points: tests.slice(0, 3).map((x) => path.basename(x.path)) } });
  } else {
    scenes.push({ id: 'fechamento', type: 'ResultScene', duration: 6, transitionIn: 'fade', narration: 'Esse é o resumo do PR.', evidenceIds: allEv.slice(0, 1), props: { title: 'Resumo', points: bullets.slice(0, 3) } });
  }
  return {
    schemaVersion: 1,
    meta: {
      title,
      language,
      recipe: 'pr-antes-depois',
      recipeReason: 'entrada é um PR: problema, mudança no código e prova nos testes',
      draft: true,
      createdAt: new Date().toISOString(),
      sources: [{ kind: 'pr', ref: `${material.base}..${material.head}`, revision: headSha, note: `${material.files} arquivos, ${material.commits} commits` }],
    },
    format: { preset: 'landscape', fps: 30 },
    theme: 'default',
    voice: null,
    assets: [],
    evidence,
    scenes,
  };
}
