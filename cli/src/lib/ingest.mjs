import fs from 'node:fs';
import path from 'node:path';
import { EavError, copyFile, exists, readJson, run, sha256File, slugify, which, writeJson, writeText } from './util.mjs';
import { INGEST_VIDEO_EXT, IMAGE_EXT, AUDIO_EXT, extractFrame, probeMedia } from './media.mjs';
import { extractWav, readTranscript, transcribeStatus, transcribeWav } from './transcribe.mjs';
import { findSecrets } from './secrets.mjs';
import { clock } from '../scenes/media-clip.mjs';

export { clock };

/**
 * Ingestão de mídia (fase 4): o vídeo, a imagem ou o áudio do usuário vira um asset do run com
 * proveniência registrada (origem, sha256, direitos), transcrição com tempos, cortes de cena,
 * quadros-chave e uma folha de contato. Roda na sessão de planejamento; o render continua
 * isolado e só enxerga arquivos dentro do run.
 *
 * Arquivo local é o caminho preferido. URL só passa pelo yt-dlp do próprio usuário (no PATH) e
 * só com --rights-confirmed: o eav não decide se alguém pode reaproveitar um vídeo.
 */

const r2 = (x) => Math.round(x * 100) / 100;
const r1 = (x) => Math.round(x * 10) / 10;
const MAX_SHOTS = 24;
const MAX_SIDE = 1920;

export function isUrl(s) {
  return /^https?:\/\//i.test(String(s));
}

/** URL sem credenciais, sem fragmento e sem query (fica só o parâmetro v, que identifica vídeos em vários sites). */
export function cleanUrl(raw) {
  const u = new URL(raw);
  const v = u.searchParams.get('v');
  u.username = '';
  u.password = '';
  u.hash = '';
  u.search = v && /^[\w-]{1,32}$/.test(v) ? `?v=${v}` : '';
  return u.toString();
}

export function inputKind(file) {
  const ext = path.extname(file).toLowerCase();
  if (INGEST_VIDEO_EXT.has(ext)) return 'video';
  if (IMAGE_EXT.has(ext)) return 'image';
  if (AUDIO_EXT.has(ext)) return 'audio';
  return null;
}

function ff(args, what) {
  const r = run('ffmpeg', ['-v', 'error', '-nostdin', '-y', ...args]);
  if (r.status !== 0) throw new EavError(`ffmpeg falhou ao ${what}: ${(r.stderr || '').trim().slice(-600)}`);
  return r;
}

/** Baixa com o yt-dlp do usuário. Só chega aqui com --rights-confirmed. */
function downloadWithYtDlp(url, dir, log) {
  const bin = process.env.EAV_YTDLP || which('yt-dlp');
  if (!bin) {
    throw new EavError('Para usar URL, o yt-dlp precisa estar instalado e no PATH (o eav não instala nem embute o yt-dlp).', {
      hint: 'Prefira baixar o vídeo você mesmo e passar o arquivo local, ou instale o yt-dlp pelo site oficial (github.com/yt-dlp/yt-dlp).',
    });
  }
  fs.mkdirSync(dir, { recursive: true });
  log(`baixando com ${bin}`);
  const r = run(bin, [
    '--no-playlist', '--no-progress', '--no-simulate', '--restrict-filenames',
    '-f', 'bv*[height<=1080]+ba/b[height<=1080]/b',
    '--merge-output-format', 'mp4',
    '-o', path.join(dir, 'original.%(ext)s'),
    '--print', 'after_move:filepath',
    '--', url,
  ]);
  writeText(path.join(dir, 'yt-dlp.log'), `${r.stdout}\n${r.stderr}`);
  if (r.status !== 0) throw new EavError(`o yt-dlp falhou (código ${r.status}): ${(r.stderr || r.stdout).trim().slice(-500)}`, { hint: 'Veja yt-dlp.log na pasta da ingestão.' });
  const printed = r.stdout.trim().split('\n').filter(Boolean).pop();
  const file = printed && exists(printed) ? printed : fs.readdirSync(dir).filter((f) => f.startsWith('original.')).map((f) => path.join(dir, f))[0];
  if (!file || !exists(file)) throw new EavError('o yt-dlp terminou, mas não achei o arquivo baixado.');
  return file;
}

/** Normaliza o vídeo: MP4 H.264 + AAC, 30 fps constantes, lado maior até 1920 (rotação já aplicada). */
function normalizeVideo(input, out, hasAudio) {
  const scale = `scale='if(gte(iw,ih),min(${MAX_SIDE},iw),-2)':'if(gte(iw,ih),-2,min(${MAX_SIDE},ih))':flags=lanczos,fps=30,format=yuv420p`;
  const args = ['-i', input, '-map', '0:v:0'];
  if (hasAudio) args.push('-map', '0:a:0');
  args.push('-vf', scale, '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-g', '30', '-keyint_min', '30');
  if (hasAudio) args.push('-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-ac', '2');
  args.push('-movflags', '+faststart', out);
  ff(args, 'normalizar o vídeo');
}

function normalizeAudio(input, out) {
  ff(['-i', input, '-map', '0:a:0', '-vn', '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-ac', '2', '-movflags', '+faststart', out], 'normalizar o áudio');
}

/** Cortes de cena com o filtro select do FFmpeg: devolve os instantes em que a imagem muda de plano. */
export function detectCuts(video, { threshold = 0.3 } = {}) {
  const r = run('ffmpeg', ['-v', 'info', '-nostdin', '-i', video, '-an', '-vf', `select='gt(scene,${threshold})',showinfo`, '-f', 'null', '-']);
  if (r.status !== 0) return [];
  const cuts = [];
  for (const m of r.stderr.matchAll(/pts_time:\s*([0-9.]+)/g)) cuts.push(Number(m[1]));
  return cuts.filter((t) => Number.isFinite(t)).sort((a, b) => a - b);
}

/** Planos a partir dos cortes. Plano com menos de minLen segundos é juntado ao anterior. */
export function shotsFromCuts(cuts, duration, { minLen = 0.5 } = {}) {
  const marks = [0];
  for (const c of cuts) if (c - marks[marks.length - 1] >= minLen && duration - c >= minLen) marks.push(c);
  return marks.map((start, i) => ({ start: r2(start), end: r2(i + 1 < marks.length ? marks[i + 1] : duration) }));
}

/**
 * Trechos citáveis: junta segmentos da transcrição em blocos de minLen a maxLen segundos, sempre
 * cortando entre frases. Sem transcrição, usa os planos.
 */
export function passages(segments, shots, duration, { minLen = 4, maxLen = 15 } = {}) {
  const out = [];
  const timed = (segments ?? []).filter((s) => s.end > s.start && !s.untimed);
  if (timed.length) {
    let cur = null;
    for (const s of timed) {
      if (cur && s.end - cur.start > maxLen) {
        out.push(cur);
        cur = null;
      }
      if (!cur) cur = { start: s.start, end: s.end, text: s.text, segments: [s] };
      else {
        cur.end = s.end;
        cur.text = `${cur.text} ${s.text}`.trim();
        cur.segments.push(s);
      }
      if (cur.end - cur.start >= minLen && /[.!?…]$/.test(s.text.trim())) {
        out.push(cur);
        cur = null;
      }
    }
    if (cur) {
      const prev = out[out.length - 1];
      if (prev && cur.end - cur.start < minLen && cur.end - prev.start <= maxLen + 4) {
        prev.end = cur.end;
        prev.text = `${prev.text} ${cur.text}`;
        prev.segments.push(...cur.segments);
      } else out.push(cur);
    }
  } else if (shots?.length) {
    let cur = null;
    for (const sh of shots) {
      if (!cur) cur = { start: sh.start, end: sh.end, text: '' };
      else cur.end = sh.end;
      if (cur.end - cur.start >= minLen) {
        out.push(cur);
        cur = null;
      }
    }
    if (cur) out.push(cur);
  } else if (duration) out.push({ start: 0, end: Math.min(duration, maxLen), text: '' });
  return out.map((p, i) => ({
    id: `t${i + 1}`,
    start: r2(p.start),
    end: r2(Math.min(duration ?? p.end, p.end)),
    text: p.text,
    segments: (p.segments ?? []).map((s) => ({ start: r2(s.start - p.start), end: r2(s.end - p.start), text: s.text })),
  }));
}

function srt(segments) {
  const t = (x) => {
    const ms = Math.round(x * 1000);
    const p = (n, w = 2) => String(n).padStart(w, '0');
    return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`;
  };
  return segments.map((s, i) => `${i + 1}\n${t(s.start)} --> ${t(s.end)}\n${s.text}\n`).join('\n');
}

/** Quadros-chave (meio de cada plano, mais quadros espaçados quando há poucos planos) e a folha de contato. */
function keyframes(video, shots, dir, runDir) {
  const frames = [];
  const fdir = path.join(dir, 'quadros');
  fs.rmSync(fdir, { recursive: true, force: true });
  const rel = (f) => path.relative(runDir, f).split(path.sep).join('/');
  const step = Math.max(1, Math.ceil(shots.length / MAX_SHOTS));
  const times = shots.filter((_, i) => i % step === 0).map((sh) => r2(sh.start + (sh.end - sh.start) / 2));
  // vídeo com poucos cortes (um plano só, por exemplo) ainda precisa de uma folha que mostre o vídeo inteiro
  const duration = shots.length ? shots[shots.length - 1].end : 0;
  const want = Math.min(8, Math.max(1, Math.floor(duration / 2)));
  for (let i = 1; times.length < want && i <= want; i++) {
    const t = r2((duration * i) / (want + 1));
    if (times.every((x) => Math.abs(x - t) >= 1)) times.push(t);
  }
  times.sort((a, b) => a - b).forEach((at, k) => {
    const sh = shots.find((x) => at >= x.start && at < x.end) ?? shots[shots.length - 1];
    const out = path.join(fdir, `quadro-${String(k + 1).padStart(2, '0')}.jpg`);
    if (extractFrame(video, at, out)) frames.push({ at, start: sh.start, end: sh.end, path: rel(out) });
  });
  let sheet = null;
  if (frames.length) {
    const cols = Math.min(4, frames.length);
    const rows = Math.ceil(frames.length / cols);
    const out = path.join(dir, 'folha-de-contato.jpg');
    const r = run('ffmpeg', ['-v', 'error', '-nostdin', '-y', '-framerate', '1', '-i', path.join(fdir, 'quadro-%02d.jpg'),
      '-vf', `scale=360:360:force_original_aspect_ratio=decrease,pad=360:360:(ow-iw)/2:(oh-ih)/2:color=0x0b1020,tile=${cols}x${rows}:padding=8:margin=8:color=0x0b1020`,
      '-frames:v', '1', '-q:v', '3', out]);
    if (r.status === 0 && exists(out)) sheet = rel(out);
  }
  return { frames, sheet };
}

function waveform(audio, out) {
  const r = run('ffmpeg', ['-v', 'error', '-nostdin', '-y', '-i', audio, '-filter_complex', 'aformat=channel_layouts=mono,showwavespic=s=1600x420:colors=0x7dd3fc', '-frames:v', '1', out]);
  return r.status === 0 && exists(out);
}

/**
 * Ingere um arquivo local ou uma URL no run.
 * Devolve o resumo (também gravado em ingest/<nome>/media.json) com assets, evidências e cenas sugeridas.
 */
export function ingestMedia({ input, runDir, kit, name, language = 'pt-BR', transcript = null, transcribe = true, rightsConfirmed = false, threshold = 0.3, opts = {}, log = () => {} }) {
  const started = Date.now();
  let origin = 'file';
  let url = null;
  let original;
  const fromUrl = isUrl(input);
  const base = slugify(name ?? (fromUrl ? new URL(input).pathname.split('/').filter(Boolean).pop() ?? 'video' : path.basename(input, path.extname(input))), 32);
  const ingestDir = path.join(runDir, 'ingest', base);
  fs.mkdirSync(ingestDir, { recursive: true });
  if (fromUrl) {
    if (!rightsConfirmed) {
      throw new EavError('URL só entra com --rights-confirmed: confirme que você tem direito de reaproveitar esse vídeo (é seu, tem licença ou autorização).', {
        hint: 'O caminho preferido é baixar o vídeo você mesmo e passar o arquivo local.',
      });
    }
    origin = 'url';
    url = cleanUrl(input);
    original = downloadWithYtDlp(input, path.join(ingestDir, 'download'), log);
  } else {
    original = path.resolve(input);
    if (!exists(original) || !fs.statSync(original).isFile()) throw new EavError(`Arquivo não encontrado: ${input}`);
  }
  const kind = inputKind(original);
  if (!kind) throw new EavError(`Formato não suportado: ${path.extname(original) || '(sem extensão)'}. Use vídeo (.mp4 .mov .webm .mkv), imagem (.png .jpg .webp) ou áudio (.mp3 .wav .m4a .ogg).`);
  const sha256 = sha256File(original);
  const assetsDir = path.join(runDir, 'assets', 'ingest');
  fs.mkdirSync(assetsDir, { recursive: true });
  const srcProbe = probeMedia(original);
  let assetFile;
  if (kind === 'video') {
    if (!srcProbe.width) throw new EavError(`não achei imagem de vídeo em ${path.basename(original)}.`);
    assetFile = path.join(assetsDir, `${base}.mp4`);
    log('normalizando o vídeo (MP4 H.264, 30 fps)');
    normalizeVideo(original, assetFile, srcProbe.hasAudio);
  } else if (kind === 'audio') {
    if (!srcProbe.hasAudio) throw new EavError(`não achei faixa de áudio em ${path.basename(original)}.`);
    assetFile = path.join(assetsDir, `${base}.m4a`);
    log('normalizando o áudio (AAC)');
    normalizeAudio(original, assetFile);
  } else {
    const ext = path.extname(original).toLowerCase() === '.jpeg' ? '.jpg' : path.extname(original).toLowerCase();
    assetFile = path.join(assetsDir, `${base}${ext}`);
    copyFile(original, assetFile);
  }
  if (fromUrl) fs.rmSync(path.join(ingestDir, 'download'), { recursive: true, force: true });
  const info = probeMedia(assetFile);
  const assetId = `media-${base}`;
  const rel = (f) => path.relative(runDir, f).split(path.sep).join("/");
  const ingestedAt = new Date().toISOString();

  // Transcrição: arquivo dado pelo usuário, ou local com sherpa-onnx, ou nenhuma.
  let tr = null;
  const warnings = [];
  if (info.hasAudio) {
    if (transcript) {
      const t = readTranscript(transcript, { duration: info.duration });
      tr = { engine: 'arquivo', model: path.basename(transcript), language, segments: t.segments };
    } else if (transcribe) {
      const status = transcribeStatus(opts);
      if (!status.ready) {
        warnings.push(`sem transcrição: ${status.detail}. Rode "eav setup --transcribe" uma vez (com rede) ou passe --transcript <arquivo.srt>.`);
      } else {
        const wav = path.join(ingestDir, 'audio-16k.wav');
        if (extractWav(assetFile, wav)) {
          log('transcrevendo (local)');
          tr = transcribeWav(wav, { language, opts, log });
          fs.rmSync(wav, { force: true });
        }
      }
    }
  }
  if (tr) {
    writeJson(path.join(ingestDir, 'transcript.json'), tr);
    writeText(path.join(ingestDir, 'transcript.srt'), srt(tr.segments));
    const leaks = findSecrets(tr.segments.map((s) => s.text).join('\n'));
    if (leaks.length) warnings.push(`a transcrição tem algo que parece segredo (${[...new Set(leaks.map((l) => l.pattern))].join(', ')}); confira antes de usar.`);
  }

  // Cortes, quadros-chave e folha de contato (vídeo); forma de onda (áudio).
  let shots = [];
  let frames = [];
  let sheet = null;
  let wave = null;
  if (info.kind === 'video') {
    log('procurando cortes de cena');
    shots = shotsFromCuts(detectCuts(assetFile, { threshold }), info.duration);
    ({ frames, sheet } = keyframes(assetFile, shots, ingestDir, runDir));
  } else if (info.kind === 'audio') {
    const out = path.join(assetsDir, `${base}-onda.png`);
    if (waveform(assetFile, out)) wave = { id: `${assetId}-onda`, path: rel(out) };
  }
  const parts = info.duration ? passages(tr?.segments, shots, info.duration) : [];

  const source = {
    origin,
    name: path.basename(fromUrl ? (url ? new URL(url).pathname : original) : original),
    ...(url ? { url } : {}),
    sha256,
    rights: rightsConfirmed ? 'confirmed' : 'user-provided',
    ingestedAt,
    tool: origin === 'url' ? 'yt-dlp' : 'eav ingest',
  };
  const summary = {
    schemaVersion: 1,
    name: base,
    kind: info.kind,
    input: fromUrl ? url : path.basename(original),
    asset: { id: assetId, path: rel(assetFile), width: info.width, height: info.height, duration: info.duration ? r2(info.duration) : null, hasAudio: info.hasAudio },
    source,
    transcript: tr ? { engine: tr.engine, model: tr.model, language: tr.language, segments: tr.segments.length, file: rel(path.join(ingestDir, 'transcript.json')), srt: rel(path.join(ingestDir, 'transcript.srt')) } : null,
    shots,
    keyframes: frames,
    contactSheet: sheet,
    waveform: wave,
    passages: parts,
    warnings,
    seconds: r1((Date.now() - started) / 1000),
  };
  summary.suggested = suggest(summary, { language });
  const file = path.join(ingestDir, 'media.json');
  writeJson(file, summary);
  return { ...summary, dir: rel(ingestDir), file: rel(file) };
}

/**
 * Assets, evidências e cenas sugeridas. O agente revisa: escolhe os trechos, escreve a
 * explicação de cada um em cenas próprias e ajusta tempos.
 */
export function suggest(m, { language = 'pt-BR' } = {}) {
  const pt = language === 'pt-BR';
  const a = m.asset;
  const provenance = m.source.origin === 'url' ? 'downloaded' : 'user';
  const asset = {
    id: a.id,
    path: a.path,
    provenance,
    simulated: false,
    ...(a.width ? { width: a.width, height: a.height } : {}),
    ...(a.duration ? { duration: a.duration } : {}),
    ...(m.kind !== 'image' ? { hasAudio: a.hasAudio } : {}),
    source: m.source,
    note: `${m.source.origin === 'url' ? 'baixado' : 'enviado pelo usuário'}: ${m.source.name}`,
  };
  const assets = [asset];
  if (m.waveform) assets.push({ id: m.waveform.id, path: m.waveform.path, provenance: 'generated', simulated: false, note: `forma de onda de ${a.id} (eav ingest)` });
  const evidence = [];
  const scenes = [];
  const label = m.source.name.replace(/\.[^.]+$/, '');
  if (m.kind === 'image') {
    evidence.push({ id: `ev-${a.id}`, type: 'observed', claim: pt ? `Imagem ${m.source.name} enviada pelo usuário` : `Image ${m.source.name} provided by the user`, ref: { material: a.id, label } });
    scenes.push({ id: `clip-${m.name}`, type: 'MediaClipScene', duration: 5, evidenceIds: [`ev-${a.id}`], props: { media: a.id, frame: 'auto' } });
    return { assets, evidence, scenes };
  }
  for (const p of m.passages.slice(0, 6)) {
    const ev = `ev-${a.id}-${p.id}`;
    const claim = p.text
      ? (pt ? `No trecho ${clock(p.start)} a ${clock(p.end)}: "${p.text.slice(0, 200)}"` : `At ${clock(p.start)} to ${clock(p.end)}: "${p.text.slice(0, 200)}"`)
      : (pt ? `Trecho ${clock(p.start)} a ${clock(p.end)} de ${m.source.name}` : `Clip ${clock(p.start)} to ${clock(p.end)} of ${m.source.name}`);
    evidence.push({ id: ev, type: 'observed', claim, ref: { material: a.id, time: `${p.start}-${p.end}`, label } });
    const len = r2(p.end - p.start);
    scenes.push({
      id: `clip-${m.name}-${p.id}`,
      type: 'MediaClipScene',
      duration: r2(Math.max(2, Math.min(30, len + 0.4))),
      evidenceIds: [ev],
      narration: null,
      props: {
        media: a.id,
        ...(m.waveform ? { visual: m.waveform.id } : {}),
        mediaStart: p.start,
        mediaEnd: p.end,
        audio: a.hasAudio ? 'original' : 'muted',
        frame: 'auto',
        ...(p.segments.length ? { transcript: p.segments.slice(0, 40) } : {}),
      },
    });
  }
  return { assets, evidence, scenes };
}

export function addMaterial(runDir, m) {
  const file = path.join(runDir, 'materials.json');
  const list = readJson(file) ?? [];
  const id = `ingest-${m.name}`;
  const next = list.filter((x) => x.id !== id);
  next.push({ id, kind: 'media', path: m.file, note: `${m.kind} ${m.source.name}${m.asset.duration ? ` (${m.asset.duration}s)` : ''}${m.transcript ? `, transcrição com ${m.transcript.segments} trecho(s)` : ''}` });
  writeJson(file, next);
}

/** Junta assets e evidências sugeridos no spec do run (troca os de mesmo id). Cenas ficam para o agente. */
export function mergeIntoSpec(specFile, suggested) {
  const spec = readJson(specFile);
  if (!spec) throw new EavError(`Não achei o spec em ${specFile}.`);
  const merge = (list = [], add) => {
    const ids = new Set(add.map((x) => x.id));
    return [...list.filter((x) => !ids.has(x.id)), ...add];
  };
  spec.assets = merge(spec.assets, suggested.assets);
  spec.evidence = merge(spec.evidence, suggested.evidence);
  writeJson(specFile, spec);
  return { assets: suggested.assets.length, evidence: suggested.evidence.length };
}
