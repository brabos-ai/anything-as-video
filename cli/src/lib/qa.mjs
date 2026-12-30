import fs from 'node:fs';
import path from 'node:path';
import { exists, readJson, run, writeJson } from './util.mjs';
import { totalDuration } from './spec.mjs';
import { resolveFormat } from './format.mjs';
import { findSecrets } from './secrets.mjs';
import { defaultVoice, voiceInfo } from './voice.mjs';
import { SKETCH_SCENES, sketchFrameTimes } from './sketch.mjs';
import { describeTextFit } from './text-fit.mjs';
import { describeContrast } from './bg-contrast.mjs';
import { syncChecks } from './sync-qa.mjs';

export function probe(file) {
  const r = run('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file]);
  if (r.missing) return { error: 'ffprobe not found' };
  if (r.status !== 0) return { error: r.stderr.trim() || 'ffprobe failed' };
  return JSON.parse(r.stdout);
}

/** Mean volume (dB) of the audio track, or null. */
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

/**
 * Extracts one frame from each scene (one per step for whiteboard scenes) and builds the contact sheet.
 * `workDir` is where this format's qa/ folder goes (the run folder, or formats/<name>/ for another size).
 */
export function framesAndSheet(video, spec, runDir, kit = null, { workDir = runDir, format = null } = {}) {
  const dir = path.join(workDir, 'qa', 'frames');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const frames = [];
  // Thumbnails 480 px on the long side keep a 9:16 sheet as readable as a 16:9 one.
  const tall = format ? format.height > format.width : false;
  const thumb = tall ? 'scale=-2:480' : 'scale=480:-2';
  let t = 0;
  spec.scenes.forEach((s) => {
    // Near the end of the scene, once everything is on screen; a whiteboard scene once the camera settles on each step
    const marks = (SKETCH_SCENES.has(s.type) && sketchFrameTimes(s, spec, { kit, runDir, format })) || [Math.max(0.5, s.duration * 0.8)];
    for (const m of marks) {
      const at = t + m;
      const file = path.join(dir, `frame-${String(frames.length + 1).padStart(2, '0')}.png`);
      const r = run('ffmpeg', ['-v', 'error', '-nostdin', '-y', '-ss', at.toFixed(2), '-i', video, '-frames:v', '1', '-vf', thumb, file]);
      const st = r.status === 0 && exists(file) ? frameStats(file) : null;
      frames.push({ scene: s.id, at: Math.round(at * 100) / 100, file: path.relative(workDir, file), ...(st ?? {}), blank: !st || st.ymax - st.ymin < 12 });
    }
    t += s.duration;
  });
  const n = frames.length;
  const cols = Math.min(tall ? 6 : 4, n);
  const rows = Math.ceil(n / cols);
  const sheet = path.join(workDir, 'qa', 'contact-sheet.png');
  const r = run('ffmpeg', ['-v', 'error', '-nostdin', '-y', '-start_number', '1', '-i', path.join(dir, 'frame-%02d.png'), '-vf', `tile=${cols}x${rows}:padding=8:margin=8:color=0x05070f`, '-frames:v', '1', sheet]);
  return { frames, sheet: r.status === 0 && exists(sheet) ? path.relative(workDir, sheet) : null, sheetError: r.status === 0 ? null : r.stderr.trim() };
}

/** Looks for secrets in everything that ends up on screen, in captions or in logs. */
export function scanSecrets(runDir, workDir = runDir) {
  const files = ['video.spec.json', 'composition/index.html', 'captions.srt', 'logs/render.log', 'analysis.json', 'plan.md'];
  // another size of the same video has its own composition, captions and render log
  const sub = path.relative(runDir, workDir);
  if (sub) for (const f of ['composition/index.html', 'captions.srt', 'logs/render.log']) files.push(path.join(sub, f));
  // screen captures: the summary and the app log of each script
  const capDir = path.join(runDir, 'capture');
  if (exists(capDir)) {
    for (const name of fs.readdirSync(capDir)) for (const f of ['capture.json', 'app.log']) files.push(`capture/${name}/${f}`);
  }
  // ingested media: the summary and the transcript (what the person says in the video becomes captions)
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
 * Is the voice that spoke the video in the video's language? Reads the voice from the render (or from
 * audio/timeline.json in a later "aav qa") and compares it with meta.language using the kit catalog.
 */
function voiceLanguageCheck({ spec, runDir, voice, kit, add }) {
  const timeline = voice ? null : readJson(path.join(runDir, 'audio', 'timeline.json'));
  const id = voice?.voice ?? timeline?.voice ?? spec.voice.voice ?? defaultVoice(kit, spec.meta.language);
  const info = voiceInfo(kit, id);
  if (!info) return add('voice-language', false, `voice ${id} is not in the voice catalog; cannot tell whether it speaks ${spec.meta.language}`);
  add('voice-language', info.language === spec.meta.language, info.language === spec.meta.language ? `voice ${id} (${info.gender}) is ${info.language}, like the video` : `voice ${id} is ${info.language} and the video is ${spec.meta.language}: the speech comes out with the wrong accent`);
  if (info.use === 'avoid') add('voice-choice', false, `voice ${id} should be avoided: ${info.why}`, 'warning');
  const g2p = voice?.g2p ?? timeline?.g2p;
  if (g2p && g2p !== info.g2p) add('voice-g2p', false, `phonemes made with "${g2p}"; the catalog asks for "${info.g2p}"`, 'warning');
}

/**
 * Full video QA: file, decoding, frames and secrets.
 * The direction lint is included too (result already computed by the caller).
 */
export function qaVideo({ spec, runDir, video, direction, voice = null, clips = [], kit = null, textFit = null, contrast = null, format = null, outDir = null }) {
  const checks = [];
  const add = (id, ok, detail, level = 'error') => checks.push({ id, ok, level, detail });
  const expected = format ?? resolveFormat(spec.format, kit);
  const workDir = outDir ?? runDir;
  const want = totalDuration(spec);
  let info = null;
  if (!exists(video)) add('file-exists', false, `does not exist: ${video}`);
  else {
    add('file-exists', true, `${(fs.statSync(video).size / 1e6).toFixed(2)} MB`);
    info = probe(video);
    if (info.error) add('ffprobe', false, info.error);
    else {
      const v = info.streams.find((s) => s.codec_type === 'video');
      const a = info.streams.find((s) => s.codec_type === 'audio');
      const dur = Number(info.format.duration);
      add('codec', v?.codec_name === 'h264', `video ${v?.codec_name ?? 'missing'} (expected h264)`);
      add('pixel-format', v?.pix_fmt === 'yuv420p', `${v?.pix_fmt} (expected yuv420p)`);
      add('dimensions', v?.width === expected.width && v?.height === expected.height, `${v?.width}x${v?.height} (expected ${expected.width}x${expected.height})`);
      add('duration', Math.abs(dur - want) <= 0.5, `${dur.toFixed(2)}s (spec ${want}s)`);
      if (expected.maxSeconds) add('placement-length', dur <= expected.maxSeconds + 0.5, dur <= expected.maxSeconds + 0.5 ? `${dur.toFixed(1)}s fits ${expected.label} (up to ${expected.maxSeconds}s)` : `${dur.toFixed(1)}s is longer than ${expected.label} takes (${expected.maxSeconds}s): the platform cuts it or posts it somewhere else`, 'warning');
      if ((spec.voice && voice) || clips.length) {
        add('audio', a?.codec_name === 'aac', a ? `audio ${a.codec_name}, ${Number(a.duration ?? dur).toFixed(2)}s${clips.length ? `, ${clips.length} clip(s) with original sound` : ''}` : voice ? 'the spec asks for a voice and the video came out without audio' : 'the spec has a clip with original sound and the video came out without audio');
        if (a) {
          const vol = meanVolume(video);
          add('audio-level', vol !== null && vol > -45, vol === null ? 'could not measure the volume' : `mean volume ${vol.toFixed(1)} dB`);
          add('audio-sync', Math.abs(Number(a.duration ?? dur) - dur) <= 0.3, `audio ${Number(a.duration ?? dur).toFixed(2)}s, video ${dur.toFixed(2)}s`);
        }
        if (voice?.stub) add('voice-engine', false, 'narration made with the test voice (AAV_VOICE_STUB), do not use this video', 'warning');
      } else if (a) add('audio', a.codec_name === 'aac', `audio ${a.codec_name}`);
      else add('audio', true, spec.voice ? 'no audio: render requested without voice (--no-voice)' : 'no audio (spec has no voice)', 'info');
      if (spec.voice && a && kit) voiceLanguageCheck({ spec, runDir, voice, kit, add });
      const dec = decodeCheck(video);
      add('decode', dec.ok, dec.ok ? 'decodes from start to end without errors' : dec.errors.join(' | '));
      syncChecks({ video, runDir, formatName: expected.name, add });
    }
  }
  let frames = null;
  if (info && !info.error) {
    frames = framesAndSheet(video, spec, runDir, kit, { workDir, format: expected });
    const blank = frames.frames.filter((f) => f.blank);
    add('frames-not-blank', blank.length === 0, blank.length ? `blank frame in scenes: ${[...new Set(blank.map((f) => f.scene))].join(', ')}` : `${frames.frames.length} frames checked`);
    add('contact-sheet', Boolean(frames.sheet), frames.sheet ?? frames.sheetError, 'warning');
  }
  if (textFit) {
    // Text that runs past its box (a node, a card, a caption) or out of the frame fails QA; text cut with an ellipsis on purpose is a warning.
    const errors = textFit.skipped ? [] : textFit.issues.filter((i) => i.level === 'error');
    const level = textFit.skipped ? 'warning' : errors.length ? 'error' : textFit.issues.length ? 'warning' : 'error';
    add('text-fit', !textFit.skipped && textFit.issues.length === 0, describeTextFit(textFit), level);
  }
  // text over a background the agent wrote, measured on the pixels
  if (contrast) add('background-contrast', !contrast.skipped && contrast.failures.length === 0, describeContrast(contrast), contrast.skipped ? 'warning' : 'error');
  const secrets = scanSecrets(runDir, workDir);
  add('secrets', secrets.length === 0, secrets.length ? `possible secret in: ${[...new Set(secrets.map((s) => `${s.file} (${s.pattern})`))].join(', ')}` : 'no secret pattern');
  if (direction) add('direction', direction.ok, direction.ok ? `${direction.warnings.length} direction warnings` : `${direction.errors.length} direction errors`);
  const ok = checks.every((c) => c.ok || c.level !== 'error');
  const report = {
    status: ok ? 'passed' : 'failed',
    video: exists(video) ? path.relative(workDir, video) : null,
    format: { name: expected.name, label: expected.label, width: expected.width, height: expected.height, aspect: expected.aspect, placement: expected.placement, safeArea: expected.safe },
    checks,
    direction: direction ?? null,
    frames: frames?.frames ?? [],
    contactSheet: frames?.sheet ?? null,
    secrets,
    textFit: textFit ?? null,
    ...(contrast ? { backgroundContrast: contrast } : {}),
    probe: info && !info.error ? { duration: Number(info.format.duration), size: Number(info.format.size), streams: info.streams.map((s) => ({ type: s.codec_type, codec: s.codec_name, width: s.width, height: s.height, pix_fmt: s.pix_fmt, fps: s.avg_frame_rate })) } : null,
    at: new Date().toISOString(),
  };
  writeJson(path.join(workDir, 'qa', 'qa-report.json'), report);
  return report;
}
