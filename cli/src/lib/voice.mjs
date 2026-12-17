import fs from 'node:fs';
import path from 'node:path';
import { EavError, exists, readJson, run, sha256File, sha256Text, which, writeJson } from './util.mjs';
import { findInstall, globalRoot } from './paths.mjs';
import { offlineWrapper } from './isolate.mjs';
import { narrationSentences } from './timing.mjs';

/**
 * Narração local com Kokoro (fase 5).
 *
 * eav setup --voice prepara, com rede, um ambiente Python com kokoro-onnx (hashes fixos)
 * e o modelo Kokoro-82M v1.0 em ONNX (release do kokoro-onnx no GitHub, ou Hugging Face). Depois disso, a síntese roda sem rede, dentro do
 * mesmo isolamento do render. Cada frase é falada inteira (entonação natural); quando a
 * frase tem mais de um bloco de legenda, o tempo dela é dividido pelos blocos conforme o
 * número de letras. A cena cresce quando a fala é mais longa que ela.
 */

const RATE = 24000;
const LEAD = 0.4; // silêncio antes da primeira fala da cena
const TAIL = 0.6; // respiro depois da última fala
const GAP = 0.3; // pausa entre frases
const LANG = { p: 'pt-br', a: 'en-us', b: 'en-gb' };

export function voiceLock(kit) {
  const lock = readJson(path.join(kit, 'voice', 'voice.lock.json'));
  if (!lock) throw new EavError('voice/voice.lock.json não está no kit.', { hint: 'Rode "eav validate --repair".' });
  return lock;
}

/** Pasta da voz: EAV_VOICE_DIR, <instalação>/cache/voice ou ~/.eav/cache/voice. */
export function voiceDir(opts = {}) {
  if (process.env.EAV_VOICE_DIR) return path.resolve(process.env.EAV_VOICE_DIR);
  const inst = findInstall(opts);
  return path.join(inst ? inst.layout.root : globalRoot(), 'cache', 'voice');
}

function venvPython(dir) {
  return process.platform === 'win32' ? path.join(dir, 'venv', 'Scripts', 'python.exe') : path.join(dir, 'venv', 'bin', 'python');
}

/** O que está instalado da voz. ready=true quando dá para sintetizar sem rede. */
export function voiceStatus(opts = {}) {
  if (process.env.EAV_VOICE_STUB === '1') return { ready: true, stub: true, dir: null, detail: 'voz de teste (EAV_VOICE_STUB=1, só para testes)' };
  const dir = voiceDir(opts);
  const state = readJson(path.join(dir, 'state.json'));
  const python = venvPython(dir);
  const missing = [];
  if (!exists(python)) missing.push('ambiente Python');
  if (!state?.model || !exists(path.join(dir, state.model.path))) missing.push('modelo');
  if (!state?.voicesFile || !exists(path.join(dir, state.voicesFile))) missing.push('vozes');
  return {
    ready: missing.length === 0,
    dir,
    python,
    state,
    missing,
    detail: missing.length ? `falta ${missing.join(', ')}` : `Kokoro ${state.model.repo}@${state.model.revision.slice(0, 10)}, vozes ${state.voices.join(', ')}`,
  };
}

function findPython(lock) {
  const ok = (bin) => {
    const r = run(bin, ['-c', 'import sys;print("%d.%d"%sys.version_info[:2])']);
    if (r.status !== 0) return null;
    const v = r.stdout.trim();
    return v >= lock.python.min && v <= lock.python.max ? v : null;
  };
  const names = process.platform === 'win32' ? ['py -3.13', 'py -3.12', 'python'] : ['python3.13', 'python3.12', 'python3'];
  for (const n of names) {
    const [bin, ...pre] = n.split(' ');
    if (!which(bin)) continue;
    if (pre.length) {
      const r = run(bin, [...pre, '-c', 'import sys;print(sys.executable)']);
      if (r.status === 0 && ok(r.stdout.trim())) return r.stdout.trim();
      continue;
    }
    if (ok(bin)) return which(bin);
  }
  return null;
}

/** Baixa um arquivo com curl (respeita o proxy do sistema e segue redirecionamentos). */
function download(url, dest, hosts) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const tmp = `${dest}.part`;
  const r = run('curl', ['-fsSL', '--retry', '3', '-o', tmp, url]);
  if (r.missing) throw new EavError('O setup da voz precisa do curl para baixar o modelo.');
  if (r.status !== 0) {
    fs.rmSync(tmp, { force: true });
    throw new EavError(`não consegui baixar ${url}: ${r.stderr.trim().slice(-300)}`, {
      code: 'voice-download',
      hint: `Verifique se a rede libera ${hosts.join(', ')}.`,
    });
  }
  fs.renameSync(tmp, dest);
}

function hfJson(url) {
  const r = run('curl', ['-fsSL', '--retry', '3', url]);
  if (r.status !== 0) {
    throw new EavError(`não consegui falar com o Hugging Face (${url}): ${r.stderr.trim().slice(-300)}`, {
      code: 'voice-download',
      hint: 'Libere huggingface.co e *.hf.co, ou use a fonte do GitHub (EAV_VOICE_SOURCE=github).',
    });
  }
  return JSON.parse(r.stdout);
}

/** Fontes do modelo na ordem do lock (v1 vira uma fonte Hugging Face). EAV_VOICE_SOURCE escolhe uma. */
export function modelSources(lock) {
  const m = lock.model;
  const all = m.sources ?? [{ name: 'huggingface', kind: 'huggingface', source: m.source, repo: m.repo, revision: m.revision, files: m.files, hosts: ['huggingface.co', '*.hf.co'] }];
  const want = process.env.EAV_VOICE_SOURCE;
  if (!want) return all;
  const picked = all.filter((s) => s.name === want);
  if (!picked.length) throw new EavError(`EAV_VOICE_SOURCE=${want} não existe no lock (tenho ${all.map((s) => s.name).join(', ')}).`);
  return picked;
}

/** Baixa (ou reaproveita) um arquivo e confere o sha256 do lock. Devolve o sha256. */
function fetchChecked({ url, dest, expected, known, hosts, log, rel }) {
  if (exists(dest)) {
    const got = sha256File(dest);
    if ((expected && got === expected) || (!expected && known && got === known)) return got;
  }
  log(`baixando ${rel}`);
  download(url, dest, hosts);
  const got = sha256File(dest);
  if (expected && expected !== got) {
    fs.rmSync(dest, { force: true });
    throw new EavError(`${rel} veio com sha256 ${got}, o lock pede ${expected}.`, { code: 'voice-hash' });
  }
  return got;
}

/** Release do GitHub: um .onnx e um arquivo de vozes já no formato do kokoro-onnx. */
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

/** Hugging Face: modelo + um .bin por voz, juntados num .npz pelo kokoro_tts.py. */
function fetchFromHuggingface({ src, dir, prev, voices, kit, python, log }) {
  const revision = src.revision ?? (prev.model?.repo === src.repo && prev.model?.pinnedFromMain ? prev.model.revision : null) ?? hfJson(`${src.source}/api/models/${src.repo}/revision/main`).sha;
  if (!/^[0-9a-f]{40}$/.test(revision ?? '')) throw new EavError(`commit inválido para ${src.repo}: ${revision}`);
  const files = { model: src.files.model.path, ...Object.fromEntries(voices.map((v) => [v, `voices/${v}.bin`])) };
  const sha = {};
  for (const [key, rel] of Object.entries(files)) {
    const known = prev.model?.revision === revision ? prev.model.sha256?.[rel] : null;
    const expected = key === 'model' ? src.files.model.sha256 : (src.files.voices?.[key]?.sha256 ?? null);
    sha[rel] = fetchChecked({ url: `${src.source}/${src.repo}/resolve/${revision}/${rel}`, dest: path.join(dir, 'model', revision, rel), expected, known, hosts: src.hosts ?? ['huggingface.co', '*.hf.co'], log, rel });
  }
  const voicesFile = path.join('model', revision, 'voices.npz');
  const b = run(python, ['-I', path.join(kit, 'voice', 'kokoro_tts.py'), 'build-voices', path.join(dir, 'model', revision, 'voices'), path.join(dir, voicesFile)]);
  if (b.status !== 0) throw new EavError(`não consegui montar o arquivo de vozes: ${(b.stderr || b.stdout).slice(-600)}`);
  return {
    model: { source: 'huggingface', repo: src.repo, revision, pinnedFromMain: !src.revision, path: path.join('model', revision, src.files.model.path), sha256: sha },
    voicesFile,
  };
}

/**
 * Prepara a voz (com rede): venv + pacotes com hash + modelo + vozes.
 * O modelo vem da primeira fonte do lock que funcionar (GitHub, depois Hugging Face).
 * Arquivos com sha256 no lock são conferidos; os outros têm o sha256 gravado em state.json.
 */
export function setupVoice({ kit, opts = {}, log = () => {} }) {
  const lock = voiceLock(kit);
  const dir = voiceDir(opts);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const steps = [];
  const prev = readJson(path.join(dir, 'state.json')) ?? {};
  const reqFile = path.join(kit, lock.requirements);
  const reqSha = sha256File(reqFile);
  const python = venvPython(dir);
  if (exists(python) && prev.requirementsSha === reqSha) steps.push({ step: 'voz: python', status: 'skipped', detail: 'ambiente já instalado com este lock' });
  else {
    const sys = findPython(lock);
    if (!sys) throw new EavError(`A voz precisa de Python ${lock.python.min} ou ${lock.python.max}.`, { hint: 'Instale o Python e rode "eav setup --voice" de novo.' });
    fs.rmSync(path.join(dir, 'venv'), { recursive: true, force: true });
    log('criando o ambiente Python da voz');
    let r = run(sys, ['-m', 'venv', path.join(dir, 'venv')]);
    if (r.status !== 0) throw new EavError(`python -m venv falhou: ${(r.stderr || r.stdout).slice(-600)}`);
    log('instalando kokoro-onnx e dependências (hashes fixos)');
    r = run(python, ['-m', 'pip', 'install', '--disable-pip-version-check', '--no-input', '--require-hashes', '--only-binary=:all:', '-r', reqFile]);
    if (r.status !== 0) throw new EavError(`pip install falhou: ${(r.stderr || r.stdout).slice(-1200)}`, { hint: 'Confira o acesso a pypi.org e files.pythonhosted.org.' });
    steps.push({ step: 'voz: python', status: 'done', detail: 'kokoro-onnx instalado com hashes fixos' });
  }
  const check = run(python, ['-I', path.join(kit, 'voice', 'kokoro_tts.py'), 'check']);
  if (check.status !== 0) throw new EavError(`o ambiente da voz não importou: ${(check.stderr || check.stdout).slice(-800)}`);

  const voices = Object.keys(lock.model.voices);
  const failures = [];
  let got = null;
  for (const src of modelSources(lock)) {
    try {
      log(`modelo: fonte ${src.name} (${src.repo})`);
      got = src.kind === 'github-release' ? fetchFromGithub({ src, dir, prev, log }) : fetchFromHuggingface({ src, dir, prev, voices, kit, python, log });
      const have = run(python, ['-I', path.join(kit, 'voice', 'kokoro_tts.py'), 'list-voices', path.join(dir, got.voicesFile)]);
      if (have.status !== 0) throw new EavError(`não consegui ler o arquivo de vozes: ${(have.stderr || have.stdout).slice(-400)}`);
      const listed = JSON.parse(have.stdout.trim().split('\n').pop()).voices;
      const missing = voices.filter((v) => !listed.includes(v));
      if (missing.length) throw new EavError(`o arquivo de vozes de ${src.name} não tem ${missing.join(', ')}.`);
      break;
    } catch (e) {
      // hash errado não cai para a próxima fonte: é sinal de arquivo trocado, não de rede
      if (e.code === 'voice-hash') throw e;
      failures.push(`${src.name}: ${e.message}`);
      log(`fonte ${src.name} falhou: ${e.message}`);
      got = null;
    }
  }
  if (!got) throw new EavError(`não consegui baixar o modelo Kokoro de nenhuma fonte. ${failures.join(' | ')}`, { code: 'voice-download', hint: 'Libere github.com e release-assets.githubusercontent.com (ou huggingface.co e *.hf.co).' });
  steps.push({ step: 'voz: modelo', status: 'done', detail: `${got.model.source}: ${got.model.repo}@${got.model.revision.slice(0, 16)}` });
  const state = {
    engine: 'kokoro',
    requirementsSha: reqSha,
    model: { ...got.model, license: lock.model.license },
    voicesFile: got.voicesFile,
    voices,
    at: new Date().toISOString(),
  };
  writeJson(path.join(dir, 'state.json'), state);
  return { dir, steps, state };
}

/** Catálogo de vozes por idioma do vídeo (voice/catalog.json). */
export function voiceCatalog(kit) {
  const cat = readJson(path.join(kit, 'voice', 'catalog.json'));
  if (!cat) throw new EavError('voice/catalog.json não está no kit.', { hint: 'Rode "eav validate --repair".' });
  return cat;
}

/** Idioma do vídeo (pt-BR, en-US) e uso de uma voz segundo o catálogo, ou null se a voz não está nele. */
export function voiceInfo(kit, voiceId) {
  for (const [language, entry] of Object.entries(voiceCatalog(kit).languages)) {
    const v = entry.voices.find((x) => x.id === voiceId);
    if (v) return { ...v, language, kokoroLang: entry.kokoroLang, g2p: entry.g2p ?? 'misaki', lexicon: entry.lexicon };
  }
  return null;
}

/** Voz padrão do idioma do vídeo. */
export function defaultVoice(kit, language) {
  return voiceCatalog(kit).languages[language]?.default ?? null;
}

/**
 * Confere a voz do spec contra o idioma do vídeo: voz de outro idioma é erro, voz de
 * personagem é aviso, e palavras estrangeiras sem pronúncia no léxico viram aviso.
 */
export function checkVoice(spec, kit) {
  const errors = [];
  const warnings = [];
  if (!spec.voice) return { errors, warnings };
  const language = spec.meta.language;
  const entry = voiceCatalog(kit).languages[language];
  if (!entry) {
    errors.push({ code: 'voice-language', path: '/meta/language', message: `o catálogo de vozes não tem ${language}` });
    return { errors, warnings };
  }
  const id = spec.voice.voice ?? entry.default;
  const info = voiceInfo(kit, id);
  const options = entry.voices.filter((v) => v.use !== 'evitar').map((v) => v.id).join(', ');
  if (!info) errors.push({ code: 'voice-unknown', path: '/voice/voice', message: `a voz ${id} não está no catálogo (voice/catalog.json); para ${language} use ${options}` });
  else if (info.language !== language) errors.push({ code: 'voice-language', path: '/voice/voice', message: `a voz ${id} é de ${info.language} e o vídeo é ${language}; use ${options}` });
  else if (info.use === 'evitar') warnings.push({ code: 'voice-avoid', path: '/voice/voice', message: `a voz ${id} é para evitar (${info.why}); prefira ${entry.default}` });
  const lexicon = loadLexicon(kit, entry.lexicon, spec.voice.lexicon ?? []);
  if (entry.lexicon === 'pt-br') {
    for (const [i, s] of spec.scenes.entries()) {
      const words = foreignWords(s.narration ?? '', lexicon);
      if (words.length) warnings.push({ code: 'voice-foreign-word', path: `/scenes/${i}/narration`, message: `a voz em pt-BR pode ler errado: ${words.join(', ')}. Escreva como um brasileiro fala em voice.lexicon (ex.: {"match": "${words[0]}", "say": "..."})` });
    }
  }
  return { errors, warnings };
}

/**
 * Léxico de pronúncia para um idioma do Kokoro (pt-br, en-us): o do kit (voice/lexicon.json)
 * mais as entradas do vídeo (voice.lexicon do spec), que valem por cima das do kit.
 * Devolve [regex, fala], das expressões mais longas para as mais curtas.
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

/** Texto que vai para a voz: o da legenda com as trocas do léxico aplicadas. */
export function spokenText(text, lexicon) {
  return lexicon.reduce((t, [re, say]) => t.replace(re, say), text);
}

/**
 * Palavras com cara de inglês (ou sigla) numa narração em pt-BR que o léxico não cobre.
 * Heurística: letras k, w ou y; grupos como th, sh, ck, oo, ee; ou final em consoante que
 * palavra portuguesa não tem; ou sigla em maiúsculas. Só gera aviso.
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
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') throw new EavError(`não é WAV: ${file}`);
  let off = 12;
  let fmt = null;
  while (off + 8 <= buf.length) {
    const id = buf.toString('ascii', off, off + 4);
    const size = buf.readUInt32LE(off + 4);
    if (id === 'fmt ') fmt = { channels: buf.readUInt16LE(off + 10), rate: buf.readUInt32LE(off + 12), bits: buf.readUInt16LE(off + 22) };
    if (id === 'data') {
      if (!fmt || fmt.bits !== 16 || fmt.channels !== 1) throw new EavError(`WAV precisa ser mono 16 bits: ${file}`);
      const data = buf.subarray(off + 8, off + 8 + size);
      return { rate: fmt.rate, samples: new Int16Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.length)) };
    }
    off += 8 + size + (size % 2);
  }
  throw new EavError(`WAV sem dados: ${file}`);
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

/** Só para testes: um tom curto por palavra, para exercitar o tempo e a mixagem sem o modelo. */
function stubSynth(items) {
  for (const it of items) {
    const words = it.text.split(/\s+/).filter(Boolean).length;
    const n = Math.round((0.15 + words * 0.32) * RATE);
    const s = new Int16Array(n);
    for (let i = 0; i < n; i++) s[i] = Math.round(Math.sin((2 * Math.PI * 220 * i) / RATE) * 6000 * Math.min(1, i / 400, (n - i) / 400));
    writeWav(it.out, s);
  }
}

/**
 * Sintetiza a narração de todas as cenas (sem rede) e devolve um spec ajustado:
 * cada cena dura pelo menos o tempo da fala e ganha voiceCues com os tempos reais.
 * Os WAV ficam em <run>/audio/ e são reaproveitados quando texto e voz não mudam.
 */
export function prepareNarration({ spec, runDir, kit, offline = false, opts = {} }) {
  const status = voiceStatus(opts);
  if (!status.ready) {
    throw new EavError(`a voz não está instalada (${status.detail}).`, { code: 'voice-missing', hint: 'Rode "eav setup --voice" uma vez, com rede.' });
  }
  const voice = spec.voice.voice ?? defaultVoice(kit, spec.meta.language);
  const info = voiceInfo(kit, voice);
  if (!info) throw new EavError(`a voz ${voice} não está no catálogo de vozes (voice/catalog.json).`);
  if (info.language !== spec.meta.language) {
    throw new EavError(`a voz ${voice} é de ${info.language} e o vídeo é ${spec.meta.language}.`, { code: 'voice-language', hint: `Use ${defaultVoice(kit, spec.meta.language)} ou outra voz de ${spec.meta.language} do catálogo.` });
  }
  const lang = info.kokoroLang;
  const g2p = info.g2p;
  if (!status.stub && !status.state.voices.includes(voice)) throw new EavError(`a voz ${voice} não foi baixada (tenho ${status.state.voices.join(', ')}).`, { hint: 'Rode "eav setup --voice" de novo para baixar as vozes do catálogo.' });
  const speed = spec.voice.speed ?? 1;
  const audioDir = path.join(runDir, 'audio');
  fs.mkdirSync(audioDir, { recursive: true });
  const engineId = status.stub ? 'stub' : `${status.state.model.repo}@${status.state.model.revision}`;
  const lexicon = loadLexicon(kit, info.lexicon, spec.voice.lexicon ?? []);
  const plan = [];
  const todo = [];
  for (const scene of spec.scenes) {
    const parts = narrationSentences(scene.narration).map((sentence, i) => {
      const say = spokenText(sentence.text, lexicon);
      const key = sha256Text(JSON.stringify([engineId, g2p, voice, speed, say])).slice(0, 16);
      const out = path.join(audioDir, `${scene.id}-${i + 1}-${key}.wav`);
      if (!exists(out)) todo.push({ id: `${scene.id}-${i + 1}`, text: say, out });
      return { ...sentence, out };
    });
    plan.push({ scene, parts });
  }
  if (todo.length) {
    if (status.stub) stubSynth(todo);
    else {
      const job = path.join(audioDir, 'job.json');
      writeJson(job, { model: path.join(status.dir, status.state.model.path), voices: path.join(status.dir, status.state.voicesFile), lang, voice, speed, g2p, items: todo });
      let cmd = status.python;
      let args = ['-I', path.join(kit, 'voice', 'kokoro_tts.py'), 'synth', job];
      let env = { ...process.env, PYTHONNOUSERSITE: '1', HF_HUB_OFFLINE: '1' };
      if (offline) {
        const wrap = offlineWrapper();
        if (!wrap) throw new EavError('não consegui isolar a rede para a síntese de voz.');
        const w = wrap(cmd, args);
        cmd = w.cmd;
        args = w.args;
        env = { ...env, ...w.env };
      }
      const r = run(cmd, args, { env, cwd: audioDir });
      fs.writeFileSync(path.join(runDir, 'logs', 'voice.log'), `${r.stdout}\n${r.stderr}`);
      if (r.status !== 0) throw new EavError(`a síntese de voz falhou: ${(r.stderr || r.stdout).trim().slice(-800)}`, { hint: 'Veja logs/voice.log.' });
      fs.rmSync(job, { force: true });
    }
  }
  // tempos: cada frase no seu lugar; os blocos de legenda dividem a frase pelo número de letras
  const r3 = (x) => Math.round(x * 1000) / 1000;
  const timeline = [];
  const scenes = plan.map(({ scene, parts }) => {
    if (!parts.length) return { ...scene, voiceCues: [] };
    let t = LEAD;
    const cues = [];
    const speech = parts.map((p, i) => {
      const w = readWav(p.out);
      if (w.rate !== RATE) throw new EavError(`taxa de amostragem inesperada em ${p.out}: ${w.rate}`);
      const seconds = w.samples.length / RATE;
      const letters = p.chunks.reduce((n, c) => n + c.length, 0);
      let c0 = t;
      for (const c of p.chunks) {
        const d = (c.length / letters) * seconds;
        cues.push({ start: r3(c0), end: r3(c0 + d), text: c });
        c0 += d;
      }
      const at = { start: r3(t), end: r3(t + seconds), text: p.text, file: path.relative(runDir, p.out) };
      t += seconds + (i < parts.length - 1 ? GAP : 0);
      return at;
    });
    const need = Math.ceil((t + TAIL) * 10) / 10;
    const duration = Math.max(scene.duration, need);
    timeline.push({ scene: scene.id, start: 0, duration, speech: r3(t - LEAD), sentences: speech, cues });
    return { ...scene, duration, voiceCues: cues };
  });
  // início de cada cena no vídeo (cenas sem narração também contam no relógio)
  let clock = 0;
  for (const s of scenes) {
    const tl = timeline.find((x) => x.scene === s.id);
    if (tl) tl.start = Math.round(clock * 1000) / 1000;
    clock += s.duration;
  }
  const fitted = { ...spec, scenes };
  writeJson(path.join(audioDir, 'timeline.json'), { engine: engineId, voice, language: info.language, lang, g2p, speed, scenes: timeline });
  return { spec: fitted, timeline, voice, language: info.language, use: info.use, g2p, engine: engineId, stub: Boolean(status.stub) };
}

/** Junta as falas numa trilha só, com cada bloco no seu instante. */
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
  // áudio original dos trechos (MediaClipScene): soma por cima, com limite para não estourar
  for (const c of clips) {
    const w = readWav(path.join(runDir, c.file));
    const at = Math.round(c.start * RATE);
    for (let i = 0; i < w.samples.length && at + i < total; i++) mix[at + i] = Math.max(-32768, Math.min(32767, mix[at + i] + w.samples[i]));
  }
  writeWav(out, mix);
  return out;
}

/**
 * Corta o áudio original de cada MediaClipScene com audio "original" e grava em audio/,
 * mono 24 kHz, com volume normalizado e fade curto nas pontas. Devolve onde cada um entra no vídeo.
 */
export function prepareClipAudio({ spec, runDir }) {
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
        const rel = path.join('audio', `trecho-${s.id}.wav`);
        const fadeOut = Math.min(0.2, len / 4);
        const r = run('ffmpeg', ['-v', 'error', '-nostdin', '-y', '-ss', String(from), '-t', String(len), '-i', path.join(runDir, a.path), '-vn', '-ac', '1',
          '-af', `loudnorm=I=-18:TP=-2:LRA=11,afade=t=in:st=0:d=0.05,afade=t=out:st=${Math.max(0, len - fadeOut).toFixed(3)}:d=${fadeOut.toFixed(3)}`,
          '-ar', String(RATE), '-c:a', 'pcm_s16le', path.join(runDir, rel)]);
        if (r.status === 0 && exists(path.join(runDir, rel))) clips.push({ scene: s.id, start: Math.round(t * 1000) / 1000, from, length: Math.round(len * 1000) / 1000, file: rel });
        else if (!/does not contain any stream|Output file .* does not contain/i.test(r.stderr)) throw new EavError(`não consegui cortar o áudio do trecho ${s.id}: ${r.stderr.trim().slice(-400)}`);
      }
    }
    t += s.duration;
  }
  return clips;
}

/** Coloca a trilha de voz no MP4 (vídeo copiado, áudio AAC). */
export function muxAudio({ video, wav, out }) {
  const r = run('ffmpeg', ['-y', '-v', 'error', '-nostdin', '-i', video, '-i', wav, '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-shortest', '-movflags', '+faststart', out]);
  if (r.status !== 0) throw new EavError(`ffmpeg não juntou o áudio: ${r.stderr.trim().slice(-600)}`);
  return out;
}
