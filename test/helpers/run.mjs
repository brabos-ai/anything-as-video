import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeFixtures } from '../../scripts/make-fixtures.mjs';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const AAV = path.join(ROOT, 'cli', 'bin', 'aav.mjs');

// The example specs point to a sample reel and a mocked screen that are drawn with FFmpeg
// (the repository holds no media). Draw them once, before any test reads the examples.
try {
  makeFixtures({ quiet: true });
} catch (e) {
  console.warn(`example media not drawn: ${e.message}`);
}

const TMP_DIRS = [];
process.on('exit', () => {
  for (const d of TMP_DIRS) {
    // A transient antivirus lock on Windows must not break the exit of the test process.
    try {
      fs.rmSync(d, { recursive: true, force: true, maxRetries: 3 });
    } catch {}
  }
});

/** Isolated temporary folder, deleted when the process ends. */
export function tmpDir(prefix = 'aav-test-') {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  TMP_DIRS.push(d);
  return d;
}

/** Fake HOME so nothing touches the real HOME. */
export function fakeHome() {
  const home = tmpDir('aav-home-');
  return { home, env: { HOME: home, USERPROFILE: home, AAV_USER_HOME: home, AAV_HOME: '', AAV_PROVIDERS: '', AAV_YES: '' } };
}

/** Runs aav with stdin closed (no terminal), as in an agent or CI. */
export function aav(args, { cwd = ROOT, env = {}, timeout = 600000 } = {}) {
  const r = spawnSync(process.execPath, [AAV, ...args], {
    cwd,
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
    encoding: 'utf8',
    timeout,
  });
  return { code: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '', out: (r.stdout ?? '') + (r.stderr ?? '') };
}

export function sh(cmd, args, { cwd = ROOT, env = {}, timeout = 600000 } = {}) {
  const r = spawnSync(cmd, args, { cwd, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', timeout });
  return { code: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '', out: (r.stdout ?? '') + (r.stderr ?? '') };
}

export function json(r) {
  return JSON.parse(r.stdout);
}

/** All text files in a folder (to look for secrets). */
export function walkFiles(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walkFiles(p));
    else out.push(p);
  }
  return out;
}

export function copySpec(src) {
  const dest = tmpDir('aav-run-');
  fs.cpSync(src, dest, { recursive: true });
  return dest;
}

export function hasEngine() {
  return fs.existsSync(path.join(ROOT, 'node_modules', 'hyperframes')) && sh('ffmpeg', ['-version']).code === 0;
}
