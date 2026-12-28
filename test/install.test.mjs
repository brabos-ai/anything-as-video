import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { spawn, spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { ROOT, aav, fakeHome, json, sh, tmpDir, walkFiles } from './helpers/run.mjs';

const WIN = process.platform === 'win32';
const PRELOAD = pathToFileURL(path.join(ROOT, 'test', 'helpers', 'block-rename.mjs')).href;
const block = (points, extra = {}) => ({ NODE_OPTIONS: `--import ${PRELOAD}`, AAV_TEST_BLOCK: points, AAV_RENAME_DELAYS: '5,5', ...extra });
const USER_FILES = {
  'cache/voice/model.bin': 'model',
  'runs/r1/video.spec.json': '{"run":1}',
  'engine/node_modules/pkg/index.js': 'module',
  'themes/custom/mine.json': '{"theme":1}',
  'config.local.json': '{"note":1}',
  'engine/my.local.json': '{"note":2}',
  'notes/todo.txt': 'mine',
};

function writeFiles(dir, files) {
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
}

function installed() {
  const { home, env } = fakeHome();
  const r = aav(['install', '--providers', 'claude', '--json'], { env, cwd: home });
  assert.equal(r.code, 0, r.out);
  const root = path.join(home, '.aav');
  writeFiles(root, USER_FILES);
  const update = (extra = {}, args = ['--json']) => aav(['install', '--from', ROOT, '--providers', 'claude', ...args], { env: { ...env, ...extra }, cwd: home });
  return { home, env, root, update };
}

const snapshot = (dir) => Object.fromEntries(walkFiles(dir).map((f) => [path.relative(dir, f).replace(/\\/g, '/'), fs.readFileSync(f, 'base64')]).sort());
const leftovers = (home) => fs.readdirSync(home).filter((f) => /^\.aav\.(staging|old)-/.test(f));
const doctor = (home, env) => json(aav(['doctor', '--json'], { env, cwd: home })).checks.map(({ id, ok, detail }) => ({ id, ok, detail }));

function assertUserFiles(root) {
  for (const [rel, text] of Object.entries(USER_FILES)) assert.equal(fs.readFileSync(path.join(root, rel), 'utf8'), text, rel);
}

test('global install without a terminal and with --providers exits 0 and installs the skills', () => {
  const { home, env } = fakeHome();
  const r = aav(['install', '--providers', 'claude', '--json'], { env, cwd: home });
  assert.equal(r.code, 0, r.out);
  const res = json(r);
  assert.equal(res.status, 'done');
  assert.equal(res.aav, path.join(home, '.aav', 'bin', WIN ? 'aav.cmd' : 'aav'));
  assert.ok(fs.existsSync(res.aav));
  for (const s of ['aav-explain', 'aav-analyze', 'aav-plan', 'aav-capture', 'aav-ingest-media', 'aav-research', 'aav-terminal', 'aav-whiteboard', 'aav-social', 'aav-render', 'aav-qa']) {
    assert.ok(fs.existsSync(path.join(home, '.claude', 'skills', s, 'SKILL.md')), s);
  }
  assert.equal(fs.readFileSync(path.join(home, '.aav', '.gitignore'), 'utf8').split('\n')[0].trim().length > 0, true);
});

test('install without --providers and without a terminal exits 1 and names the flag', () => {
  const { home, env } = fakeHome();
  const r = aav(['install'], { env, cwd: home });
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /--providers/);
  assert.ok(!fs.existsSync(path.join(home, '.aav')));
});

test('install --project in a clean git repo leaves git status clean', () => {
  const { env } = fakeHome();
  const repo = tmpDir('aav-proj-');
  sh('git', ['init', '-q', repo]);
  fs.writeFileSync(path.join(repo, 'README.md'), 'x\n');
  sh('git', ['-C', repo, 'add', '.']);
  sh('git', ['-C', repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'init']);
  const r = aav(['install', '--project', '--providers', 'claude,codex', '--json'], { env, cwd: repo });
  assert.equal(r.code, 0, r.out);
  assert.ok(fs.existsSync(path.join(repo, '.aav', 'manifest.json')));
  assert.ok(fs.existsSync(path.join(repo, '.claude', 'skills', 'aav-plan', 'SKILL.md')));
  assert.ok(fs.existsSync(path.join(repo, '.agents', 'skills', 'aav-plan', 'SKILL.md')));
  assert.equal(sh('git', ['-C', repo, 'status', '--porcelain']).stdout.trim(), '');
});

test('deleting a generated .gitignore makes doctor complain and validate --repair recreates it', () => {
  const { home, env } = fakeHome();
  assert.equal(aav(['install', '--providers', 'claude'], { env, cwd: home }).code, 0);
  const gi = path.join(home, '.aav', '.gitignore');
  fs.rmSync(gi);
  const doc = aav(['doctor', '--json'], { env, cwd: home });
  const checks = json(doc).checks;
  const g = checks.find((c) => c.id === 'gitignore');
  assert.ok(g && g.status !== 'ok', JSON.stringify(g));
  const rep = aav(['validate', '--repair', '--json'], { env, cwd: home });
  assert.equal(rep.code, 0, rep.out);
  assert.ok(fs.existsSync(gi));
});

test('a hand-edited file is not overwritten without --force', () => {
  const { home, env } = fakeHome();
  assert.equal(aav(['install', '--providers', 'claude'], { env, cwd: home }).code, 0);
  const skill = path.join(home, '.claude', 'skills', 'aav-plan', 'SKILL.md');
  fs.appendFileSync(skill, '\nmy note\n');
  const r = aav(['install', '--from', ROOT, '--providers', 'claude', '--json'], { env, cwd: home });
  assert.equal(r.code, 0, r.out);
  assert.ok(json(r).conflicts.length >= 1);
  assert.match(fs.readFileSync(skill, 'utf8'), /my note/);
  const f = aav(['install', '--from', ROOT, '--providers', 'claude', '--force', '--json'], { env, cwd: home });
  assert.equal(f.code, 0, f.out);
  assert.doesNotMatch(fs.readFileSync(skill, 'utf8'), /my note/);
});

test('install.sh installs from a local zip without a terminal and fails without --providers', { skip: (WIN && 'install.sh is for Linux and macOS') || (sh('sh', ['-c', 'command -v zip']).code !== 0 && 'no zip') }, () => {
  const rel = tmpDir('aav-rel-');
  assert.equal(sh(process.execPath, ['scripts/build.mjs']).code, 0);
  const pack = sh(process.execPath, ['scripts/pack-release.mjs', '--out', rel]);
  assert.equal(pack.code, 0, pack.out);
  const zip = JSON.parse(pack.stdout.trim().split('\n').pop()).zip;
  const { home, env } = fakeHome();
  const ok = sh('sh', [path.join(ROOT, 'install.sh'), '--zip', zip, '--providers', 'codex', '--json'], { env, cwd: home });
  assert.equal(ok.code, 0, ok.out);
  const res = JSON.parse(ok.stdout);
  assert.equal(res.status, 'done');
  assert.ok(fs.existsSync(path.join(home, '.agents', 'skills', 'aav-render', 'SKILL.md')));
  assert.match(fs.readFileSync(path.join(home, '.profile'), 'utf8'), /\.aav\/bin/);
  const v = sh(res.aav, ['--version'], { env });
  assert.equal(v.code, 0, v.out);
  const { home: home2, env: env2 } = fakeHome();
  const bad = sh('sh', [path.join(ROOT, 'install.sh'), '--zip', zip], { env: env2, cwd: home2 });
  assert.equal(bad.code, 1);
  assert.match(bad.out, /--providers/);
  // a wrong checksum is rejected
  fs.writeFileSync(path.join(rel, 'SHA256SUMS'), `${'0'.repeat(64)}  ${path.basename(zip)}\n`);
  const { home: home3, env: env3 } = fakeHome();
  const sum = sh('sh', [path.join(ROOT, 'install.sh'), '--zip', zip, '--providers', 'claude'], { env: env3, cwd: home3 });
  assert.equal(sum.code, 1);
  assert.match(sum.out, /checksum/);
});

test('an update without any lock keeps the user files and leaves no leftover folder', () => {
  const { home, root, update } = installed();
  const r = update();
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(json(r).warnings, []);
  assertUserFiles(root);
  assert.deepEqual(leftovers(home), []);
});

test('a lock released during the retries does not fail the update', () => {
  const { home, root, update } = installed();
  const r = update(block('cache,runs,root,swap', { AAV_TEST_BLOCK_TIMES: '2' }));
  assert.equal(r.code, 0, r.out);
  assertUserFiles(root);
  assert.deepEqual(leftovers(home), []);
});

for (const point of ['cache', 'runs', 'root', 'swap']) {
  test(`a lock that stays on "${point}" fails and leaves the installation as it was`, () => {
    const { home, env, root, update } = installed();
    const before = snapshot(root);
    const checks = doctor(home, env);
    const r = update(block(point));
    assert.equal(r.code, 1, r.out);
    const res = json(r);
    assert.equal(res.status, 'failed');
    assert.equal(res.code, 'install-blocked');
    const folder = point === 'cache' || point === 'runs' ? path.join(root, point) : root;
    assert.ok(res.error.includes(`${folder} is in use (EPERM)`), res.error);
    assert.match(res.hint, /Chrome.*Python.*terminal.*antivirus.*again/);
    assert.deepEqual(snapshot(root), before);
    assert.deepEqual(leftovers(home), []);
    assert.deepEqual(doctor(home, env), checks);

    const text = update(block(point), []);
    assert.equal(text.code, 1, text.out);
    assert.match(text.stderr, /^aav: Could not install: .* is in use/);
    assert.doesNotMatch(text.out, /\n\s+at /);
  });
}

test('a fresh install that cannot be swapped in leaves nothing behind', () => {
  const { home, env } = fakeHome();
  const r = aav(['install', '--providers', 'claude', '--json'], { env: { ...env, ...block('swap') }, cwd: home });
  assert.equal(r.code, 1, r.out);
  assert.equal(json(r).code, 'install-blocked');
  assert.ok(!fs.existsSync(path.join(home, '.aav')));
  assert.deepEqual(leftovers(home), []);
});

/** What the previous installer left when it failed: folders moved to staging, copies of the rest. */
function orphanStaging(home, root) {
  const orphan = path.join(home, '.aav.staging-999999999');
  for (const d of ['cache', 'runs', 'engine/node_modules', 'engine/my.local.json', 'themes/custom', 'notes']) {
    fs.mkdirSync(path.dirname(path.join(orphan, d)), { recursive: true });
    fs.renameSync(path.join(root, d), path.join(orphan, d));
  }
  writeFiles(orphan, { 'schemas/from-another-version.json': '{}', 'config.local.json': USER_FILES['config.local.json'] });
  return orphan;
}

test('the next install recovers what a leftover staging folder holds and says so', () => {
  const { home, root, update } = installed();
  orphanStaging(home, root);
  writeFiles(root, { 'runs/r2/video.spec.json': '{"run":2}' });
  const r = update();
  assert.equal(r.code, 0, r.out);
  const warning = json(r).warnings.join('\n');
  for (const item of ['cache/', 'runs/r1/', 'engine/node_modules/', 'engine/my.local.json', 'themes/custom/', 'notes/']) assert.ok(warning.includes(item), `${item}: ${warning}`);
  assertUserFiles(root);
  assert.equal(fs.readFileSync(path.join(root, 'runs', 'r2', 'video.spec.json'), 'utf8'), '{"run":2}');
  assert.deepEqual(leftovers(home), []);
});

test('recovery never overwrites and keeps the leftover folder that has other versions', () => {
  const { home, root, update } = installed();
  const orphan = orphanStaging(home, root);
  writeFiles(root, { 'runs/r1/video.spec.json': '{"run":"newer"}', 'config.local.json': '{"note":"newer"}' });
  const r = update();
  assert.equal(r.code, 0, r.out);
  assert.match(json(r).warnings.join('\n'), /Kept .*runs\/r1\/video\.spec\.json.*nothing was overwritten/);
  assert.equal(fs.readFileSync(path.join(root, 'runs', 'r1', 'video.spec.json'), 'utf8'), '{"run":"newer"}');
  assert.equal(fs.readFileSync(path.join(root, 'config.local.json'), 'utf8'), '{"note":"newer"}');
  assert.equal(fs.readFileSync(path.join(orphan, 'runs', 'r1', 'video.spec.json'), 'utf8'), USER_FILES['runs/r1/video.spec.json']);
});

test('recovery keeps a different version of a user file outside runs, themes/custom and *.local.*', () => {
  const { home, root, update } = installed();
  const orphan = path.join(home, '.aav.staging-999999999');
  writeFiles(root, { 'notes/n': 'a' });
  writeFiles(orphan, { 'notes/n': 'b' });
  const r = update();
  assert.equal(r.code, 0, r.out);
  assert.match(json(r).warnings.join('\n'), /Kept .*notes\/n.*nothing was overwritten/);
  assert.equal(fs.readFileSync(path.join(root, 'notes', 'n'), 'utf8'), 'a');
  assert.equal(fs.readFileSync(path.join(orphan, 'notes', 'n'), 'utf8'), 'b');
});

test('an install interrupted in the middle of the swap is recovered', () => {
  const { home, root, update } = installed();
  fs.renameSync(root, path.join(home, '.aav.old-999999999'));
  const r = update();
  assert.equal(r.code, 0, r.out);
  assert.match(json(r).warnings.join('\n'), /Recovered the previous installation/);
  assertUserFiles(root);
  assert.deepEqual(leftovers(home), []);
});

test('a leftover folder that cannot be recovered yet is kept, and the next install finishes', () => {
  const { home, root, update } = installed();
  const orphan = orphanStaging(home, root);
  const r = update(block('orphan'));
  assert.equal(r.code, 1, r.out);
  assert.equal(json(r).code, 'install-blocked');
  assert.ok(fs.existsSync(path.join(orphan, 'runs', 'r1')));
  const again = update();
  assert.equal(again.code, 0, again.out);
  assertUserFiles(root);
  assert.deepEqual(leftovers(home), []);
});

/** Holds a file with no sharing, as another Windows process would. Resolves once it is locked. */
function holdFile(file, { releaseAfterStaging = null } = {}) {
  const script = [
    "$f = [System.IO.File]::Open($env:AAV_HOLD_FILE, 'Open', 'Read', 'None')",
    "[Console]::Out.WriteLine('locked')",
    releaseAfterStaging
      ? "while (-not (Get-ChildItem -LiteralPath $env:AAV_HOLD_HOME -Filter '.aav.staging-*' -Force)) { Start-Sleep -Milliseconds 20 }; Start-Sleep -Milliseconds 1500; $f.Close()"
      : 'Start-Sleep -Seconds 120',
  ].join('; ');
  const child = spawn('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], {
    env: { ...process.env, AAV_HOLD_FILE: file, AAV_HOLD_HOME: releaseAfterStaging ?? '' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const exited = new Promise((resolve) => child.on('exit', resolve));
  const stop = () => {
    child.kill();
    return exited;
  };
  return new Promise((resolve, reject) => {
    child.stdout.on('data', (d) => String(d).includes('locked') && resolve({ stop }));
    child.on('error', reject);
    child.on('exit', (code) => reject(new Error(`the file holder exited early (${code})`)));
  });
}

const winOnly = { skip: !WIN && 'needs Windows file locking' };

test('Windows: a file open in cache and released during the retries does not fail the update', winOnly, async (t) => {
  const { home, root, update } = installed();
  const holder = await holdFile(path.join(root, 'cache', 'voice', 'model.bin'), { releaseAfterStaging: home });
  t.after(holder.stop);
  const r = update({ AAV_RENAME_DELAYS: Array(60).fill(250).join(',') });
  assert.equal(r.code, 0, r.out);
  assertUserFiles(root);
  assert.deepEqual(leftovers(home), []);
});

test('Windows: a file open in cache the whole time fails with exit 1 and JSON', winOnly, async (t) => {
  const { home, root, update } = installed();
  const holder = await holdFile(path.join(root, 'cache', 'voice', 'model.bin'));
  t.after(holder.stop);
  const r = update({ AAV_RENAME_DELAYS: '100,100' });
  assert.equal(r.code, 1, r.out);
  const res = json(r);
  assert.equal(res.code, 'install-blocked');
  assert.ok(res.error.includes(path.join(root, 'cache')), res.error);
  await holder.stop();
  assertUserFiles(root);
  assert.deepEqual(leftovers(home), []);
});

/** JSON from stdout; a failure shows everything install.ps1 printed, stderr included. */
function psJson(r) {
  try {
    return json(r);
  } catch (err) {
    return assert.fail(`stdout is not JSON (${err.message}), exit ${r.code}:\n${r.out}`);
  }
}

// Strip PSModulePath so Windows PowerShell 5.1 does not inherit PowerShell 7's module path on CI.
function psEnv(extra = {}) {
  const env = { ...process.env, ...extra };
  for (const k of Object.keys(env)) {
    if (k.toLowerCase() === 'psmodulepath') delete env[k];
  }
  return env;
}

function runPs(shell, args, { cwd = ROOT, env = {}, timeout = 600000 } = {}) {
  const r = spawnSync(shell, args, { cwd, env: psEnv(env), stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', timeout });
  return { code: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '', out: (r.stdout ?? '') + (r.stderr ?? '') };
}

// Windows PowerShell 5.1 and PowerShell 7+ differ in how they handle native output and errors: test both.
for (const shell of ['powershell', 'pwsh']) {
  const found = WIN && runPs(shell, ['-NoProfile', '-Command', 'exit 0']).code === 0;
  const opts = { skip: !found && (WIN ? `${shell} is not installed` : 'needs Windows file locking') };

  test(`Windows: install.ps1 -Json reports a blocked install as JSON with exit 1 (${shell})`, opts, async (t) => {
    assert.equal(sh(process.execPath, ['scripts/build.mjs']).code, 0);
    const pkg = tmpDir('aav-pkg-');
    fs.cpSync(path.join(ROOT, 'kit'), path.join(pkg, 'kit'), { recursive: true });
    fs.copyFileSync(path.join(ROOT, 'dist', 'aav.mjs'), path.join(pkg, 'aav.mjs'));
    const zip = path.join(tmpDir('aav-rel-'), 'aav.zip');
    const packed = runPs(shell, ['-NoProfile', '-Command', 'Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::CreateFromDirectory($env:AAV_PKG, $env:AAV_PKG_ZIP)'], { env: { AAV_PKG: pkg, AAV_PKG_ZIP: zip } });
    assert.equal(packed.code, 0, packed.out);
    const { home, env, root } = installed();
    const holder = await holdFile(path.join(root, 'cache', 'voice', 'model.bin'));
    t.after(holder.stop);
    const r = runPs(shell, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(ROOT, 'install.ps1'), '-Zip', zip, '-Providers', 'claude', '-NoPath', '-Json'], { env: { ...env, AAV_RENAME_DELAYS: '100,100' }, cwd: home });
    assert.equal(r.code, 1, r.out);
    assert.equal(psJson(r).code, 'install-blocked', r.out);
  });
}
