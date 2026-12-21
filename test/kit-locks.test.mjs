import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

// aav setup refuses a lock file whose sha256 differs from the pin in the kit,
// so every change to a package-lock.json in the kit must update its pin too.
const KIT = path.resolve('kit/.aav');
const sha = (rel) => createHash('sha256').update(fs.readFileSync(path.join(KIT, rel))).digest('hex');
const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(KIT, rel), 'utf8'));

test('deps.lock.json pins the sha256 of engine/package-lock.json', () => {
  const engine = readJson('deps/deps.lock.json').items.engine;
  assert.equal(engine.sha256, sha(engine.path), 'update items.engine.sha256 in kit/.aav/deps/deps.lock.json');
});

test('deps.lock.json lists every engine dependency with its locked version', () => {
  const engine = readJson('deps/deps.lock.json').items.engine;
  const lock = readJson(engine.path);
  const deps = lock.packages[''].dependencies ?? {};
  const listed = Object.fromEntries(Object.entries(engine.packages).map(([name, p]) => [name, p.version]));
  const locked = Object.fromEntries(Object.keys(deps).map((name) => [name, lock.packages[`node_modules/${name}`].version]));
  assert.deepEqual(listed, locked);
});

test('transcribe.lock.json pins the sha256 of transcribe/package-lock.json', () => {
  const pkg = readJson('transcribe/transcribe.lock.json').package;
  assert.equal(pkg.lockSha256, sha(pkg.lock), 'update package.lockSha256 in kit/.aav/transcribe/transcribe.lock.json');
});

test('deps.lock.json pins a uv asset for each supported platform', async () => {
  const { uvAsset } = await import('../cli/src/lib/uv.mjs');
  const uv = readJson('deps/deps.lock.json').items.uv;
  for (const [platform, arch] of [['win32', 'x64'], ['win32', 'arm64'], ['linux', 'x64'], ['linux', 'arm64'], ['darwin', 'x64'], ['darwin', 'arm64']]) {
    const asset = uvAsset(uv, platform, arch);
    assert.ok(asset, `${platform}-${arch}`);
    assert.match(asset.sha256, /^[0-9a-f]{64}$/);
    assert.equal(asset.url, `${uv.source}/${uv.version}/${asset.file}`);
  }
  assert.equal(uvAsset(uv, 'win32', 'x64').file, 'uv-x86_64-pc-windows-msvc.zip');
  assert.equal(uvAsset(uv, 'freebsd', 'x64'), null);
});
