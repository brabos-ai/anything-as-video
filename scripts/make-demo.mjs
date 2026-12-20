// Builds the demo video of the example PR, going through the real flow:
// example repository -> aav plan --pr -> reviewed spec -> aav diagram -> aav render --offline.
// Usage: node scripts/make-demo.mjs [output-folder] [--quality draft|looks|delivery] [--no-offline]
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makePrRepo } from '../test/fixtures/pr-repo.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args.splice(i, 2)[1] : undefined;
};
const quality = flag('--quality') ?? 'looks';
const offline = !args.includes('--no-offline');
const out = path.resolve(args.find((a) => !a.startsWith('--')) ?? path.join(ROOT, 'demo-out', 'pr-demo'));
const aav = (...a) => {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'cli', 'bin', 'aav.mjs'), ...a], { stdio: 'inherit' });
  if (r.status !== 0) process.exit(r.status ?? 1);
};

fs.rmSync(out, { recursive: true, force: true });
const repo = makePrRepo(fs.mkdtempSync(path.join(os.tmpdir(), 'aav-fixture-')));
console.log(`Example repository: ${repo.dir} (${repo.range})`);
aav('plan', '--pr', repo.range, '--repo', repo.dir, '--title', 'Signup with validated email', '--out', out);
// The agent's role in the planning session: reviewed spec and a diagram generated locally
fs.copyFileSync(path.join(ROOT, 'examples', 'pr-demo', 'video.spec.json'), path.join(out, 'video.spec.json'));
aav('diagram', path.join(ROOT, 'examples', 'pr-demo', 'answers.mmd'), '--run', out, '--id', 'answers');
aav('spec', 'validate', out);
aav('render', out, '--quality', quality, ...(offline ? ['--offline'] : []));
console.log(`\nDemo ready at ${path.join(out, 'video.mp4')}`);
