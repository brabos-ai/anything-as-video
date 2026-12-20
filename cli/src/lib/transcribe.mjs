import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { AavError, exists, readJson, run, sha256File, which, writeJson } from './util.mjs';
import { findInstall, globalRoot } from './paths.mjs';

/**
 * Local transcription (phase 4) with sherpa-onnx + Whisper in ONNX.
 *
 * aav setup --transcribe installs, with network access, sherpa-onnx-node from the kit's package-lock
 * into a cache folder and downloads the model from sherpa-onnx's asr-models release on GitHub (pinned sha256).
 * After that, transcription runs offline. Whisper does not return per-word timings here, so
 * the audio is cut at pauses (FFmpeg silencedetect) into chunks of up to ~12 s, and each chunk
 * becomes a segment with a start and an end.
 */

const RATE = 16000;
const MAX_CHUNK = 12; // Whisper truncates the text of chunks longer than this
const MIN_CHUNK = 0.6;
const LANG = { 'pt-BR': 'pt', 'en-US': 'en' };

export function transcribeLock(kit) {
  const lock = readJson(path.join(kit, 'transcribe', 'transcribe.lock.json'));
  if (!lock) throw new AavError('transcribe/transcribe.lock.json is missing from the kit.', { hint: 'Run "aav validate --repair".' });
  return lock;
}

/** Transcription folder: AAV_TRANSCRIBE_DIR, <install>/cache/transcribe or ~/.aav/cache/transcribe. */
export function transcribeDir(opts = {}) {
  if (process.env.AAV_TRANSCRIBE_DIR) return path.resolve(process.env.AAV_TRANSCRIBE_DIR);
  const inst = findInstall(opts);
  return path.join(inst ? inst.layout.root : globalRoot(), 'cache', 'transcribe');
}

function pickModel(lock) {
  const name = process.env.AAV_TRANSCRIBE_MODEL ?? lock.defaultModel;
  const m = lock.models[name];
  if (!m) throw new AavError(`AAV_TRANSCRIBE_MODEL=${name} is not in the lock (available: ${Object.keys(lock.models).join(', ')}).`);
  return { name, ...m };
}

/** What is installed. ready=true when transcription can run offline. */
export function transcribeStatus(opts = {}) {
  if (process.env.AAV_TRANSCRIBE_STUB === '1') return { ready: true, stub: true, dir: null, detail: 'test transcription (AAV_TRANSCRIBE_STUB=1, tests only)' };
  const dir = transcribeDir(opts);
  const state = readJson(path.join(dir, 'state.json'));
  const missing = [];
  if (!exists(path.join(dir, 'node', 'node_modules', 'sherpa-onnx-node', 'package.json'))) missing.push('sherpa-onnx-node');
  const model = state?.model;
  if (!model || !['encoder', 'decoder', 'tokens'].every((k) => exists(path.join(dir, model[k])))) missing.push('model');
  return {
    ready: missing.length === 0,
    dir,
    state,
    missing,
    detail: missing.length ? `missing ${missing.join(', ')}` : `sherpa-onnx ${state.package.version}, Whisper ${model.name}`,
  };
}

function download(url, dest, hosts) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const tmp = `${dest}.part`;
  const r = run('curl', ['-fsSL', '--retry', '3', '-o', tmp, url]);
  if (r.missing) throw new AavError('Transcription setup needs curl to download the model.');
  if (r.status !== 0) {
    fs.rmSync(tmp, { force: true });
    throw new AavError(`could not download ${url}: ${r.stderr.trim().slice(-300)}`, { code: 'transcribe-download', hint: `Check that the network allows ${hosts.join(', ')}.` });
  }
  fs.renameSync(tmp, dest);
}

/**
 * Prepares transcription (with network access): npm ci of sherpa-onnx-node with the kit's lock, and the
 * Whisper model from the sherpa-onnx release, verified against the lock's sha256.
 */
export function setupTranscribe({ kit, opts = {}, log = () => {} }) {
  const lock = transcribeLock(kit);
  const dir = transcribeDir(opts);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const steps = [];
  const prev = readJson(path.join(dir, 'state.json')) ?? {};
  const lockFile = path.join(kit, 'transcribe', 'package-lock.json');
  const lockSha = sha256File(lockFile);
  if (lockSha !== lock.package.lockSha256) {
    throw new AavError('transcribe/package-lock.json does not match transcribe.lock.json.', { hint: 'Run "aav validate --repair" or "aav update".' });
  }
  const nodeDir = path.join(dir, 'node');
  const installed = exists(path.join(nodeDir, 'node_modules', 'sherpa-onnx-node', 'package.json'));
  if (installed && prev.package?.lockSha256 === lockSha) steps.push({ step: 'transcription: package', status: 'skipped', detail: 'already installed with this lock' });
  else {
    if (!which('npm')) throw new AavError('Transcription setup needs npm.', { hint: 'Install Node 22.19+ with npm.' });
    fs.rmSync(nodeDir, { recursive: true, force: true });
    fs.mkdirSync(nodeDir, { recursive: true });
    fs.copyFileSync(path.join(kit, 'transcribe', 'package.json'), path.join(nodeDir, 'package.json'));
    fs.copyFileSync(lockFile, path.join(nodeDir, 'package-lock.json'));
    log('installing sherpa-onnx-node (versions pinned by the lock)');
    // --ignore-scripts: the package needs no install script; the binary ships prebuilt in the platform package
    const r = run('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund', '--loglevel=error'], { cwd: nodeDir, shell: process.platform === 'win32' });
    if (r.status !== 0) throw new AavError(`transcription npm ci failed: ${(r.stderr || r.stdout).slice(-1200)}`, { hint: 'Check access to registry.npmjs.org.' });
    steps.push({ step: 'transcription: package', status: 'done', detail: `sherpa-onnx-node ${lock.package.version}` });
  }
  const m = pickModel(lock);
  const modelDir = path.join('model', m.dir);
  const files = { encoder: path.join(modelDir, m.encoder), decoder: path.join(modelDir, m.decoder), tokens: path.join(modelDir, m.tokens) };
  const have = prev.model?.name === m.name && prev.model?.sha256 === m.sha256 && Object.values(files).every((f) => exists(path.join(dir, f)));
  if (have) steps.push({ step: 'transcription: model', status: 'skipped', detail: `Whisper ${m.name} already downloaded` });
  else {
    const archive = path.join(dir, 'download', m.file);
    const url = `https://github.com/${m.repo}/releases/download/${m.tag}/${m.file}`;
    if (!(exists(archive) && sha256File(archive) === m.sha256)) {
      log(`downloading the Whisper ${m.name} model (${Math.round(m.bytes / 1e6)} MB) from release ${m.tag} of ${m.repo}`);
      download(url, archive, lock.hosts);
    }
    const got = sha256File(archive);
    if (got !== m.sha256) {
      fs.rmSync(archive, { force: true });
      throw new AavError(`${m.file} has sha256 ${got}, the lock expects ${m.sha256}.`, { code: 'transcribe-hash' });
    }
    log('extracting the model');
    const tmp = path.join(dir, 'model', `.tmp-${m.name}`);
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.mkdirSync(tmp, { recursive: true });
    const t = run('tar', ['--no-same-owner', '-xjf', archive, '-C', tmp, `${m.dir}/${m.encoder}`, `${m.dir}/${m.decoder}`, `${m.dir}/${m.tokens}`]);
    if (t.status !== 0) throw new AavError(`could not extract ${m.file}: ${t.stderr.trim().slice(-400)}`, { hint: 'Setup uses tar with bzip2.' });
    fs.rmSync(path.join(dir, modelDir), { recursive: true, force: true });
    fs.renameSync(path.join(tmp, m.dir), path.join(dir, modelDir));
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.rmSync(archive, { force: true });
    steps.push({ step: 'transcription: model', status: 'done', detail: `Whisper ${m.name} (${m.repo}@${m.tag})` });
  }
  const state = {
    engine: 'sherpa-onnx',
    package: { name: lock.package.name, version: lock.package.version, lockSha256: lockSha },
    model: { name: m.name, repo: m.repo, tag: m.tag, file: m.file, sha256: m.sha256, license: m.license, ...files },
    at: new Date().toISOString(),
  };
  // checks that the binary loads on this machine
  loadSherpa(dir);
  writeJson(path.join(dir, 'state.json'), state);
  return { dir, steps, state };
}

function loadSherpa(dir) {
  try {
    const req = createRequire(path.join(dir, 'node', 'package.json'));
    return req('sherpa-onnx-node');
  } catch (err) {
    throw new AavError(`sherpa-onnx-node failed to load on this machine: ${String(err.message).slice(0, 300)}`, { hint: 'Run "aav setup --transcribe" again.' });
  }
}

/** Reads a mono 16-bit PCM WAV (what extractWav produces) as a Float32Array. */
export function readWav16(file) {
  const b = fs.readFileSync(file);
  if (b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WAVE') throw new AavError(`not a WAV file: ${file}`);
  let off = 12;
  let rate = 0;
  let bits = 0;
  let channels = 0;
  while (off + 8 <= b.length) {
    const id = b.toString('ascii', off, off + 4);
    const size = b.readUInt32LE(off + 4);
    if (id === 'fmt ') {
      channels = b.readUInt16LE(off + 10);
      rate = b.readUInt32LE(off + 12);
      bits = b.readUInt16LE(off + 22);
    } else if (id === 'data') {
      if (bits !== 16 || channels !== 1) throw new AavError(`WAV must be mono 16-bit: ${file}`);
      const n = Math.floor(Math.min(size, b.length - off - 8) / 2);
      const out = new Float32Array(n);
      for (let i = 0; i < n; i++) out[i] = b.readInt16LE(off + 8 + i * 2) / 32768;
      return { samples: out, rate };
    }
    off += 8 + size + (size % 2);
  }
  throw new AavError(`WAV has no data: ${file}`);
}

/** Extracts a file's audio as mono 16 kHz WAV. Returns false if there is no audio. */
export function extractWav(input, out, rate = RATE) {
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const r = run('ffmpeg', ['-v', 'error', '-nostdin', '-y', '-i', input, '-vn', '-ac', '1', '-ar', String(rate), '-c:a', 'pcm_s16le', out]);
  return r.status === 0 && exists(out) && fs.statSync(out).size > 44;
}

/** Pauses in the audio (silencedetect). */
export function silences(wav, { noise = -35, min = 0.35 } = {}) {
  const r = run('ffmpeg', ['-v', 'info', '-nostdin', '-i', wav, '-af', `silencedetect=noise=${noise}dB:d=${min}`, '-f', 'null', '-']);
  const out = [];
  let start = null;
  for (const line of r.stderr.split('\n')) {
    const s = line.match(/silence_start:\s*(-?[\d.]+)/);
    const e = line.match(/silence_end:\s*([\d.]+)/);
    if (s) start = Math.max(0, Number(s[1]));
    if (e && start !== null) {
      out.push({ start, end: Number(e[1]) });
      start = null;
    }
  }
  if (start !== null) out.push({ start, end: Infinity });
  return out;
}

/** Quietest point (0.1 s window) between a and b, to cut a long chunk that has no pause. */
function quietest(samples, rate, a, b) {
  const win = Math.round(rate * 0.1);
  let best = b;
  let bestE = Infinity;
  for (let t = Math.round(a * rate); t + win <= Math.round(b * rate); t += win) {
    let e = 0;
    for (let i = t; i < t + win; i++) e += samples[i] * samples[i];
    if (e < bestE) {
      bestE = e;
      best = (t + win / 2) / rate;
    }
  }
  return best;
}

/**
 * Chunks with speech: the complement of the pauses, with long ones cut at the quietest point.
 * Exported for the tests.
 */
export function speechChunks(samples, rate, quiet, { max = MAX_CHUNK, min = MIN_CHUNK } = {}) {
  const dur = samples.length / rate;
  const voiced = [];
  let t = 0;
  for (const q of quiet) {
    if (q.start - t >= min) voiced.push({ start: t, end: Math.min(q.start, dur) });
    t = Math.min(dur, q.end);
  }
  if (dur - t >= min) voiced.push({ start: t, end: dur });
  const out = [];
  for (const v of voiced) {
    let a = v.start;
    while (v.end - a > max) {
      const cut = quietest(samples, rate, a + max * 0.6, a + max);
      out.push({ start: a, end: cut });
      a = cut;
    }
    if (v.end - a >= min / 2) out.push({ start: a, end: v.end });
  }
  const r2 = (x) => Math.round(x * 100) / 100;
  return out.map((c) => ({ start: r2(c.start), end: r2(c.end) }));
}

function cleanText(s) {
  return String(s ?? '')
    .replace(/\s+/g, ' ')
    .replace(/^\s*[-–]\s*/, '')
    .trim();
}

/**
 * Transcribes a mono 16 kHz WAV. Returns { engine, model, language, segments: [{start, end, text}] }.
 * Runs offline. With AAV_TRANSCRIBE_STUB=1 (tests) it returns a test text per chunk.
 */
export function transcribeWav(wav, { language = 'en-US', opts = {}, log = () => {} } = {}) {
  const status = transcribeStatus(opts);
  if (!status.ready) {
    throw new AavError(`transcription is not installed (${status.detail}).`, { code: 'transcribe-missing', hint: 'Run "aav setup --transcribe" once, with network access, or pass a ready transcript with --transcript.' });
  }
  const { samples, rate } = readWav16(wav);
  const chunks = speechChunks(samples, rate, silences(wav));
  if (status.stub) {
    return { engine: 'stub', model: null, language, segments: chunks.map((c, i) => ({ ...c, text: `test speech ${i + 1}` })) };
  }
  const sherpa = loadSherpa(status.dir);
  const m = status.state.model;
  const lang = LANG[language] ?? 'en';
  const recognizer = new sherpa.OfflineRecognizer({
    featConfig: { sampleRate: RATE, featureDim: 80 },
    modelConfig: {
      whisper: { encoder: path.join(status.dir, m.encoder), decoder: path.join(status.dir, m.decoder), language: lang, task: 'transcribe', tailPaddings: -1 },
      tokens: path.join(status.dir, m.tokens),
      numThreads: Math.max(1, Math.min(4, (process.env.AAV_TRANSCRIBE_THREADS | 0) || 4)),
      provider: 'cpu',
      debug: 0,
    },
  });
  const segments = [];
  chunks.forEach((c, i) => {
    const a = Math.round(c.start * rate);
    const b = Math.round(c.end * rate);
    const stream = recognizer.createStream();
    stream.acceptWaveform({ samples: samples.subarray(a, b), sampleRate: rate });
    recognizer.decode(stream);
    const text = cleanText(recognizer.getResult(stream).text);
    log(`chunk ${i + 1}/${chunks.length}`);
    // Whisper sometimes "hears" video subtitles in music; drop what is not speech (the pattern keeps Portuguese words on purpose, for pt-BR audio)
    if (text && !/^(\[|\()?(m[úu]sica|music|aplausos|applause|legendas? .*)(\]|\))?\.?$/i.test(text)) segments.push({ ...c, text });
  });
  return { engine: `sherpa-onnx@${status.state.package.version}`, model: `whisper-${m.name}`, language, segments };
}

/** Reads a ready transcript (.srt, .vtt, .json with segments, or .txt without timings). */
export function readTranscript(file, { duration = null } = {}) {
  const ext = path.extname(file).toLowerCase();
  const text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  const tc = (s) => {
    const m = s.trim().match(/^(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})$/);
    if (!m) return NaN;
    return Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4].padEnd(3, '0')) / 1000;
  };
  let segments = [];
  if (ext === '.json') {
    const j = JSON.parse(text);
    segments = (Array.isArray(j) ? j : j.segments ?? []).map((s) => ({ start: Number(s.start), end: Number(s.end), text: cleanText(s.text) }));
  } else if (ext === '.srt' || ext === '.vtt') {
    for (const block of text.replace(/\r/g, '').split(/\n\s*\n/)) {
      const lines = block.split('\n').filter((l) => l.trim() && l.trim() !== 'WEBVTT');
      const i = lines.findIndex((l) => l.includes('-->'));
      if (i < 0) continue;
      const [a, b] = lines[i].split('-->').map((x) => tc(x.trim().split(/\s+/)[0]));
      const t = cleanText(lines.slice(i + 1).join(' ').replace(/<[^>]+>/g, ''));
      if (Number.isFinite(a) && Number.isFinite(b) && t) segments.push({ start: a, end: b, text: t });
    }
  } else {
    const t = cleanText(text);
    if (t) segments.push({ start: 0, end: duration ?? 0, text: t, untimed: true });
  }
  const r2 = (x) => Math.round(x * 100) / 100;
  segments = segments.filter((s) => Number.isFinite(s.start) && Number.isFinite(s.end) && s.end >= s.start && s.text).map((s) => ({ ...s, start: r2(s.start), end: r2(s.end) }));
  if (!segments.length) throw new AavError(`found no speech in ${file}.`, { hint: 'Accepted: .srt, .vtt, .json ({"segments":[{"start","end","text"}]}) or .txt.' });
  return { engine: 'file', model: null, language: null, file: path.basename(file), segments };
}
