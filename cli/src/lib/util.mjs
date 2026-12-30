import { createHash } from 'node:crypto';
import { spawnSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export const VERSION = '0.3.9';

/** Error the CLI shows without a stack trace. `exit` becomes the exit code. */
export class AavError extends Error {
  constructor(message, { exit = 1, hint, code } = {}) {
    super(message);
    this.exit = exit;
    this.hint = hint;
    this.code = code;
  }
}

export function sha256File(file) {
  // in pieces: a whole video may not fit in one buffer
  const hash = createHash('sha256');
  const chunk = Buffer.alloc(1 << 20);
  const fd = fs.openSync(file, 'r');
  try {
    for (let n; (n = fs.readSync(fd, chunk)) > 0; ) hash.update(chunk.subarray(0, n));
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex');
}

export function sha256Text(text) {
  return createHash('sha256').update(text).digest('hex');
}

export function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    if (err.code === 'ENOENT') return undefined;
    throw new AavError(`Invalid JSON in ${file}: ${err.message}`);
  }
}

export function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
}

export function writeText(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

export function exists(p) {
  return fs.existsSync(p);
}

/** Lists files (not folders) in `dir`, with relative paths using "/". */
export function listFiles(dir, { skip = () => false } = {}) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  const walk = (abs, rel) => {
    for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
      const r = rel ? `${rel}/${entry.name}` : entry.name;
      if (skip(r, entry)) continue;
      const a = path.join(abs, entry.name);
      if (entry.isDirectory()) walk(a, r);
      else if (entry.isFile()) out.push(r);
    }
  };
  walk(dir, '');
  return out.sort();
}

export function copyFile(src, dest) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
}

/** Converts a simple glob (*, **) into a RegExp over paths with "/". */
export function globToRegExp(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') {
        re += '.*';
        i++;
        if (glob[i + 1] === '/') i++;
      } else re += '[^/]*';
    } else if ('.+?^${}()|[]\\'.includes(c)) re += '\\' + c;
    else re += c;
  }
  return new RegExp(`^${re}$`);
}

export function matchesAny(rel, globs) {
  return globs.some((g) => globToRegExp(g).test(rel));
}

/** Runs a command and returns { status, stdout, stderr }. Never uses a shell. */
export function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...opts });
  if (r.error && r.error.code === 'ENOENT') return { status: 127, stdout: '', stderr: `${cmd}: not found`, missing: true };
  return { status: r.status ?? 1, stdout: r.stdout ?? '', stderr: r.stderr ?? '', signal: r.signal };
}

/**
 * Runs npm with args. On Windows npm is a .cmd file, which Node only starts through a shell, and a
 * shell with an args array triggers DEP0190. So it runs npm-cli.js with this Node when it is there,
 * and otherwise passes one command string to the shell (the args here are fixed flags).
 */
export function runNpm(args, opts = {}) {
  if (process.platform !== 'win32') return run('npm', args, opts);
  const cli = path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');
  if (fs.existsSync(cli)) return run(process.execPath, [cli, ...args], opts);
  const quoted = args.map((a) => (/^[\w.:=\/-]+$/.test(a) ? a : `"${a.replace(/"/g, '\\"')}"`));
  return run(['npm', ...quoted].join(' '), [], { ...opts, shell: true });
}

/** Runs a command with its output written to a log file. */
export function runLogged(cmd, args, { logFile, env, cwd } = {}) {
  return new Promise((resolve) => {
    const log = logFile ? fs.createWriteStream(logFile, { flags: 'a' }) : null;
    const child = spawn(cmd, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let tail = '';
    const onData = (chunk) => {
      log?.write(chunk);
      tail = (tail + chunk.toString()).slice(-4000);
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('error', (err) => {
      log?.end();
      resolve({ status: 127, tail: String(err.message) });
    });
    child.on('close', (status) => {
      log?.end();
      resolve({ status: status ?? 1, tail });
    });
  });
}

export function which(bin) {
  const exts = process.platform === 'win32' ? (process.env.PATHEXT || '.EXE;.CMD;.BAT').split(';') : [''];
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    if (!dir) continue;
    for (const ext of exts) {
      const p = path.join(dir, bin + ext);
      try {
        fs.accessSync(p, fs.constants.X_OK);
        if (fs.statSync(p).isFile()) return p;
      } catch {}
    }
  }
  return null;
}

export function isInteractive() {
  return Boolean(process.stdin.isTTY) && process.env.CI !== 'true' && process.env.AAV_NO_TTY !== '1';
}

export function compareVersions(a, b) {
  const pa = String(a).replace(/^v/, '').split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  const pb = String(b).replace(/^v/, '').split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d;
  }
  return 0;
}

export function slugify(text, max = 40) {
  return (
    String(text)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, max)
      .replace(/-+$/, '') || 'video'
  );
}

export function timestampId(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}`;
}

export function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function countWords(s) {
  return String(s ?? '').trim().split(/\s+/).filter(Boolean).length;
}
