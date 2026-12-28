/**
 * Safe folder moves for install/update. On Windows, renaming a folder fails while any process has a
 * file open inside it, so every move is retried, can be undone, and leftovers are recovered.
 */
import fs from 'node:fs';
import path from 'node:path';
import { AavError, exists, matchesAny, readJson, sha256File } from './util.mjs';

const LOCK_CODES = ['EPERM', 'EBUSY', 'EACCES'];
/** Waits between attempts, in ms (about 3s in total). AAV_RENAME_DELAYS="100,200" overrides them. */
const DELAYS = [100, 200, 300, 500, 800, 1000];
/** Regenerable data: a different copy of it in a leftover folder can be dropped. */
const REGENERABLE = ['cache/**', 'engine/node_modules/**'];

export function isLockError(err) {
  return LOCK_CODES.includes(err?.code);
}

function delays() {
  const env = process.env.AAV_RENAME_DELAYS;
  return env ? env.split(',').map(Number).filter((n) => n >= 0) : DELAYS;
}

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** fs.renameSync that waits out short locks. The error that remains has `blocked` = the folder in use. */
export function rename(from, to, blocked = from) {
  const waits = delays();
  for (let i = 0; ; i++) {
    try {
      fs.renameSync(from, to);
      return;
    } catch (err) {
      if (!isLockError(err) || i >= waits.length) throw Object.assign(err, { blocked });
      sleep(waits[i]);
    }
  }
}

export function blockedError(err, notes = []) {
  const what = err.blocked ?? err.path;
  return new AavError(`Could not install: ${what} is in use (${err.code}).`, {
    code: 'install-blocked',
    hint: [
      'Close what is using it (a running render or its Chrome, Python from voice or transcription, a terminal or editor open in the folder, or an antivirus scan) and run the same command again.',
      ...notes,
    ].join('\n  '),
  });
}

/** `base`, or `base-2`, `base-3`... so that a leftover folder is never reused or deleted. */
export function freePath(base) {
  let p = base;
  for (let n = 2; exists(p); n++) p = `${base}-${n}`;
  return p;
}

/** Whether another process with this pid exists (false for this one). */
export function isRunning(pid) {
  if (pid === process.pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM';
  }
}

function leftovers(root) {
  const parent = path.dirname(root);
  if (!exists(parent)) return [];
  const prefix = `${path.basename(root)}.`;
  const found = [];
  for (const entry of fs.readdirSync(parent, { withFileTypes: true })) {
    if (!entry.isDirectory() || !entry.name.startsWith(prefix)) continue;
    const m = entry.name.slice(prefix.length).match(/^(staging|old)-(\d+)(-\d+)?$/);
    if (m) found.push({ dir: path.join(parent, entry.name), type: m[1], pid: Number(m[2]) });
  }
  return found;
}

function manifestFiles(dir) {
  try {
    return Object.keys(readJson(path.join(dir, 'manifest.json'))?.files ?? {});
  } catch {
    return [];
  }
}

/** Moves to `root` what `orphan` has and `root` lacks. Never overwrites. */
function recoverFrom(orphan, root, managed, preserved) {
  const recovered = [];
  const differing = [];
  const isKit = (r) => managed.has(`aav:${r}`) && !matchesAny(r, preserved);
  const hasKit = (dir, rel) =>
    fs.readdirSync(dir, { withFileTypes: true }).some((e) => (e.isDirectory() ? hasKit(path.join(dir, e.name), `${rel}/${e.name}`) : isKit(`${rel}/${e.name}`)));
  const walk = (dir, rel) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const r = rel ? `${rel}/${entry.name}` : entry.name;
      // migrations/ is executed by the installer and only ever holds kit files.
      if (r === '.gitignore' || r === 'manifest.json' || r === 'migrations') continue;
      const from = path.join(dir, entry.name);
      const to = path.join(root, r);
      const missing = !exists(to);
      if (entry.isDirectory()) {
        // An installed node_modules is one unit: mixing two of them would break it.
        if (!missing && r === 'engine/node_modules') continue;
        if (!missing || hasKit(from, r)) {
          walk(from, r);
          continue;
        }
      } else if (isKit(r)) continue;
      else if (!missing) {
        // Any other file the user owns: a different copy is kept in the leftover folder, never dropped.
        if (!matchesAny(r, REGENERABLE) && sha256File(from) !== sha256File(to)) differing.push(r);
        continue;
      }
      fs.mkdirSync(path.dirname(to), { recursive: true });
      rename(from, to);
      recovered.push(entry.isDirectory() ? `${r}/` : r);
    }
  };
  walk(orphan, '');
  return { recovered, differing };
}

/**
 * Brings back what a failed or interrupted install left in <root>.staging-* and <root>.old-*.
 * A leftover folder is only removed after everything in it was recovered. Returns warnings.
 */
export function recoverLeftovers(root, { planned, preserved }) {
  const warnings = [];
  let orphans = [];
  for (const o of leftovers(root)) {
    if (isRunning(o.pid)) warnings.push(`Left ${o.dir} alone: process ${o.pid} is still running. If it is not an aav install, delete the folder after checking it.`);
    else orphans.push(o);
  }
  try {
    // Interrupted between the two renames of the swap: the previous installation is whole in .old.
    if (!exists(root)) {
      const prev = orphans.find((o) => o.type === 'old' && exists(path.join(o.dir, 'manifest.json')));
      if (prev) {
        rename(prev.dir, root);
        orphans = orphans.filter((o) => o !== prev);
        warnings.push(`Recovered the previous installation from ${prev.dir}.`);
      }
    }
    for (const { dir } of orphans) {
      const managed = new Set([...planned, ...manifestFiles(root), ...manifestFiles(dir)]);
      const { recovered, differing } = recoverFrom(dir, root, managed, preserved);
      if (recovered.length) warnings.push(`Recovered from ${dir}: ${recovered.join(', ')}.`);
      if (differing.length) {
        warnings.push(`Kept ${dir}: it has other versions of ${differing.join(', ')}, and nothing was overwritten. Delete the folder after checking it.`);
        continue;
      }
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch (err) {
        warnings.push(`Could not remove the leftover folder ${dir} (${err.code}).`);
      }
    }
  } catch (err) {
    if (isLockError(err)) throw blockedError(err, warnings);
    throw err;
  }
  return warnings;
}
