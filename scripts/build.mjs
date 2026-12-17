// Empacota o CLI num único arquivo (dist/eav.mjs) com esbuild.
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
await build({
  entryPoints: [path.join(ROOT, 'cli', 'bin', 'eav.mjs')],
  outfile: path.join(ROOT, 'dist', 'eav.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  legalComments: 'eof',
  banner: { js: `// everything-as-video ${pkg.version}. Código gerado por scripts/build.mjs; edite cli/src.\nimport { createRequire as __eavCreateRequire } from 'node:module';\nconst require = __eavCreateRequire(import.meta.url);` },
  logLevel: 'warning',
});
console.log(`dist/eav.mjs pronto (${(fs.statSync(path.join(ROOT, 'dist', 'eav.mjs')).size / 1024).toFixed(0)} KB)`);
