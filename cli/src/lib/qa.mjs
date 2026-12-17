import fs from 'node:fs';
import path from 'node:path';
import { exists, readJson, run, writeJson } from './util.mjs';
import { PRESETS, totalDuration } from './spec.mjs';
import { findSecrets } from './secrets.mjs';
import { defaultVoice, voiceInfo } from './voice.mjs';

export function probe(file) {
  const r = run('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file]);
  if (r.missing) return { error: 'ffprobe não encontrado' };
  if (r.status !== 0) return { error: r.stderr.trim() || 'ffprobe falhou' };
  return JSON.parse(r.stdout);
}

/** Volume médio (dB) da trilha de áudio, ou null. */
export function meanVolume(file) {
  const r = run('ffmpeg', ['-v', 'info', '-nostdin', '-i', file, '-map', '0:a:0', '-af', 'volumedetect', '-f', 'null', '-']);
  const m = r.stderr.match(/mean_volume:\s*(-?[\d.]+) dB/);
  return m ? Number(m[1]) : null;
}

export function decodeCheck(file) {
  const r = run('ffmpeg', ['-v', 'error', '-nostdin', '-i', file, '-f', 'null', '-']);
  return { ok: r.status === 0 && !r.stderr.trim(), errors: r.stderr.trim().split('\n').filter(Boolean).slice(0, 10) };
}

function frameStats(png) {
  const r = run('ffmpeg', ['-v', 'info', '-nostdin', '-i', png, '-vf', 'signalstats,metadata=print', '-f', 'null', '-']);
  const get = (k) => Number((r.stderr.match(new RegExp(`lavfi\\.signalstats\\.${k}=([\\d.]+)`)) ?? [])[1]);
  return { ymin: get('YMIN'), ymax: get('YMAX'), yavg: get('YAVG') };
}

/** Extrai um quadro do meio de cada cena e monta a folha de contato. */
export function framesAndSheet(video, spec, runDir) {
  const dir = path.join(runDir, 'qa', 'frames');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const frames = [];
  let t = 0;
  spec.scenes.forEach((s, i) => {
    // Perto do fim da cena, quando tudo já entrou
    const at = t + Math.max(0.5, s.duration * 0.8);
    const file = path.join(dir, `scene-${String(i + 1).padStart(2, '0')}.png`);
    const r = run('ffmpeg', ['-v', 'error', '-nostdin', '-y', '-ss', at.toFixed(2), '-i', video, '-frames:v', '1', '-vf', 'scale=480:-2', file]);
    const st = r.status === 0 && exists(file) ? frameStats(file) : null;
    frames.push({ scene: s.id, at: Math.round(at * 100) / 100, file: path.relative(runDir, file), ...(st ?? {}), blank: !st || st.ymax - st.ymin < 12 });
    t += s.duration;
  });
  const n = frames.length;
  const cols = Math.min(4, n);
  const rows = Math.ceil(n / cols);
  const sheet = path.join(runDir, 'qa', 'contact-sheet.png');
  const r = run('ffmpeg', ['-v', 'error', '-nostdin', '-y', '-start_number', '1', '-i', path.join(dir, 'scene-%02d.png'), '-vf', `tile=${cols}x${rows}:padding=8:margin=8:color=0x05070f`, '-frames:v', '1', sheet]);
  return { frames, sheet: r.status === 0 && exists(sheet) ? path.relative(runDir, sheet) : null, sheetError: r.status === 0 ? null : r.stderr.trim() };
}

/** Procura segredo em tudo que vira tela, legenda ou log. */
export function scanSecrets(runDir) {
  const files = ['video.spec.json', 'composition/index.html', 'captions.srt', 'logs/render.log', 'analysis.json', 'plan.md'];
  // capturas de tela: o resumo e o log do app de cada roteiro
  const capDir = path.join(runDir, 'capture');
  if (exists(capDir)) {
    for (const name of fs.readdirSync(capDir)) for (const f of ['capture.json', 'app.log']) files.push(`capture/${name}/${f}`);
  }
  // mídia ingerida: o resumo e a transcrição (o que a pessoa fala no vídeo vira legenda)
  const ingDir = path.join(runDir, 'ingest');
  if (exists(ingDir)) {
    for (const name of fs.readdirSync(ingDir)) for (const f of ['media.json', 'transcript.json']) files.push(`ingest/${name}/${f}`);
  }
  const hits = [];
  for (const f of files) {
    const p = path.join(runDir, f);
    if (!exists(p)) continue;
    for (const h of findSecrets(fs.readFileSync(p, 'utf8'))) hits.push({ file: f, ...h });
  }
  return hits;
}

/**
 * A voz que falou o vídeo é do idioma do vídeo? Lê a voz do render (ou de audio/timeline.json
 * num "eav qa" depois) e compara com meta.language pelo catálogo do kit.
 */
function voiceLanguageCheck({ spec, runDir, voice, kit, add }) {
  const timeline = voice ? null : readJson(path.join(runDir, 'audio', 'timeline.json'));
  const id = voice?.voice ?? timeline?.voice ?? spec.voice.voice ?? defaultVoice(kit, spec.meta.language);
  const info = voiceInfo(kit, id);
  if (!info) return add('voice-language', false, `a voz ${id} não está no catálogo de vozes; não dá para saber se fala ${spec.meta.language}`);
  add('voice-language', info.language === spec.meta.language, info.language === spec.meta.language ? `voz ${id} (${info.gender}) é de ${info.language}, como o vídeo` : `a voz ${id} é de ${info.language} e o vídeo é ${spec.meta.language}: a fala sai com sotaque errado`);
  if (info.use === 'evitar') add('voice-choice', false, `a voz ${id} é para evitar: ${info.why}`, 'warning');
  const g2p = voice?.g2p ?? timeline?.g2p;
  if (g2p && g2p !== info.g2p) add('voice-g2p', false, `fonemas feitos com "${g2p}"; o catálogo pede "${info.g2p}"`, 'warning');
}

/**
 * QA completo do vídeo: arquivo, decodificação, quadros e segredos.
 * O lint de direção entra junto (resultado já calculado pelo chamador).
 */
export function qaVideo({ spec, runDir, video, direction, voice = null, clips = [], kit = null }) {
  const checks = [];
  const add = (id, ok, detail, level = 'error') => checks.push({ id, ok, level, detail });
  const expected = PRESETS[spec.format.preset];
  const want = totalDuration(spec);
  let info = null;
  if (!exists(video)) add('file-exists', false, `não existe: ${video}`);
  else {
    add('file-exists', true, `${(fs.statSync(video).size / 1e6).toFixed(2)} MB`);
    info = probe(video);
    if (info.error) add('ffprobe', false, info.error);
    else {
      const v = info.streams.find((s) => s.codec_type === 'video');
      const a = info.streams.find((s) => s.codec_type === 'audio');
      const dur = Number(info.format.duration);
      add('codec', v?.codec_name === 'h264', `vídeo ${v?.codec_name ?? 'ausente'} (esperado h264)`);
      add('pixel-format', v?.pix_fmt === 'yuv420p', `${v?.pix_fmt} (esperado yuv420p)`);
      add('dimensions', v?.width === expected.width && v?.height === expected.height, `${v?.width}x${v?.height} (esperado ${expected.width}x${expected.height})`);
      add('duration', Math.abs(dur - want) <= 0.5, `${dur.toFixed(2)}s (spec ${want}s)`);
      if ((spec.voice && voice) || clips.length) {
        add('audio', a?.codec_name === 'aac', a ? `áudio ${a.codec_name}, ${Number(a.duration ?? dur).toFixed(2)}s${clips.length ? `, ${clips.length} trecho(s) com som original` : ''}` : voice ? 'o spec pede voz e o vídeo saiu sem áudio' : 'o spec tem trecho com som original e o vídeo saiu sem áudio');
        if (a) {
          const vol = meanVolume(video);
          add('audio-level', vol !== null && vol > -45, vol === null ? 'não consegui medir o volume' : `volume médio ${vol.toFixed(1)} dB`);
          add('audio-sync', Math.abs(Number(a.duration ?? dur) - dur) <= 0.3, `áudio ${Number(a.duration ?? dur).toFixed(2)}s, vídeo ${dur.toFixed(2)}s`);
        }
        if (voice?.stub) add('voice-engine', false, 'narração feita com a voz de teste (EAV_VOICE_STUB), não use este vídeo', 'warning');
      } else if (a) add('audio', a.codec_name === 'aac', `áudio ${a.codec_name}`);
      else add('audio', true, spec.voice ? 'sem áudio: render pedido sem voz (--no-voice)' : 'sem áudio (spec sem voz)', 'info');
      if (spec.voice && a && kit) voiceLanguageCheck({ spec, runDir, voice, kit, add });
      const dec = decodeCheck(video);
      add('decode', dec.ok, dec.ok ? 'decodifica do início ao fim sem erro' : dec.errors.join(' | '));
    }
  }
  let frames = null;
  if (info && !info.error) {
    frames = framesAndSheet(video, spec, runDir);
    const blank = frames.frames.filter((f) => f.blank);
    add('frames-not-blank', blank.length === 0, blank.length ? `quadro vazio nas cenas: ${blank.map((f) => f.scene).join(', ')}` : `${frames.frames.length} quadros conferidos`);
    add('contact-sheet', Boolean(frames.sheet), frames.sheet ?? frames.sheetError, 'warning');
  }
  const secrets = scanSecrets(runDir);
  add('secrets', secrets.length === 0, secrets.length ? `possível segredo em: ${[...new Set(secrets.map((s) => `${s.file} (${s.pattern})`))].join(', ')}` : 'nenhum padrão de segredo');
  if (direction) add('direction', direction.ok, direction.ok ? `${direction.warnings.length} avisos de direção` : `${direction.errors.length} erros de direção`);
  const ok = checks.every((c) => c.ok || c.level !== 'error');
  const report = {
    status: ok ? 'passed' : 'failed',
    video: exists(video) ? path.relative(runDir, video) : null,
    checks,
    direction: direction ?? null,
    frames: frames?.frames ?? [],
    contactSheet: frames?.sheet ?? null,
    secrets,
    probe: info && !info.error ? { duration: Number(info.format.duration), size: Number(info.format.size), streams: info.streams.map((s) => ({ type: s.codec_type, codec: s.codec_name, width: s.width, height: s.height, pix_fmt: s.pix_fmt, fps: s.avg_frame_rate })) } : null,
    at: new Date().toISOString(),
  };
  writeJson(path.join(runDir, 'qa', 'qa-report.json'), report);
  return report;
}
