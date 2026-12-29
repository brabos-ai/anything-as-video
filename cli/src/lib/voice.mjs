import fs from 'node:fs';
import path from 'node:path';
import { AavError, exists, readJson, run, sha256File, sha256Text, which, writeJson } from './util.mjs';
import { findInstall, globalRoot } from './paths.mjs';
import { offlineWrapper } from './isolate.mjs';
import { estimateWords, narrationSentences, sceneFrames } from './timing.mjs';
import { ensureUv } from './uv.mjs';
import { rename } from './swap.mjs';
import { partialName } from './segments.mjs';

/**
 * Local narration with Kokoro (phase 5).
 *
 * aav setup --voice prepares, with network access, a Python environment with kokoro-onnx (pinned hashes)
 * and the Kokoro-82M v1.0 ONNX model (kokoro-onnx release on GitHub, or Hugging Face). After that, synthesis runs offline, inside the
 * same isolation as the render. Each sentence is spoken whole (natural intonation); when a
 * sentence has more than one caption block, its time is split across the blocks by
 * letter count. The scene grows when the speech is longer than the scene.
 *
 * Word timings: kokoro-onnx reports when each phoneme is spoken (the model's duration output);
 * kokoro_tts.py groups them back into the caption words and writes <wav>.words.json. The scene
 * gets voiceWords [{w, start, end}] (seconds in the scene), which the word-by-word caption
 * styles (karaoke, highlight, pop) use. Without them (a model with no duration output), each
 * word gets a share of its sentence by its letters.
 *
 * Piper voices (optional, aav setup --voice --piper): a catalog voice with "engine": "piper"
 * runs through voice/piper_tts.py in the same Python environment, with the same espeak-ng and
 * onnxruntime. Its archive comes from a GitHub release pinned by sha256 in voice.lock.json
 * (piper.voices); the word timings come from the model's phoneme durations, as with Kokoro.
 */

const RATE = 24000;
const LEAD = 0.4; // silence before the scene's first line
const TAIL = 0.6; // breathing room after the last line
const GAP = 0.3; // pause between sentences
const LANG = { p: 'pt-br', a: 'en-us', b: 'en-gb' };

export function voiceLock(kit) {
  const lock = readJson(path.join(kit, 'voice', 'voice.lock.json'));
  if (!lock) throw new AavError('voice/voice.lock.json is missing from the kit.', { hint: 'Run "aav validate --repair".' });
  return lock;
}

/** Voice folder: AAV_VOICE_DIR, <install>/cache/voice or ~/.aav/cache/voice. */
export function voiceDir(opts = {}) {
  if (process.env.AAV_VOICE_DIR) return path.resolve(process.env.AAV_VOICE_DIR);
  const inst = findInstall(opts);
  return path.join(inst ? inst.layout.root : globalRoot(), 'cache', 'voice');
}

export function venvPython(dir) {
  return process.platform === 'win32' ? path.join(dir, 'venv', 'Scripts', 'python.exe') : path.join(dir, 'venv', 'bin', 'python');
}

/** What is installed for the voice. ready=true when synthesis can run offline. */
export function voiceStatus(opts = {}) {
  if (process.env.AAV_VOICE_STUB === '1') return { ready: true, stub: true, dir: null, detail: 'test voice (AAV_VOICE_STUB=1, tests only)' };
  const dir = voiceDir(opts);
  const state = readJson(path.join(dir, 'state.json'));
  const python = venvPython(dir);
  const missing = [];
  if (!exists(python)) missing.push('Python environment');
  if (!state?.model || !exists(path.join(dir, state.model.path))) missing.push('model');
  if (!state?.voicesFile || !exists(path.join(dir, state.voicesFile))) missing.push('voices');
  const piper = Object.keys(piperVoices(state, dir));
  return {
    ready: missing.length === 0,
    dir,
    python,
    state,
    missing,
    piper,
    detail: missing.length ? `missing ${missing.join(', ')}` : `Kokoro ${state.model.repo}@${state.model.revision.slice(0, 10)}, voices ${state.voices.join(', ')}${piper.length ? `; Piper ${piper.join(', ')}` : ''}`,
  };
}

/** Piper voices recorded in state.json whose files are still on disk. */
export function piperVoices(state, dir) {
  const out = {};
  for (const [id, v] of Object.entries(state?.piper?.voices ?? {})) {
    if (dir && exists(path.join(dir, v.model)) && exists(path.join(dir, v.config))) out[id] = v;
  }
  return out;
}

/** True when version "X.Y" is at least min "X.Y" (compared as numbers, so 3.14 > 3.9). */
export function pythonAtLeast(version, min) {
  const [a, b] = version.split('.').map(Number);
  const [c, d] = min.split('.').map(Number);
  return a > c || (a === c && b >= d);
}

/** True when version fits lock.python: at least min and, if the lock has one, at most max. */
export function pythonFits(version, lock) {
  const { min, max } = lock.python;
  return pythonAtLeast(version, min) && (!max || pythonAtLeast(max, version));
}

/** The tested versions that fit the lock, newest first. */
function testedVersions(lock) {
  return (lock.python.tested ?? []).filter((v) => pythonFits(v, lock)).sort((x, y) => (pythonAtLeast(x, y) ? -1 : 1));
}

/** Text for messages: "3.12 or 3.13", "3.12, 3.13 or 3.14", or "3.12 or newer" without a max. */
export function pythonWanted(lock) {
  const tested = testedVersions(lock).reverse();
  if (!lock.python.max || tested.length < 2) return lock.python.max ? `${lock.python.min} to ${lock.python.max}` : `${lock.python.min} or newer`;
  return `${tested.slice(0, -1).join(', ')} or ${tested.at(-1)}`;
}

/**
 * Finds a Python that fits lock.python (min, and max when the lock has one: a pinned package can
 * declare an upper bound, like kokoro-onnx 0.6.1 with Requires-Python <3.14). Prefers the versions in
 * lock.python.tested, newest first, then any other Python that fits, then a Python that uv manages
 * (the uv on PATH, and the one aav downloaded when given). Returns { exe, version, tested } or null.
 */
export function findPython(lock, uvs = []) {
  const probe = (bin, pre) => {
    const r = run(bin, [...pre, '-c', 'import sys;print("%d.%d"%sys.version_info[:2]);print(sys.executable)']);
    if (r.status !== 0) return null;
    const [version, exe] = r.stdout.trim().split(/\r?\n/);
    return version && exe && pythonFits(version, lock) ? { exe, version } : null;
  };
  const tested = testedVersions(lock);
  const names = process.platform === 'win32'
    ? [...tested.map((v) => `py -${v}`), 'py -3', 'python', 'python3']
    : [...tested.map((v) => `python${v}`), 'python3', 'python'];
  let other = null;
  for (const n of names) {
    const [bin, ...pre] = n.split(' ');
    if (!which(bin)) continue;
    const found = probe(bin, pre);
    if (!found) continue;
    if (tested.includes(found.version)) return { ...found, tested: true };
    other ??= { ...found, tested: false };
  }
  if (other) return other;
  const all = which('uv') ? [{ bin: 'uv' }, ...uvs.filter((u) => u.own)] : uvs;
  for (const uv of all) {
    for (const v of tested) {
      const r = run(uv.bin, ['python', 'find', '--no-project', v], { env: uv.env });
      const exe = r.status === 0 ? r.stdout.trim().split(/\r?\n/).pop() : '';
      const found = exe ? probe(exe, []) : null;
      if (found) return { ...found, tested: tested.includes(found.version) };
    }
  }
  return null;
}

/**
 * findPython, and when none fits, asks uv for the newest tested version. It uses the uv on PATH,
 * or downloads the pinned uv into <install>/cache/uv (see uv.mjs); that uv keeps its Python in the
 * same folder. --no-bin keeps uv from adding a python executable to the user's bin folder.
 */
export function ensurePython(lock, { kit, opts = {}, log = () => {} } = {}) {
  const found = findPython(lock);
  if (found) return found;
  const [want] = testedVersions(lock);
  if (!want || !kit) return null;
  const uv = ensureUv({ kit, opts, log });
  if (!uv) return null;
  log(`no Python ${pythonWanted(lock)} found; installing Python ${want} with ${uv.own ? 'the uv that aav downloaded' : 'uv'}`);
  let r = run(uv.bin, ['python', 'install', '--no-bin', want], { env: uv.env });
  if (r.status !== 0 && !uv.own) r = run(uv.bin, ['python', 'install', want], { env: uv.env });
  if (r.status !== 0) throw new AavError(`uv python install ${want} failed: ${(r.stderr || r.stdout).trim().slice(-600)}`, { hint: 'Check that the network allows github.com.' });
  return findPython(lock, [uv]);
}

/** How to get a fitting Python, for the error when none is found. */
export function pythonInstallHint(lock, again) {
  const [want] = testedVersions(lock);
  const how = process.platform === 'win32'
    ? `Install it with "py install ${want}" (Python install manager), "winget install Python.Python.${want}" or "uv python install ${want}"`
    : `Install it with your package manager or "uv python install ${want}"`;
  return `${how}, then run "${again}" again. Other Python versions can stay installed.`;
}

/** Hint for a failed pip install: an untested Python may lack wheels for the pinned versions. */
export function pipHint(found, lock) {
  const net = 'Check access to pypi.org and files.pythonhosted.org.';
  return found.tested ? net : `Python ${found.version} is newer than the versions this lock was tested with, and a pinned package may have no wheel for it yet. Install Python ${pythonWanted(lock)} as well, or ${net.charAt(0).toLowerCase()}${net.slice(1)}`;
}

/** Downloads a file with curl (honors the system proxy and follows redirects). */
function download(url, dest, hosts) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const tmp = `${dest}.part`;
  const r = run('curl', ['-fsSL', '--retry', '3', '-o', tmp, url]);
  if (r.missing) throw new AavError('Voice setup needs curl to download the model.');
  if (r.status !== 0) {
    fs.rmSync(tmp, { force: true });
    throw new AavError(`could not download ${url}: ${r.stderr.trim().slice(-300)}`, {
      code: 'voice-download',
      hint: `Check that the network allows ${hosts.join(', ')}.`,
    });
  }
  fs.renameSync(tmp, dest);
}

function hfJson(url) {
  const r = run('curl', ['-fsSL', '--retry', '3', url]);
  if (r.status !== 0) {
    throw new AavError(`could not reach Hugging Face (${url}): ${r.stderr.trim().slice(-300)}`, {
      code: 'voice-download',
      hint: 'Allow huggingface.co and *.hf.co, or use the GitHub source (AAV_VOICE_SOURCE=github).',
    });
  }
  return JSON.parse(r.stdout);
}

/** Model sources in lock order (a v1 lock becomes one Hugging Face source). AAV_VOICE_SOURCE picks one. */
export function modelSources(lock) {
  const m = lock.model;
  const all = m.sources ?? [{ name: 'huggingface', kind: 'huggingface', source: m.source, repo: m.repo, revision: m.revision, files: m.files, hosts: ['huggingface.co', '*.hf.co'] }];
  const want = process.env.AAV_VOICE_SOURCE;
  if (!want) return all;
  const picked = all.filter((s) => s.name === want);
  if (!picked.length) throw new AavError(`AAV_VOICE_SOURCE=${want} is not in the lock (available: ${all.map((s) => s.name).join(', ')}).`);
  return picked;
}

/** Downloads (or reuses) a file and checks the lock's sha256. Returns the sha256. */
function fetchChecked({ url, dest, expected, known, hosts, log, rel }) {
  if (exists(dest)) {
    const got = sha256File(dest);
    if ((expected && got === expected) || (!expected && known && got === known)) return got;
  }
  log(`downloading ${rel}`);
  download(url, dest, hosts);
  const got = sha256File(dest);
  if (expected && expected !== got) {
    fs.rmSync(dest, { force: true });
    throw new AavError(`${rel} has sha256 ${got}, the lock expects ${expected}.`, { code: 'voice-hash' });
  }
  return got;
}

/** GitHub release: one .onnx and one voices file already in kokoro-onnx format. */
function fetchFromGithub({ src, dir, prev, log }) {
  const base = path.join('model', 'github', src.tag);
  const sha = {};
  for (const key of ['model', 'voices']) {
    const rel = src.files[key].path;
    const url = `https://github.com/${src.repo}/releases/download/${src.tag}/${rel}`;
    sha[rel] = fetchChecked({ url, dest: path.join(dir, base, rel), expected: src.files[key].sha256, known: prev.model?.sha256?.[rel], hosts: src.hosts, log, rel });
  }
  return {
    model: { source: 'github', repo: src.repo, revision: src.tag, pinnedFromMain: false, path: path.join(base, src.files.model.path), sha256: sha },
    voicesFile: path.join(base, src.files.voices.path),
  };
}

/** Hugging Face: model + one .bin per voice, merged into a .npz by kokoro_tts.py. */
function fetchFromHuggingface({ src, dir, prev, voices, kit, python, log }) {
  const revision = src.revision ?? (prev.model?.repo === src.repo && prev.model?.pinnedFromMain ? prev.model.revision : null) ?? hfJson(`${src.source}/api/models/${src.repo}/revision/main`).sha;
  if (!/^[0-9a-f]{40}$/.test(revision ?? '')) throw new AavError(`invalid commit for ${src.repo}: ${revision}`);
  const files = { model: src.files.model.path, ...Object.fromEntries(voices.map((v) => [v, `voices/${v}.bin`])) };
  const sha = {};
  for (const [key, rel] of Object.entries(files)) {
    const known = prev.model?.revision === revision ? prev.model.sha256?.[rel] : null;
    const expected = key === 'model' ? src.files.model.sha256 : (src.files.voices?.[key]?.sha256 ?? null);
    sha[rel] = fetchChecked({ url: `${src.source}/${src.repo}/resolve/${revision}/${rel}`, dest: path.join(dir, 'model', revision, rel), expected, known, hosts: src.hosts ?? ['huggingface.co', '*.hf.co'], log, rel });
  }
  const voicesFile = path.join('model', revision, 'voices.npz');
  const b = run(python, ['-I', path.join(kit, 'voice', 'kokoro_tts.py'), 'build-voices', path.join(dir, 'model', revision, 'voices'), path.join(dir, voicesFile)]);
  if (b.status !== 0) throw new AavError(`could not build the voices file: ${(b.stderr || b.stdout).slice(-600)}`);
  return {
    model: { source: 'huggingface', repo: src.repo, revision, pinnedFromMain: !src.revision, path: path.join('model', revision, src.files.model.path), sha256: sha },
    voicesFile,
  };
}

/**
 * Prepares the voice (with network access): venv + hash-pinned packages + model + voices.
 * The model comes from the first lock source that works (GitHub, then Hugging Face).
 * Files with a sha256 in the lock are verified; the others get their sha256 recorded in state.json.
 */
export function setupVoice({ kit, opts = {}, log = () => {}, piper = false }) {
  const lock = voiceLock(kit);
  const dir = voiceDir(opts);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const steps = [];
  const prev = readJson(path.join(dir, 'state.json')) ?? {};
  const reqFile = path.join(kit, lock.requirements);
  const reqSha = sha256File(reqFile);
  const python = venvPython(dir);
  if (exists(python) && prev.requirementsSha === reqSha) steps.push({ step: 'voice: python', status: 'skipped', detail: 'environment already installed with this lock' });
  else {
    const found = ensurePython(lock, { kit, opts, log });
    if (!found) throw new AavError(`The voice needs Python ${pythonWanted(lock)}.`, { hint: pythonInstallHint(lock, 'aav setup --voice') });
    const sys = found.exe;
    fs.rmSync(path.join(dir, 'venv'), { recursive: true, force: true });
    log('creating the voice Python environment');
    let r = run(sys, ['-m', 'venv', path.join(dir, 'venv')]);
    if (r.status !== 0) throw new AavError(`python -m venv failed: ${(r.stderr || r.stdout).slice(-600)}`);
    log('installing kokoro-onnx and dependencies (pinned hashes)');
    r = run(python, ['-m', 'pip', 'install', '--disable-pip-version-check', '--no-input', '--require-hashes', '--only-binary=:all:', '-r', reqFile]);
    if (r.status !== 0) throw new AavError(`pip install failed: ${(r.stderr || r.stdout).slice(-1200)}`, { hint: pipHint(found, lock) });
    steps.push({ step: 'voice: python', status: 'done', detail: `kokoro-onnx installed with pinned hashes (Python ${found.version})` });
  }
  const check = run(python, ['-I', path.join(kit, 'voice', 'kokoro_tts.py'), 'check']);
  if (check.status !== 0) throw new AavError(`the voice environment failed to import: ${(check.stderr || check.stdout).slice(-800)}`);

  const voices = Object.keys(lock.model.voices);
  const failures = [];
  let got = null;
  for (const src of modelSources(lock)) {
    try {
      log(`model: source ${src.name} (${src.repo})`);
      got = src.kind === 'github-release' ? fetchFromGithub({ src, dir, prev, log }) : fetchFromHuggingface({ src, dir, prev, voices, kit, python, log });
      const have = run(python, ['-I', path.join(kit, 'voice', 'kokoro_tts.py'), 'list-voices', path.join(dir, got.voicesFile)]);
      if (have.status !== 0) throw new AavError(`could not read the voices file: ${(have.stderr || have.stdout).slice(-400)}`);
      const listed = JSON.parse(have.stdout.trim().split('\n').pop()).voices;
      const missing = voices.filter((v) => !listed.includes(v));
      if (missing.length) throw new AavError(`the ${src.name} voices file lacks ${missing.join(', ')}.`);
      break;
    } catch (e) {
      // a wrong hash does not fall back to the next source: it means a swapped file, not a network issue
      if (e.code === 'voice-hash') throw e;
      failures.push(`${src.name}: ${e.message}`);
      log(`source ${src.name} failed: ${e.message}`);
      got = null;
    }
  }
  if (!got) throw new AavError(`could not download the Kokoro model from any source. ${failures.join(' | ')}`, { code: 'voice-download', hint: 'Allow github.com and release-assets.githubusercontent.com (or huggingface.co and *.hf.co).' });
  steps.push({ step: 'voice: model', status: 'done', detail: `${got.model.source}: ${got.model.repo}@${got.model.revision.slice(0, 16)}` });
  const state = {
    engine: 'kokoro',
    requirementsSha: reqSha,
    model: { ...got.model, license: lock.model.license },
    voicesFile: got.voicesFile,
    voices,
    at: new Date().toISOString(),
  };
  // Piper voices: downloaded only on request (--piper); a later setup without it keeps them
  const kept = piperVoices(prev, dir);
  if (piper) {
    const pv = setupPiper({ kit, lock, dir, python, prev: kept, log });
    steps.push(...pv.steps);
    state.piper = { voices: pv.voices };
  } else if (Object.keys(kept).length) state.piper = { voices: kept };
  writeJson(path.join(dir, 'state.json'), state);
  return { dir, steps, state };
}

/**
 * Downloads the lock's Piper voices: one archive per voice from a GitHub release (sha256 checked),
 * of which only the model, its config and its model card are extracted (piper_tts.py extract,
 * Python's tarfile with the "data" filter) and checked against the lock.
 */
function setupPiper({ kit, lock, dir, python, prev, log }) {
  const all = lock.piper?.voices ?? {};
  if (!Object.keys(all).length) throw new AavError('voice.lock.json lists no Piper voice.');
  const script = path.join(kit, 'voice', 'piper_tts.py');
  const check = run(python, ['-I', script, 'check']);
  if (check.status !== 0) throw new AavError(`the Piper voice runner failed to start: ${(check.stderr || check.stdout).slice(-800)}`);
  const steps = [];
  const voices = {};
  for (const [id, v] of Object.entries(all)) {
    const base = path.join('piper', id);
    const files = Object.fromEntries(Object.entries(v.files).map(([k, f]) => [k, path.join(base, f.path)]));
    const ok = (k) => exists(path.join(dir, files[k])) && sha256File(path.join(dir, files[k])) === v.files[k].sha256;
    if (prev[id] && Object.keys(files).every(ok)) {
      voices[id] = prev[id];
      steps.push({ step: `voice: piper ${id}`, status: 'skipped', detail: 'already downloaded with this lock' });
      continue;
    }
    const src = v.source;
    const archive = path.join(dir, 'piper', 'download', src.file);
    const url = `https://github.com/${src.repo}/releases/download/${src.tag}/${src.file}`;
    fetchChecked({ url, dest: archive, expected: src.sha256, hosts: src.hosts, log, rel: src.file });
    fs.rmSync(path.join(dir, base), { recursive: true, force: true });
    const x = run(python, ['-I', script, 'extract', archive, path.join(dir, base), ...Object.values(v.files).map((f) => f.path)]);
    if (x.status !== 0) throw new AavError(`could not extract ${src.file}: ${(x.stderr || x.stdout).slice(-600)}`);
    for (const [k, f] of Object.entries(v.files)) {
      const got = sha256File(path.join(dir, files[k]));
      if (got !== f.sha256) {
        fs.rmSync(path.join(dir, base), { recursive: true, force: true });
        throw new AavError(`${f.path} has sha256 ${got}, the lock expects ${f.sha256}.`, { code: 'voice-hash' });
      }
    }
    fs.rmSync(archive, { force: true });
    voices[id] = { language: v.language, model: files.model, config: files.config, card: files.card, sha256: v.files.model.sha256, source: `${src.repo}@${src.tag}/${src.file}`, license: v.license, commercialUse: v.commercialUse !== false };
    const warn = v.commercialUse === false ? '; NON-COMMERCIAL license, see voice/VOICES.md' : '';
    steps.push({ step: `voice: piper ${id}`, status: 'done', detail: `${src.repo}@${src.tag}${warn}` });
  }
  return { steps, voices };
}

/** Voice catalog by video language (voice/catalog.json). */
export function voiceCatalog(kit) {
  const cat = readJson(path.join(kit, 'voice', 'catalog.json'));
  if (!cat) throw new AavError('voice/catalog.json is missing from the kit.', { hint: 'Run "aav validate --repair".' });
  return cat;
}

/** Video language (pt-BR, en-US) and intended use of a voice per the catalog, or null if the voice is not in it. */
export function voiceInfo(kit, voiceId) {
  for (const [language, entry] of Object.entries(voiceCatalog(kit).languages)) {
    const v = entry.voices.find((x) => x.id === voiceId);
    if (v) return { ...v, engine: v.engine ?? 'kokoro', language, kokoroLang: entry.kokoroLang, g2p: v.engine === 'piper' ? 'espeak' : (entry.g2p ?? 'misaki'), lexicon: entry.lexicon };
  }
  return null;
}

/** Default voice for the video language. */
export function defaultVoice(kit, language) {
  return voiceCatalog(kit).languages[language]?.default ?? null;
}

/**
 * Checks the spec's voice against the video language: a voice from another language is an error,
 * a character voice is a warning, and foreign words with no lexicon pronunciation are warnings.
 */
export function checkVoice(spec, kit) {
  const errors = [];
  const warnings = [];
  if (!spec.voice) return { errors, warnings };
  const language = spec.meta.language;
  const entry = voiceCatalog(kit).languages[language];
  if (!entry) {
    errors.push({ code: 'voice-language', path: '/meta/language', message: `the voice catalog has no ${language}` });
    return { errors, warnings };
  }
  const id = spec.voice.voice ?? entry.default;
  const info = voiceInfo(kit, id);
  const options = entry.voices.filter((v) => v.use !== 'avoid').map((v) => v.id).join(', ');
  if (!info) errors.push({ code: 'voice-unknown', path: '/voice/voice', message: `voice ${id} is not in the catalog (voice/catalog.json); for ${language} use ${options}` });
  else if (info.language !== language) errors.push({ code: 'voice-language', path: '/voice/voice', message: `voice ${id} is ${info.language} and the video is ${language}; use ${options}` });
  else if (info.use === 'avoid') warnings.push({ code: 'voice-avoid', path: '/voice/voice', message: `voice ${id} should be avoided (${info.why}); prefer ${entry.default}` });
  if (info && spec.voice.engine && spec.voice.engine !== info.engine) errors.push({ code: 'voice-engine', path: '/voice/engine', message: `voice ${id} is a ${info.engine} voice and the spec says engine ${spec.voice.engine}; use "engine": "${info.engine}" or leave it out` });
  if (info?.commercialUse === false) warnings.push({ code: 'voice-license', path: '/voice/voice', message: `voice ${id} has a non-commercial license (see voice/VOICES.md): do not use it in a video for a client, an ad or paid content; ${entry.default} has no such limit` });
  const lexicon = loadLexicon(kit, entry.lexicon, spec.voice.lexicon ?? []);
  if (entry.lexicon === 'pt-br') {
    for (const [i, s] of spec.scenes.entries()) {
      const words = foreignWords(s.narration ?? '', lexicon);
      if (words.length) warnings.push({ code: 'voice-foreign-word', path: `/scenes/${i}/narration`, message: `the pt-BR voice may mispronounce: ${words.join(', ')}. Spell how a Brazilian says it in voice.lexicon (e.g. {"match": "${words[0]}", "say": "..."})` });
    }
  }
  return { errors, warnings };
}

// Short function words that set English and Portuguese apart (words that exist in both, like "a", "as", "do" and "no", stay out).
const FUNCTION_WORDS = {
  'en-US': new Set('the and of to is are was were with this that it its for by at from be has have what which who then than your you will can each how why when where into after before only not but or an on in'.split(' ')),
  'pt-BR': new Set('o os de da dos das que é e em um uma para com não na nas nos por se mais como ao pelo pela isso este esta essa esse também mas ou são foi tem já quando onde depois antes só cada seu sua'.split(' ')),
};

/** Counts the English and Portuguese function words in a text. */
export function narrationLanguageScore(text) {
  const score = { 'en-US': 0, 'pt-BR': 0 };
  for (const w of (text ?? '').toLowerCase().match(/[\p{L}]+/gu) ?? []) {
    for (const lang of Object.keys(score)) if (FUNCTION_WORDS[lang].has(w)) score[lang] += 1;
  }
  return score;
}

/**
 * Checks that the narration is written in meta.language. The voice only reads what is written,
 * so switching meta.language and the voice also means writing the narration in the new language.
 */
export function checkNarrationLanguage(spec) {
  const language = spec.meta?.language;
  const other = language === 'pt-BR' ? 'en-US' : language === 'en-US' ? 'pt-BR' : null;
  if (!other) return [];
  const score = narrationLanguageScore(spec.scenes.map((s) => s.narration ?? '').join(' '));
  if (score[other] >= 4 && score[other] > 2 * score[language]) {
    const name = { 'en-US': 'English', 'pt-BR': 'Portuguese' };
    return [{ code: 'narration-language', path: '/meta/language', message: `the narration reads as ${name[other]} but meta.language is ${language}: write the narration and the on-screen text in ${language} (the voice and the captions use the text as written)` }];
  }
  return [];
}

/**
 * Pronunciation lexicon for a Kokoro language (pt-br, en-us): the kit's (voice/lexicon.json)
 * plus the video's entries (the spec's voice.lexicon), which override the kit's.
 * Returns [regex, spoken text], from the longest expressions to the shortest.
 */
export function loadLexicon(kit, lang, extra = []) {
  const lex = readJson(path.join(kit, 'voice', 'lexicon.json'));
  const byMatch = new Map();
  for (const e of [...(lex?.[lang] ?? []), ...extra]) byMatch.set(e.match.toLowerCase(), e);
  return [...byMatch.values()]
    .sort((a, b) => b.match.length - a.match.length)
    .map((e) => {
      const word = e.match.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return [new RegExp(`(?<![\\p{L}\\p{N}_-])${word}(?![\\p{L}\\p{N}_-])`, e.ignoreCase ? 'giu' : 'gu'), e.say];
    });
}

/** Text sent to the voice: the caption text with the lexicon replacements applied. */
export function spokenText(text, lexicon) {
  return lexicon.reduce((t, [re, say]) => t.replace(re, say), text);
}

/**
 * English-looking words (or acronyms) in a pt-BR narration that the lexicon does not cover.
 * Heuristic: letters k, w or y; clusters like th, sh, ck, oo, ee; or a final consonant that
 * Portuguese words do not have; or an all-caps acronym. Only produces a warning.
 * The character class below lists Portuguese letters on purpose (pt-BR detection).
 */
export function foreignWords(text, lexicon) {
  const rest = lexicon.reduce((t, [re]) => t.replace(re, ' '), text);
  const found = new Set();
  for (const w of rest.match(/[\p{L}\p{N}][\p{L}\p{N}'-]*/gu) ?? []) {
    if (/\d/.test(w)) continue;
    const lower = w.toLowerCase();
    const acronym = /^[A-Z]{2,}s?$/.test(w);
    const english = /[kwy]|th|sh|ck|oo|ee|ght|[^aeiouáéíóúâêôãõàçlmnrsxz\-']$/u.test(lower);
    if (acronym || english) found.add(w);
  }
  return [...found];
}

export function voiceLanguage(voice) {
  return LANG[voice?.[0]] ?? null;
}

// --- WAV (PCM 16 bits mono) ---

export function readWav(file) {
  const buf = fs.readFileSync(file);
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') throw new AavError(`not a WAV file: ${file}`);
  let off = 12;
  let fmt = null;
  while (off + 8 <= buf.length) {
    const id = buf.toString('ascii', off, off + 4);
    const size = buf.readUInt32LE(off + 4);
    if (id === 'fmt ') fmt = { channels: buf.readUInt16LE(off + 10), rate: buf.readUInt32LE(off + 12), bits: buf.readUInt16LE(off + 22) };
    if (id === 'data') {
      if (!fmt || fmt.bits !== 16 || fmt.channels !== 1) throw new AavError(`WAV must be mono 16-bit: ${file}`);
      const data = buf.subarray(off + 8, off + 8 + size);
      return { rate: fmt.rate, samples: new Int16Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.length)) };
    }
    off += 8 + size + (size % 2);
  }
  throw new AavError(`WAV has no data: ${file}`);
}

export function writeWav(file, samples, rate = RATE) {
  const data = Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0);
  h.writeUInt32LE(36 + data.length, 4);
  h.write('WAVE', 8);
  h.write('fmt ', 12);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36);
  h.writeUInt32LE(data.length, 40);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.concat([h, data]));
}

/** Tests only: a short tone per word, to exercise timing and mixing without the model. */
function stubSynth(items, speed) {
  for (const it of items) {
    const words = it.text.split(/\s+/).filter(Boolean).length;
    const n = Math.round(((0.15 + words * 0.32) / speed) * RATE);
    const s = new Int16Array(n);
    for (let i = 0; i < n; i++) s[i] = Math.round(Math.sin((2 * Math.PI * 220 * i) / RATE) * 6000 * Math.min(1, i / 400, (n - i) / 400));
    writeWav(it.out, s);
    // the caption words share the tone evenly, as if the model had timed them
    const cw = it.words ?? [];
    const per = (n / RATE - 0.15) / Math.max(1, cw.length);
    writeJson(it.wordsOut, { source: 'stub', words: cw.map((w, i) => ({ w: w.w, start: Math.round((0.075 + i * per) * 1000) / 1000, end: Math.round((0.075 + (i + 1) * per - 0.04) * 1000) / 1000 })) });
  }
}

/** Word timings of one spoken sentence: the model's, when they match the caption words. */
function sentenceWords(part, seconds) {
  const got = readJson(part.wordsOut);
  const want = part.text.split(' ').filter(Boolean);
  if (got?.words?.length === want.length && got.words.every((w, i) => w.w === want[i] && w.end >= w.start)) {
    return { source: got.source === 'stub' ? 'stub' : 'model', words: got.words.map((w) => ({ ...w, start: Math.min(w.start, seconds), end: Math.min(w.end, seconds) })) };
  }
  return { source: 'estimated', words: estimateWords(part.text, 0, seconds) };
}

/** Which spec a timeline.json was made from (the spec as given to prepareNarration, quantized). */
export const specHash = (spec) => sha256Text(JSON.stringify(spec));

/**
 * Synthesizes the narration of every scene (offline) and returns an adjusted spec:
 * each scene lasts at least as long as its speech and gets voiceCues with the real timings.
 * The WAVs live in <run>/audio/ and are reused when text and voice do not change.
 */
export function prepareNarration({ spec, runDir, kit, offline = false, opts = {}, writeTimeline = true }) {
  const status = voiceStatus(opts);
  if (!status.ready) {
    throw new AavError(`the voice is not installed (${status.detail}).`, { code: 'voice-missing', hint: 'Run "aav setup --voice" once, with network access.' });
  }
  const voice = spec.voice.voice ?? defaultVoice(kit, spec.meta.language);
  const info = voiceInfo(kit, voice);
  if (!info) throw new AavError(`voice ${voice} is not in the voice catalog (voice/catalog.json).`);
  if (info.language !== spec.meta.language) {
    throw new AavError(`voice ${voice} is ${info.language} and the video is ${spec.meta.language}.`, { code: 'voice-language', hint: `Use ${defaultVoice(kit, spec.meta.language)} or another ${spec.meta.language} voice from the catalog.` });
  }
  const lang = info.kokoroLang;
  const g2p = info.g2p;
  const piper = info.engine === 'piper' ? (status.stub ? {} : piperVoices(status.state, status.dir)[voice]) : null;
  if (info.engine === 'piper' && !piper) throw new AavError(`the Piper voice ${voice} is not installed.`, { code: 'voice-missing', hint: 'Run "aav setup --voice --piper" once, with network access (about 70 MB; non-commercial license, see voice/VOICES.md).' });
  if (!status.stub && !piper && !status.state.voices.includes(voice)) throw new AavError(`voice ${voice} was not downloaded (available: ${status.state.voices.join(', ')}).`, { hint: 'Run "aav setup --voice" again to download the catalog voices.' });
  const speed = spec.voice.speed ?? 1;
  const audioDir = path.join(runDir, 'audio');
  fs.mkdirSync(audioDir, { recursive: true });
  const engineId = status.stub ? 'stub' : piper ? `piper:${voice}@${piper.sha256.slice(0, 16)}` : `${status.state.model.repo}@${status.state.model.revision}`;
  const lexicon = loadLexicon(kit, info.lexicon, spec.voice.lexicon ?? []);
  const plan = [];
  const todo = [];
  for (const scene of spec.scenes) {
    const parts = narrationSentences(scene.narration).map((sentence, i) => {
      const say = spokenText(sentence.text, lexicon);
      const key = sha256Text(JSON.stringify([engineId, g2p, voice, speed, say])).slice(0, 16);
      const out = path.join(audioDir, `${scene.id}-${i + 1}-${key}.wav`);
      const wordsOut = out.replace(/\.wav$/, '.words.json');
      // each caption word with the way the voice reads it, so the timings land on the caption's words
      const words = sentence.text.split(' ').filter(Boolean).map((w) => ({ w, say: spokenText(w, lexicon) }));
      if (!exists(out) || !exists(wordsOut)) todo.push({ id: `${scene.id}-${i + 1}`, text: say, out, words, wordsOut });
      return { ...sentence, out, wordsOut };
    });
    plan.push({ scene, parts });
  }
  if (todo.length) {
    // synthesized under this process's names, then moved: a render running now never reads half a file
    const items = todo.map((x) => ({ ...x, out: partialName(x.out), wordsOut: partialName(x.wordsOut) }));
    if (status.stub) stubSynth(items, speed);
    else {
      const job = path.join(audioDir, partialName('job.json'));
      if (piper) writeJson(job, { model: path.join(status.dir, piper.model), config: path.join(status.dir, piper.config), lang, voice, speed, items });
      else writeJson(job, { model: path.join(status.dir, status.state.model.path), voices: path.join(status.dir, status.state.voicesFile), lang, voice, speed, g2p, items });
      let cmd = status.python;
      let args = ['-I', path.join(kit, 'voice', piper ? 'piper_tts.py' : 'kokoro_tts.py'), 'synth', job];
      let env = { ...process.env, PYTHONNOUSERSITE: '1', HF_HUB_OFFLINE: '1' };
      if (offline) {
        const wrap = offlineWrapper();
        if (!wrap) throw new AavError('could not isolate the network for voice synthesis.');
        const w = wrap(cmd, args);
        cmd = w.cmd;
        args = w.args;
        env = { ...env, ...w.env };
      }
      const r = run(cmd, args, { env, cwd: audioDir });
      fs.writeFileSync(path.join(runDir, 'logs', 'voice.log'), `${r.stdout}\n${r.stderr}`);
      if (r.status !== 0) throw new AavError(`voice synthesis failed: ${(r.stderr || r.stdout).trim().slice(-800)}`, { hint: 'See logs/voice.log.' });
      fs.rmSync(job, { force: true });
    }
    for (const [i, x] of items.entries()) {
      for (const k of ['out', 'wordsOut']) if (exists(x[k])) rename(x[k], todo[i][k]);
    }
  }
  // timings: each sentence in its place; caption blocks split the sentence by letter count
  const r3 = (x) => Math.round(x * 1000) / 1000;
  const timeline = [];
  const fps = spec.format?.fps ?? 30;
  const whole = (d) => sceneFrames(d, fps) / fps;
  const scenes = plan.map(({ scene, parts }) => {
    if (!parts.length) return { ...scene, duration: whole(scene.duration), voiceCues: [], voiceWords: [] };
    let t = LEAD;
    const cues = [];
    const words = [];
    const sources = new Set();
    const speech = parts.map((p, i) => {
      const w = readWav(p.out);
      if (w.rate !== RATE) throw new AavError(`unexpected sample rate in ${p.out}: ${w.rate}`);
      const seconds = w.samples.length / RATE;
      const letters = p.chunks.reduce((n, c) => n + c.length, 0);
      let c0 = t;
      for (const c of p.chunks) {
        const d = (c.length / letters) * seconds;
        cues.push({ start: r3(c0), end: r3(c0 + d), text: c });
        c0 += d;
      }
      const sw = sentenceWords(p, seconds);
      sources.add(sw.source);
      for (const w of sw.words) words.push({ w: w.w, start: r3(t + w.start), end: r3(t + w.end), sentence: i });
      const at = { start: r3(t), end: r3(t + seconds), text: p.text, file: path.relative(runDir, p.out) };
      t += seconds + (i < parts.length - 1 ? GAP : 0);
      return at;
    });
    const need = Math.ceil((t + TAIL) * 10) / 10;
    const duration = whole(Math.max(scene.duration, need));
    const wordTiming = sources.has('estimated') ? 'estimated' : [...sources][0];
    timeline.push({ scene: scene.id, start: 0, duration, speech: r3(t - LEAD), sentences: speech, cues, words, wordTiming });
    return { ...scene, duration, voiceCues: cues, voiceWords: words, wordTiming };
  });
  // start of each scene in the video (scenes without narration also count on the clock)
  // counted in frames, so it never drifts
  let frames = 0;
  for (const s of scenes) {
    const tl = timeline.find((x) => x.scene === s.id);
    if (tl) tl.start = frames / fps;
    frames += sceneFrames(s.duration, fps);
  }
  const fitted = { ...spec, scenes };
  if (writeTimeline) writeJson(path.join(audioDir, 'timeline.json'), { specHash: specHash(spec), engine: engineId, voice, language: info.language, lang, g2p, speed, scenes: timeline });
  return { spec: fitted, timeline, voice, language: info.language, use: info.use, g2p, engine: engineId, stub: Boolean(status.stub) };
}

/** Merges the speech into a single track, each block at its moment. */
export function mixNarration({ timeline = [], clips = [], duration, runDir, out }) {
  const total = Math.ceil(duration * RATE);
  const mix = new Int16Array(total);
  for (const sc of timeline) {
    for (const c of sc.sentences) {
      const w = readWav(path.join(runDir, c.file));
      const at = Math.round((sc.start + c.start) * RATE);
      for (let i = 0; i < w.samples.length && at + i < total; i++) mix[at + i] = w.samples[i];
    }
  }
  // original audio of the clips (MediaClipScene): mixed on top, clamped to avoid clipping
  for (const c of clips) {
    const w = readWav(path.join(runDir, c.file));
    const at = Math.round(c.start * RATE);
    for (let i = 0; i < w.samples.length && at + i < total; i++) mix[at + i] = Math.max(-32768, Math.min(32767, mix[at + i] + w.samples[i]));
  }
  writeWav(out, mix);
  return out;
}

/**
 * Cuts the original audio of each MediaClipScene with audio "original" and writes it to audio/,
 * mono 24 kHz, loudness-normalized with a short fade at both ends. Returns where each one enters the video.
 * `temporary` writes files of this process only, for the caller to delete.
 */
export function prepareClipAudio({ spec, runDir, temporary = false }) {
  const assets = new Map((spec.assets ?? []).map((a) => [a.id, a]));
  const clips = [];
  let t = 0;
  for (const s of spec.scenes) {
    const p = s.props;
    const a = s.type === 'MediaClipScene' ? assets.get(p.media) : null;
    if (a && (p.audio ?? 'original') === 'original' && a.hasAudio !== false && !/\.(png|jpe?g|webp|svg)$/i.test(a.path)) {
      const from = p.mediaStart ?? 0;
      let end = p.mediaEnd ?? from + s.duration;
      if (a.duration) end = Math.min(end, a.duration);
      const len = Math.min(end - from, s.duration);
      if (len > 0.05) {
        const name = `clip-${s.id}.wav`;
        const rel = path.join('audio', temporary ? partialName(name) : name);
        const fadeOut = Math.min(0.2, len / 4);
        const r = run('ffmpeg', ['-v', 'error', '-nostdin', '-y', '-ss', String(from), '-t', String(len), '-i', path.join(runDir, a.path), '-vn', '-ac', '1',
          '-af', `loudnorm=I=-18:TP=-2:LRA=11,afade=t=in:st=0:d=0.05,afade=t=out:st=${Math.max(0, len - fadeOut).toFixed(3)}:d=${fadeOut.toFixed(3)}`,
          '-ar', String(RATE), '-c:a', 'pcm_s16le', path.join(runDir, rel)]);
        if (r.status === 0 && exists(path.join(runDir, rel))) clips.push({ scene: s.id, start: Math.round(t * 1000) / 1000, from, length: Math.round(len * 1000) / 1000, file: rel });
        else if (!/does not contain any stream|Output file .* does not contain/i.test(r.stderr)) throw new AavError(`could not cut the audio of clip ${s.id}: ${r.stderr.trim().slice(-400)}`);
      }
    }
    t += s.duration;
  }
  return clips;
}
