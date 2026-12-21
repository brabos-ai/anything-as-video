import fs from 'node:fs';
import path from 'node:path';
import { AavError, exists, readJson, run, sha256File, which } from './util.mjs';
import { findInstall, globalRoot } from './paths.mjs';
import { extractArchive } from './github.mjs';

// uv gives the voice a Python it supports when the system has none (kokoro-onnx needs < 3.14).
// A uv already on PATH is used as is. Otherwise setup downloads the release pinned in
// deps/deps.lock.json (items.uv, sha256 per platform) into <install>/cache/uv, and that uv keeps
// its Pythons and cache in the same folder: nothing goes on PATH and no system Python changes.

/** Folder for the uv that aav downloads: AAV_UV_DIR, <install>/cache/uv or ~/.aav/cache/uv. */
export function uvDir(opts = {}) {
  if (process.env.AAV_UV_DIR) return path.resolve(process.env.AAV_UV_DIR);
  const inst = findInstall(opts);
  return path.join(inst ? inst.layout.root : globalRoot(), 'cache', 'uv');
}

/** The release asset for this platform, or null when the lock has none. */
export function uvAsset(lock, platform = process.platform, arch = process.arch) {
  const os = { win32: 'pc-windows-msvc', linux: 'unknown-linux-gnu', darwin: 'apple-darwin' }[platform];
  const cpu = { x64: 'x86_64', arm64: 'aarch64' }[arch];
  if (!os || !cpu) return null;
  const file = `uv-${cpu}-${os}.${platform === 'win32' ? 'zip' : 'tar.gz'}`;
  const sha256 = lock?.assets?.[file];
  return sha256 ? { file, sha256, url: `${lock.source}/${lock.version}/${file}` } : null;
}

/** Environment that keeps a downloaded uv inside its folder. */
export function uvEnv(dir) {
  return {
    ...process.env,
    UV_PYTHON_INSTALL_DIR: path.join(dir, 'python'),
    UV_CACHE_DIR: path.join(dir, 'cache'),
    UV_NO_MODIFY_PATH: '1',
  };
}

function findFile(dir, name) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      const hit = findFile(p, name);
      if (hit) return hit;
    } else if (e.name === name) return p;
  }
  return null;
}

/**
 * A uv to use: the one on PATH ({ bin, env: undefined, own: false }), the one aav downloaded
 * earlier, or a new download of the pinned release ({ bin, env, own: true }). Null when this
 * platform has no pinned asset.
 */
export function ensureUv({ kit, opts = {}, log = () => {} }) {
  const system = which('uv');
  if (system) return { bin: system, env: undefined, own: false };
  const dir = uvDir(opts);
  const name = process.platform === 'win32' ? 'uv.exe' : 'uv';
  const bin = path.join(dir, 'bin', name);
  if (exists(bin)) return { bin, env: uvEnv(dir), own: true };
  const lock = readJson(path.join(kit, 'deps', 'deps.lock.json'))?.items?.uv;
  const asset = uvAsset(lock);
  if (!asset) return null;
  log(`downloading uv ${lock.version} (pinned sha256) into ${dir}`);
  const tmp = path.join(dir, 'download');
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(tmp, { recursive: true, mode: 0o700 });
  const archive = path.join(tmp, asset.file);
  const r = run('curl', ['-fsSL', '--retry', '3', '-o', archive, asset.url]);
  if (r.missing) throw new AavError('Downloading uv needs curl.');
  if (r.status !== 0) {
    throw new AavError(`could not download ${asset.url}: ${r.stderr.trim().slice(-300)}`, { code: 'uv-download', hint: `Check that the network allows ${(lock.hosts ?? ['github.com']).join(', ')}.` });
  }
  const got = sha256File(archive);
  if (got !== asset.sha256) {
    fs.rmSync(tmp, { recursive: true, force: true });
    throw new AavError(`${asset.file} has sha256 ${got}, expected ${asset.sha256}.`, { code: 'uv-hash' });
  }
  extractArchive(archive, path.join(tmp, 'x'));
  const found = findFile(path.join(tmp, 'x'), name);
  if (!found) throw new AavError(`${asset.file} has no ${name}.`);
  fs.mkdirSync(path.dirname(bin), { recursive: true });
  fs.copyFileSync(found, bin);
  fs.chmodSync(bin, 0o755);
  fs.rmSync(tmp, { recursive: true, force: true });
  return { bin, env: uvEnv(dir), own: true };
}
