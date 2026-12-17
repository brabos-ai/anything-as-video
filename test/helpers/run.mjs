import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const EAV = path.join(ROOT, 'cli', 'bin', 'eav.mjs');

/** Pasta temporária isolada, apagada no fim do processo. */
export function tmpDir(prefix = 'eav-test-') {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  process.on('exit', () => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}

/** HOME falso para nada tocar o HOME real. */
export function fakeHome() {
  const home = tmpDir('eav-home-');
  return { home, env: { HOME: home, USERPROFILE: home, EAV_USER_HOME: home, EAV_HOME: '', EAV_PROVIDERS: '', EAV_YES: '' } };
}

/** Roda o eav com stdin fechado (sem terminal), como num agente ou CI. */
export function eav(args, { cwd = ROOT, env = {}, timeout = 600000 } = {}) {
  const r = spawnSync(process.execPath, [EAV, ...args], {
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

/** Todos os arquivos de texto de uma pasta (para procurar segredos). */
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
  const dest = tmpDir('eav-run-');
  fs.cpSync(src, dest, { recursive: true });
  return dest;
}

export function hasEngine() {
  return fs.existsSync(path.join(ROOT, 'node_modules', 'hyperframes')) && sh('ffmpeg', ['-version']).code === 0;
}
