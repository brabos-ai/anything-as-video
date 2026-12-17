// Builds the release zip: eav.mjs + kit/ + VERSION.json, plus SHA256SUMS next to it.
// Usage: node scripts/pack-release.mjs [--channel stable|beta|main] [--out release]
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opt = (n, d) => {
  const i = args.indexOf(n);
  return i >= 0 ? args[i + 1] : d;
};
const channel = opt('--channel', 'stable');
const outDir = path.resolve(opt('--out', path.join(ROOT, 'release')));
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const commit = (() => {
  try {
    return execFileSync('git', ['-C', ROOT, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim();
  } catch {
    return null;
  }
})();
const bundle = path.join(ROOT, 'dist', 'eav.mjs');
if (!fs.existsSync(bundle)) {
  console.error('Missing dist/eav.mjs: run npm run build.');
  process.exit(1);
}
const name = `everything-as-video-${pkg.version}${channel === 'stable' ? '' : `-${channel}`}`;
const stage = path.join(outDir, name);
fs.rmSync(stage, { recursive: true, force: true });
fs.mkdirSync(stage, { recursive: true });
fs.copyFileSync(bundle, path.join(stage, 'eav.mjs'));
fs.cpSync(path.join(ROOT, 'kit'), path.join(stage, 'kit'), { recursive: true });
for (const f of ['README.md', 'THIRD_PARTY_NOTICES.md', 'install.sh', 'install.ps1']) {
  if (fs.existsSync(path.join(ROOT, f))) fs.copyFileSync(path.join(ROOT, f), path.join(stage, f));
}
fs.writeFileSync(path.join(stage, 'VERSION.json'), JSON.stringify({ version: pkg.version, channel, commit, builtAt: new Date().toISOString() }, null, 2) + '\n');
const zip = path.join(outDir, `${name}.zip`);
fs.rmSync(zip, { force: true });
execFileSync('zip', ['-qr', zip, '.'], { cwd: stage });
const sum = createHash('sha256').update(fs.readFileSync(zip)).digest('hex');
fs.writeFileSync(path.join(outDir, 'SHA256SUMS'), `${sum}  ${path.basename(zip)}\n`);
fs.rmSync(stage, { recursive: true, force: true });
console.log(JSON.stringify({ zip, sha256: sum, version: pkg.version, channel, commit }));
