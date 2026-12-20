import fs from 'node:fs';
import path from 'node:path';
import { AavError, copyFile, sha256File, writeJson } from '../lib/util.mjs';
import { findInstall } from '../lib/paths.mjs';
import { keyPath, plannedFiles, repairSource, trackList, verifyInstall } from '../lib/installer.mjs';
import { ensureGitignore } from '../lib/gitignore.mjs';

export const summary = 'Checks the installed files against the manifest hashes (--repair restores them)';
export const usage = 'aav validate [--repair] [--from <folder>] [--project] [--json]';
export const options = { repair: { type: 'boolean' }, from: { type: 'string' }, project: { type: 'boolean' }, global: { type: 'boolean' } };

export async function run(v) {
  const inst = findInstall({ project: v.project, global: v.global });
  if (!inst) throw new AavError('No installation found.');
  const { layout, manifest } = inst;
  let check = verifyInstall(layout, manifest);
  const repaired = [];
  const errors = [];
  if (v.repair) {
    for (const g of check.gitignores) {
      if (g.state !== 'ok') {
        ensureGitignore(g.dir, g.key === 'aav:' ? trackList(layout.root) : []);
        repaired.push(path.join(g.dir, '.gitignore'));
      }
    }
    const broken = [...check.missing, ...check.modified];
    if (broken.length) {
      const src = repairSource(manifest, v.from);
      if (!src) errors.push('No source to restore files from. Use --from <release or repository folder> or "aav update".');
      else {
        const { files } = plannedFiles(src, manifest.providers);
        for (const key of broken) {
          const entry = files.get(key);
          if (!entry) {
            errors.push(`The source does not have ${key}.`);
            continue;
          }
          const dest = keyPath(key, layout, check.providerMap);
          if (entry.content !== undefined) {
            fs.mkdirSync(path.dirname(dest), { recursive: true });
            fs.writeFileSync(dest, entry.content);
          } else copyFile(entry.src, dest);
          if (entry.mode && process.platform !== 'win32') fs.chmodSync(dest, entry.mode);
          manifest.files[key] = sha256File(dest);
          repaired.push(key);
        }
        writeJson(path.join(layout.root, 'manifest.json'), manifest);
      }
    }
    check = verifyInstall(layout, manifest);
  }
  const giBad = check.gitignores.filter((g) => g.state !== 'ok');
  const ok = !check.missing.length && !check.modified.length && !giBad.length && !errors.length;
  const result = {
    status: ok ? 'done' : 'failed',
    root: layout.root,
    version: manifest.version,
    missing: check.missing,
    modified: check.modified,
    gitignores: giBad.map((g) => ({ dir: g.dir, state: g.state })),
    repaired,
    errors,
  };
  const lines = [ok ? `Installation intact (${Object.keys(manifest.files).length} files).` : 'Installation has problems:'];
  for (const k of check.missing) lines.push(`  missing: ${k}`);
  for (const k of check.modified) lines.push(`  modified: ${k}`);
  for (const g of giBad) lines.push(`  .gitignore ${g.state === 'missing' ? 'missing' : 'modified'}: ${g.dir}`);
  for (const r of repaired) lines.push(`  restored: ${r}`);
  for (const e of errors) lines.push(`  ${e}`);
  if (!ok && !v.repair) lines.push('Run "aav validate --repair" to restore.');
  return { result, text: lines.join('\n') };
}
