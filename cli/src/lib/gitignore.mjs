import fs from 'node:fs';
import path from 'node:path';
import { run } from './util.mjs';

const HEADER = '# Gerado pelo everything-as-video. Ignora a pasta inteira, inclusive este arquivo.\n# Para versionar algo de propósito: eav config set git.track <caminho>\n';

/** Conteúdo do .gitignore: "*" e as exceções de git.track. */
export function gitignoreContent(track = []) {
  const lines = ['*'];
  for (const raw of track) {
    const rel = String(raw).replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    if (!rel || rel.includes('..')) continue;
    const parts = rel.split('/');
    for (let i = 1; i < parts.length; i++) lines.push(`!${parts.slice(0, i).join('/')}/`);
    lines.push(`!${rel}`, `!${rel}/`, `!${rel}/**`);
  }
  return HEADER + [...new Set(lines)].join('\n') + '\n';
}

export function ensureGitignore(dir, track = []) {
  const file = path.join(dir, '.gitignore');
  const want = gitignoreContent(track);
  let current = null;
  try {
    current = fs.readFileSync(file, 'utf8');
  } catch {}
  if (current === want) return { file, changed: false };
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, want);
  return { file, changed: true, created: current === null };
}

export function checkGitignore(dir, track = []) {
  const file = path.join(dir, '.gitignore');
  try {
    return fs.readFileSync(file, 'utf8') === gitignoreContent(track) ? 'ok' : 'changed';
  } catch {
    return 'missing';
  }
}

/** Raiz do repositório git que contém `dir`, ou null. */
export function gitRoot(dir) {
  let d = path.resolve(dir);
  while (!fs.existsSync(d)) d = path.dirname(d);
  const r = run('git', ['-C', d, 'rev-parse', '--show-toplevel']);
  return r.status === 0 ? r.stdout.trim() : null;
}

/** Arquivos de `dirs` que já estão versionados no git (o .gitignore não tira esses). */
export function trackedFiles(repoRoot, dirs) {
  const rels = dirs
    .map((d) => path.relative(repoRoot, d).replace(/\\/g, '/'))
    .filter((r) => r && !r.startsWith('..'));
  if (!rels.length) return [];
  const r = run('git', ['-C', repoRoot, 'ls-files', '--', ...rels]);
  return r.status === 0 ? r.stdout.split('\n').filter(Boolean) : [];
}
