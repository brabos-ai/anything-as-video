import fs from 'node:fs';
import path from 'node:path';
import { AavError, exists, readJson, run, sha256File, writeJson } from './util.mjs';
import { findInstall, globalRoot } from './paths.mjs';
import { ensurePython, pipHint, pythonInstallHint, pythonWanted, venvPython } from './voice.mjs';

/**
 * Document conversion (phase 6): MarkItDown in its own Python environment, installed by
 * aav setup --docs with every package pinned by hash. aav plan uses it to turn PDF, Word,
 * PowerPoint and Excel files into Markdown, and the Markdown tables into data for ChartScene.
 */

export function docsLock(kit) {
  const lock = readJson(path.join(kit, 'docs', 'docs.lock.json'));
  if (!lock) throw new AavError('docs/docs.lock.json is missing from the kit.', { hint: 'Run "aav validate --repair".' });
  return lock;
}

/** Folder: AAV_DOCS_DIR, <install>/cache/docs or ~/.aav/cache/docs. */
export function docsDir(opts = {}) {
  if (process.env.AAV_DOCS_DIR) return path.resolve(process.env.AAV_DOCS_DIR);
  const inst = findInstall(opts);
  return path.join(inst ? inst.layout.root : globalRoot(), 'cache', 'docs');
}

export function docsStatus(opts = {}) {
  const dir = docsDir(opts);
  const state = readJson(path.join(dir, 'state.json'));
  const python = venvPython(dir);
  const ready = exists(python) && Boolean(state?.markitdown);
  return { ready, dir, python, state, detail: ready ? `MarkItDown ${state.markitdown}` : 'not installed' };
}

export function setupDocs({ kit, opts = {}, log = () => {} }) {
  const lock = docsLock(kit);
  const dir = docsDir(opts);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const prev = readJson(path.join(dir, 'state.json')) ?? {};
  const reqFile = path.join(kit, lock.requirements);
  const reqSha = sha256File(reqFile);
  const python = venvPython(dir);
  const steps = [];
  if (exists(python) && prev.requirementsSha === reqSha) steps.push({ step: 'docs: python', status: 'skipped', detail: 'environment already installed with this lock' });
  else {
    const found = ensurePython(lock, { kit, opts, log });
    if (!found) throw new AavError(`Document conversion needs Python ${pythonWanted(lock)}.`, { hint: `${pythonInstallHint(lock, 'aav setup --docs')} CSV and TSV work without it.` });
    fs.rmSync(path.join(dir, 'venv'), { recursive: true, force: true });
    log('creating the document Python environment');
    let r = run(found.exe, ['-m', 'venv', path.join(dir, 'venv')]);
    if (r.status !== 0) throw new AavError(`python -m venv failed: ${(r.stderr || r.stdout).slice(-600)}`);
    log('installing MarkItDown and dependencies (pinned hashes)');
    r = run(python, ['-m', 'pip', 'install', '--disable-pip-version-check', '--no-input', '--require-hashes', '--only-binary=:all:', '-r', reqFile]);
    if (r.status !== 0) throw new AavError(`pip install failed: ${(r.stderr || r.stdout).slice(-1200)}`, { hint: pipHint(found, lock) });
    steps.push({ step: 'docs: python', status: 'done', detail: `MarkItDown installed with pinned hashes (Python ${found.version})` });
  }
  const check = run(python, ['-I', path.join(kit, lock.converter), 'check']);
  if (check.status !== 0) throw new AavError(`the document environment failed to import: ${(check.stderr || check.stdout).slice(-800)}`);
  const info = JSON.parse(check.stdout.trim().split('\n').pop());
  const state = { engine: 'markitdown', markitdown: info.markitdown, requirementsSha: reqSha, at: new Date().toISOString() };
  writeJson(path.join(dir, 'state.json'), state);
  return { dir, steps, state };
}

/** Converts one document to Markdown. Returns { ok, text, title } or { ok: false, reason }. */
export function convertDocument({ kit, file, out, opts = {} }) {
  const st = docsStatus(opts);
  if (!st.ready) return { ok: false, reason: 'not-installed' };
  const lock = docsLock(kit);
  const r = run(st.python, ['-I', path.join(kit, lock.converter), 'convert', file, out], { timeout: 180000 });
  if (r.status !== 0 || !exists(out)) return { ok: false, reason: 'failed', detail: (r.stderr || r.stdout).trim().slice(-400) };
  let info = {};
  try {
    info = JSON.parse(r.stdout.trim().split('\n').pop());
  } catch {}
  return { ok: true, text: fs.readFileSync(out, 'utf8'), title: info.title ?? null };
}
