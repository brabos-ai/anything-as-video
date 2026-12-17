import fs from 'node:fs';
import path from 'node:path';
import { EavError, copyFile, sha256File, writeJson } from '../lib/util.mjs';
import { findInstall } from '../lib/paths.mjs';
import { keyPath, plannedFiles, repairSource, trackList, verifyInstall } from '../lib/installer.mjs';
import { ensureGitignore } from '../lib/gitignore.mjs';

export const summary = 'Confere os arquivos instalados contra os hashes do manifesto (--repair restaura)';
export const usage = 'eav validate [--repair] [--from <pasta>] [--project] [--json]';
export const options = { repair: { type: 'boolean' }, from: { type: 'string' }, project: { type: 'boolean' }, global: { type: 'boolean' } };

export async function run(v) {
  const inst = findInstall({ project: v.project, global: v.global });
  if (!inst) throw new EavError('Nenhuma instalação encontrada.');
  const { layout, manifest } = inst;
  let check = verifyInstall(layout, manifest);
  const repaired = [];
  const errors = [];
  if (v.repair) {
    for (const g of check.gitignores) {
      if (g.state !== 'ok') {
        ensureGitignore(g.dir, g.key === 'eav:' ? trackList(layout.root) : []);
        repaired.push(path.join(g.dir, '.gitignore'));
      }
    }
    const broken = [...check.missing, ...check.modified];
    if (broken.length) {
      const src = repairSource(manifest, v.from);
      if (!src) errors.push('Sem origem para restaurar arquivos. Use --from <pasta do release ou do repositório> ou "eav update".');
      else {
        const { files } = plannedFiles(src, manifest.providers);
        for (const key of broken) {
          const entry = files.get(key);
          if (!entry) {
            errors.push(`A origem não tem ${key}.`);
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
  const lines = [ok ? `Instalação íntegra (${Object.keys(manifest.files).length} arquivos).` : 'Instalação com problemas:'];
  for (const k of check.missing) lines.push(`  faltando: ${k}`);
  for (const k of check.modified) lines.push(`  alterado: ${k}`);
  for (const g of giBad) lines.push(`  .gitignore ${g.state === 'missing' ? 'faltando' : 'alterado'}: ${g.dir}`);
  for (const r of repaired) lines.push(`  restaurado: ${r}`);
  for (const e of errors) lines.push(`  ${e}`);
  if (!ok && !v.repair) lines.push('Rode "eav validate --repair" para restaurar.');
  return { result, text: lines.join('\n') };
}
