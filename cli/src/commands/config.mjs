import path from 'node:path';
import { AavError, readJson, writeJson } from '../lib/util.mjs';
import { findInstall } from '../lib/paths.mjs';
import { trackList } from '../lib/installer.mjs';
import { ensureGitignore } from '../lib/gitignore.mjs';

export const summary = 'Shows or changes config.local.json (e.g. aav config set git.track themes/custom)';
export const usage = 'aav config show | aav config set <key> <value> | aav config unset <key> [--project] [--json]';
export const details = 'Keys: git.track (comma-separated list, creates exceptions in the .gitignore), render.quality (draft, looks, delivery), theme.';
export const options = { project: { type: 'boolean' }, global: { type: 'boolean' } };

const LIST_KEYS = new Set(['git.track']);

export async function run(v, pos) {
  const inst = findInstall({ project: v.project, global: v.global });
  if (!inst) throw new AavError('No installation found.');
  const file = path.join(inst.layout.root, 'config.local.json');
  const cfg = readJson(file) ?? {};
  const [action = 'show', key, ...valueParts] = pos;
  if (action === 'show') return { result: { status: 'done', file, config: cfg, manifest: inst.manifest }, text: JSON.stringify({ config: cfg, version: inst.manifest.version, scope: inst.manifest.scope, providers: inst.manifest.providers, source: inst.manifest.source }, null, 2) };
  if (!key) throw new AavError(`Usage: ${usage}`);
  const parts = key.split('.');
  let node = cfg;
  for (const p of parts.slice(0, -1)) node = node[p] ??= {};
  const last = parts.at(-1);
  if (action === 'set') {
    const raw = valueParts.join(' ');
    if (!raw) throw new AavError(`Missing the value for ${key}.`);
    node[last] = LIST_KEYS.has(key) ? raw.split(',').map((s) => s.trim()).filter(Boolean) : raw;
  } else if (action === 'unset') delete node[last];
  else throw new AavError(`Unknown action: ${action}. Use show, set or unset.`);
  writeJson(file, cfg);
  if (key.startsWith('git.')) ensureGitignore(inst.layout.root, trackList(inst.layout.root));
  return { result: { status: 'done', file, config: cfg }, text: `${key} updated in ${file}` };
}
