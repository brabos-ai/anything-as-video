import fs from 'node:fs';
import path from 'node:path';
import { AavError, exists, readJson } from '../lib/util.mjs';
import { findInstall } from '../lib/paths.mjs';
import { keyPath } from '../lib/installer.mjs';

export const summary = 'Removes the installation (requires --force); runs/ and cache/ stay unless you use --purge';
export const usage = 'aav uninstall --force [--purge] [--project] [--json]';
export const options = { force: { type: 'boolean' }, purge: { type: 'boolean' }, project: { type: 'boolean' }, global: { type: 'boolean' } };

export async function run(v) {
  const inst = findInstall({ project: v.project, global: v.global });
  if (!inst) throw new AavError('No installation found.');
  if (!v.force) throw new AavError('Removing requires --force.', { exit: 1, code: 'missing-flag:force', hint: `Will remove ${inst.layout.root} and the aav-* skills (${inst.manifest.providers.join(', ')}).` });
  const { layout, manifest } = inst;
  const providerMap = readJson(path.join(layout.root, 'provider-map.json'));
  const skillDirs = new Set();
  for (const key of Object.keys(manifest.files)) {
    if (!key.startsWith('skills:')) continue;
    const p = keyPath(key, layout, providerMap);
    fs.rmSync(p, { force: true });
    const rel = key.split(':')[2];
    skillDirs.add(path.join(p.slice(0, p.length - rel.length), rel.split('/')[0]));
  }
  for (const d of skillDirs) fs.rmSync(d, { recursive: true, force: true });
  const kept = [];
  if (v.purge) fs.rmSync(layout.root, { recursive: true, force: true });
  else {
    for (const entry of fs.readdirSync(layout.root)) {
      if (['runs', 'cache'].includes(entry) || /\.local\./.test(entry)) {
        kept.push(path.join(layout.root, entry));
        continue;
      }
      fs.rmSync(path.join(layout.root, entry), { recursive: true, force: true });
    }
    if (!kept.length) fs.rmSync(layout.root, { recursive: true, force: true });
  }
  const result = { status: 'done', removed: layout.root, kept, note: 'The PATH line (if the installer added one) stays in your shell file; remove it if you want.' };
  const text = [`Removed: ${layout.root} and the aav-* skills.`, ...(kept.length ? [`Kept: ${kept.join(', ')} (use --purge to delete).`] : [])].join('\n');
  return { result, text, exists: exists(layout.root) };
}
