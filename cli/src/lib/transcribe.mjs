import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { EavError, exists, readJson, run, sha256File, which, writeJson } from './util.mjs';
import { findInstall, globalRoot } from './paths.mjs';

/**
 * Transcrição local (fase 4) com sherpa-onnx + Whisper em ONNX.
 *
 * eav setup --transcribe instala, com rede, o sherpa-onnx-node pelo package-lock do kit numa
 * pasta de cache e baixa o modelo do release asr-models do sherpa-onnx no GitHub (sha256 fixo).
 * Depois disso a transcrição roda sem rede. O Whisper não devolve tempos por palavra aqui, então
 * o áudio é cortado nas pausas (silencedetect do FFmpeg) em trechos de até ~12 s, e cada trecho
 * vira um segmento com início e fim.
 */

const RATE = 16000;
const MAX_CHUNK = 12; // trechos maiores que isso o Whisper corta o texto
const MIN_CHUNK = 0.6;
const LANG = { 'pt-BR': 'pt', 'en-US': 'en' };

export function transcribeLock(kit) {
  const lock = readJson(path.join(kit, 'transcribe', 'transcribe.lock.json'));
  if (!lock) throw new EavError('transcribe/transcribe.lock.json não está no kit.', { hint: 'Rode "eav validate --repair".' });
  return lock;
}

/** Pasta da transcrição: EAV_TRANSCRIBE_DIR, <instalação>/cache/transcribe ou ~/.eav/cache/transcribe. */
export function transcribeDir(opts = {}) {
  if (process.env.EAV_TRANSCRIBE_DIR) return path.resolve(process.env.EAV_TRANSCRIBE_DIR);
  const inst = findInstall(opts);
  return path.join(inst ? inst.layout.root : globalRoot(), 'cache', 'transcribe');
}

function pickModel(lock) {
  const name = process.env.EAV_TRANSCRIBE_MODEL ?? lock.defaultModel;
  const m = lock.models[name];
  if (!m) throw new EavError(`EAV_TRANSCRIBE_MODEL=${name} não existe no lock (tenho ${Object.keys(lock.models).join(', ')}).`);
  return { name, ...m };
}

/** O que está instalado. ready=true quando dá para transcrever sem rede. */
export function transcribeStatus(opts = {}) {
  if (process.env.EAV_TRANSCRIBE_STUB === '1') return { ready: true, stub: true, dir: null, detail: 'transcrição de teste (EAV_TRANSCRIBE_STUB=1, só para testes)' };
  const dir = transcribeDir(opts);
  const state = readJson(path.join(dir, 'state.json'));
  const missing = [];
  if (!exists(path.join(dir, 'node', 'node_modules', 'sherpa-onnx-node', 'package.json'))) missing.push('sherpa-onnx-node');
  const model = state?.model;
  if (!model || !['encoder', 'decoder', 'tokens'].every((k) => exists(path.join(dir, model[k])))) missing.push('modelo');
  return {
    ready: missing.length === 0,
    dir,
    state,
    missing,
    detail: missing.length ? `falta ${missing.join(', ')}` : `sherpa-onnx ${state.package.version}, Whisper ${model.name}`,
  };
}

function download(url, dest, hosts) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const tmp = `${dest}.part`;
  const r = run('curl', ['-fsSL', '--retry', '3', '-o', tmp, url]);
  if (r.missing) throw new EavError('O setup da transcrição precisa do curl para baixar o modelo.');
  if (r.status !== 0) {
    fs.rmSync(tmp, { force: true });
    throw new EavError(`não consegui baixar ${url}: ${r.stderr.trim().slice(-300)}`, { code: 'transcribe-download', hint: `Verifique se a rede libera ${hosts.join(', ')}.` });
  }
  fs.renameSync(tmp, dest);
}

/**
 * Prepara a transcrição (com rede): npm ci do sherpa-onnx-node com o lock do kit e o modelo
 * Whisper do release do sherpa-onnx, conferido pelo sha256 do lock.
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
    throw new EavError('transcribe/package-lock.json não confere com transcribe.lock.json.', { hint: 'Rode "eav validate --repair" ou "eav update".' });
  }
  const nodeDir = path.join(dir, 'node');
  const installed = exists(path.join(nodeDir, 'node_modules', 'sherpa-onnx-node', 'package.json'));
  if (installed && prev.package?.lockSha256 === lockSha) steps.push({ step: 'transcrição: pacote', status: 'skipped', detail: 'já instalado com este lock' });
  else {
    if (!which('npm')) throw new EavError('O setup da transcrição precisa de npm.', { hint: 'Instale o Node 22.19+ com npm.' });
    fs.rmSync(nodeDir, { recursive: true, force: true });
    fs.mkdirSync(nodeDir, { recursive: true });
    fs.copyFileSync(path.join(kit, 'transcribe', 'package.json'), path.join(nodeDir, 'package.json'));
    fs.copyFileSync(lockFile, path.join(nodeDir, 'package-lock.json'));
    log('instalando sherpa-onnx-node (versões fixadas pelo lock)');
    // --ignore-scripts: o pacote não precisa de script de instalação; o binário vem pronto no pacote da plataforma
    const r = run('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund', '--loglevel=error'], { cwd: nodeDir, shell: process.platform === 'win32' });
    if (r.status !== 0) throw new EavError(`npm ci da transcrição falhou: ${(r.stderr || r.stdout).slice(-1200)}`, { hint: 'Confira o acesso a registry.npmjs.org.' });
    steps.push({ step: 'transcrição: pacote', status: 'done', detail: `sherpa-onnx-node ${lock.package.version}` });
  }
  const m = pickModel(lock);
  const modelDir = path.join('model', m.dir);
  const files = { encoder: path.join(modelDir, m.encoder), decoder: path.join(modelDir, m.decoder), tokens: path.join(modelDir, m.tokens) };
  const have = prev.model?.name === m.name && prev.model?.sha256 === m.sha256 && Object.values(files).every((f) => exists(path.join(dir, f)));
  if (have) steps.push({ step: 'transcrição: modelo', status: 'skipped', detail: `Whisper ${m.name} já baixado` });
  else {
    const archive = path.join(dir, 'download', m.file);
    const url = `https://github.com/${m.repo}/releases/download/${m.tag}/${m.file}`;
    if (!(exists(archive) && sha256File(archive) === m.sha256)) {
      log(`baixando o modelo Whisper ${m.name} (${Math.round(m.bytes / 1e6)} MB) do release ${m.tag} de ${m.repo}`);
      download(url, archive, lock.hosts);
    }
    const got = sha256File(archive);
    if (got !== m.sha256) {
      fs.rmSync(archive, { force: true });
      throw new EavError(`${m.file} veio com sha256 ${got}, o lock pede ${m.sha256}.`, { code: 'transcribe-hash' });
    }
    log('extraindo o modelo');
    const tmp = path.join(dir, 'model', `.tmp-${m.name}`);
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.mkdirSync(tmp, { recursive: true });
    const t = run('tar', ['--no-same-owner', '-xjf', archive, '-C', tmp, `${m.dir}/${m.encoder}`, `${m.dir}/${m.decoder}`, `${m.dir}/${m.tokens}`]);
    if (t.status !== 0) throw new EavError(`não consegui extrair ${m.file}: ${t.stderr.trim().slice(-400)}`, { hint: 'O setup usa tar com bzip2.' });
    fs.rmSync(path.join(dir, modelDir), { recursive: true, force: true });
    fs.renameSync(path.join(tmp, m.dir), path.join(dir, modelDir));
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.rmSync(archive, { force: true });
    steps.push({ step: 'transcrição: modelo', status: 'done', detail: `Whisper ${m.name} (${m.repo}@${m.tag})` });
  }
  const state = {
    engine: 'sherpa-onnx',
    package: { name: lock.package.name, version: lock.package.version, lockSha256: lockSha },
    model: { name: m.name, repo: m.repo, tag: m.tag, file: m.file, sha256: m.sha256, license: m.license, ...files },
    at: new Date().toISOString(),
  };
  // confere se o binário carrega nesta máquina
  loadSherpa(dir);
  writeJson(path.join(dir, 'state.json'), state);
  return { dir, steps, state };
}

function loadSherpa(dir) {
  try {
    const req = createRequire(path.join(dir, 'node', 'package.json'));
    return req('sherpa-onnx-node');
  } catch (err) {
    throw new EavError(`o sherpa-onnx-node não carregou nesta máquina: ${String(err.message).slice(0, 300)}`, { hint: 'Rode "eav setup --transcribe" de novo.' });
  }
}

/** Lê um WAV PCM 16 bits mono (o que o extractWav gera) como Float32Array. */
export function readWav16(file) {
  const b = fs.readFileSync(file);
  if (b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WAVE') throw new EavError(`não é WAV: ${file}`);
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
      if (bits !== 16 || channels !== 1) throw new EavError(`WAV precisa ser mono 16 bits: ${file}`);
      const n = Math.floor(Math.min(size, b.length - off - 8) / 2);
      const out = new Float32Array(n);
      for (let i = 0; i < n; i++) out[i] = b.readInt16LE(off + 8 + i * 2) / 32768;
      return { samples: out, rate };
    }
    off += 8 + size + (size % 2);
  }
  throw new EavError(`WAV sem dados: ${file}`);
}

/** Extrai o áudio de um arquivo como WAV mono 16 kHz. Devolve false se não houver áudio. */
export function extractWav(input, out, rate = RATE) {
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const r = run('ffmpeg', ['-v', 'error', '-nostdin', '-y', '-i', input, '-vn', '-ac', '1', '-ar', String(rate), '-c:a', 'pcm_s16le', out]);
  return r.status === 0 && exists(out) && fs.statSync(out).size > 44;
}

/** Pausas do áudio (silencedetect). */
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

/** Ponto mais quieto (janela de 0,1 s) entre a e b, para cortar um trecho longo sem pausa. */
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
 * Trechos com fala: o complemento das pausas, com os longos cortados no ponto mais quieto.
 * Exportado para os testes.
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
 * Transcreve um WAV 16 kHz mono. Devolve { engine, model, language, segments: [{start, end, text}] }.
 * Roda sem rede. Com EAV_TRANSCRIBE_STUB=1 (testes) devolve um texto de teste por trecho.
 */
export function transcribeWav(wav, { language = 'pt-BR', opts = {}, log = () => {} } = {}) {
  const status = transcribeStatus(opts);
  if (!status.ready) {
    throw new EavError(`a transcrição não está instalada (${status.detail}).`, { code: 'transcribe-missing', hint: 'Rode "eav setup --transcribe" uma vez, com rede, ou passe a transcrição pronta com --transcript.' });
  }
  const { samples, rate } = readWav16(wav);
  const chunks = speechChunks(samples, rate, silences(wav));
  if (status.stub) {
    return { engine: 'stub', model: null, language, segments: chunks.map((c, i) => ({ ...c, text: `fala de teste ${i + 1}` })) };
  }
  const sherpa = loadSherpa(status.dir);
  const m = status.state.model;
  const lang = LANG[language] ?? 'pt';
  const recognizer = new sherpa.OfflineRecognizer({
    featConfig: { sampleRate: RATE, featureDim: 80 },
    modelConfig: {
      whisper: { encoder: path.join(status.dir, m.encoder), decoder: path.join(status.dir, m.decoder), language: lang, task: 'transcribe', tailPaddings: -1 },
      tokens: path.join(status.dir, m.tokens),
      numThreads: Math.max(1, Math.min(4, (process.env.EAV_TRANSCRIBE_THREADS | 0) || 4)),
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
    log(`trecho ${i + 1}/${chunks.length}`);
    // o Whisper às vezes "ouve" legenda de vídeo em trecho de música; descarta o que não é fala
    if (text && !/^(\[|\()?(m[úu]sica|music|aplausos|applause|legendas? .*)(\]|\))?\.?$/i.test(text)) segments.push({ ...c, text });
  });
  return { engine: `sherpa-onnx@${status.state.package.version}`, model: `whisper-${m.name}`, language, segments };
}

/** Lê uma transcrição pronta (.srt, .vtt, .json com segments ou .txt sem tempos). */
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
  if (!segments.length) throw new EavError(`não achei falas em ${file}.`, { hint: 'Aceito .srt, .vtt, .json ({"segments":[{"start","end","text"}]}) ou .txt.' });
  return { engine: 'arquivo', model: null, language: null, file: path.basename(file), segments };
}
