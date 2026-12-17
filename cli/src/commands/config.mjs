import path from 'node:path';
import { EavError, readJson, writeJson } from '../lib/util.mjs';
import { findInstall } from '../lib/paths.mjs';
import { trackList } from '../lib/installer.mjs';
import { ensureGitignore } from '../lib/gitignore.mjs';

export const summary = 'Mostra ou muda config.local.json (ex.: eav config set git.track themes/custom)';
export const usage = 'eav config show | eav config set <chave> <valor> | eav config unset <chave> [--project] [--json]';
export const details = 'Chaves: git.track (lista separada por vírgula, gera exceções no .gitignore), render.quality (draft, looks, delivery), theme.';
export const options = { project: { type: 'boolean' }, global: { type: 'boolean' } };

const LIST_KEYS = new Set(['git.track']);

export async function run(v, pos) {
  const inst = findInstall({ project: v.project, global: v.global });
  if (!inst) throw new EavError('Nenhuma instalação encontrada.');
  const file = path.join(inst.layout.root, 'config.local.json');
  const cfg = readJson(file) ?? {};
  const [action = 'show', key, ...valueParts] = pos;
  if (action === 'show') return { result: { status: 'done', file, config: cfg, manifest: inst.manifest }, text: JSON.stringify({ config: cfg, version: inst.manifest.version, scope: inst.manifest.scope, providers: inst.manifest.providers, source: inst.manifest.source }, null, 2) };
  if (!key) throw new EavError(`Uso: ${usage}`);
  const parts = key.split('.');
  let node = cfg;
  for (const p of parts.slice(0, -1)) node = node[p] ??= {};
  const last = parts.at(-1);
  if (action === 'set') {
    const raw = valueParts.join(' ');
    if (!raw) throw new EavError(`Falta o valor de ${key}.`);
    node[last] = LIST_KEYS.has(key) ? raw.split(',').map((s) => s.trim()).filter(Boolean) : raw;
  } else if (action === 'unset') delete node[last];
  else throw new EavError(`Ação desconhecida: ${action}. Use show, set ou unset.`);
  writeJson(file, cfg);
  if (key.startsWith('git.')) ensureGitignore(inst.layout.root, trackList(inst.layout.root));
  return { result: { status: 'done', file, config: cfg }, text: `${key} atualizado em ${file}` };
}
