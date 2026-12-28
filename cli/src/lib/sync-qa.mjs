/**
 * Sync checks on the finished file.
 * - scene-boundaries: the frames around each scene start are matched against the scene segments the
 *   video was joined from, at every offset; the offset that fits is how far off the scene starts.
 * - speech-sync: each scene's first line (the WAV the voice made) is located in the final audio by
 *   normalized cross-correlation and compared with when timeline.json says it starts. Correlation
 *   finds the line even with other sound on top of it, which a silence/onset detector would not.
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { exists, readJson } from './util.mjs';
import { readWav } from './voice.mjs';
import { readSegmentIndex, segmentDir } from './segments.mjs';

export const MAX_FRAME_DEVIATION = 1;
export const MAX_SPEECH_DEVIATION = 0.1;

const W = 128;
const AROUND = 8; // frames compared on each side of a boundary
const RANGE = 24; // frames of offset searched

function raw(args) {
  const r = spawnSync('ffmpeg', ['-v', 'error', '-nostdin', ...args, '-'], { maxBuffer: 1024 * 1024 * 1024 });
  return r.status === 0 && !r.error ? r.stdout : null;
}

function grayFrames(file, bar, size) {
  const h = size.h;
  const data = raw(['-i', file, '-map', '0:v:0', '-vf', `crop=iw:ih-${bar}:0:0,scale=${W}:${h}:flags=area,format=gray`, '-f', 'rawvideo']);
  if (!data) return null;
  const n = Math.floor(data.length / (W * h));
  return { n, at: (i) => data.subarray(i * W * h, (i + 1) * W * h) };
}

function meanDiff(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]);
  return s / a.length;
}

/** Offset (frames) of each scene start in the video: [{ id, expected, deviation, error }]. */
export function sceneBoundaries({ video, runDir, formatName }) {
  const index = readSegmentIndex(runDir, formatName);
  if (!index) return { skipped: 'no scene renders recorded for this video; run aav render again' };
  const dir = segmentDir(runDir, formatName);
  const probe = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', video], { encoding: 'utf8' });
  const [vw, vh] = String(probe.stdout).trim().split(',').map(Number);
  if (!vw || !vh) return { skipped: 'could not read the video size' };
  const size = { h: Math.max(2, Math.round((W * (vh - index.bar)) / vw / 2) * 2) };
  const final = grayFrames(video, index.bar, size);
  if (!final) return { skipped: 'could not decode the video' };
  const cache = new Map();
  const load = (s) => {
    const file = path.join(dir, s.file);
    if (!cache.has(s.file)) cache.set(s.file, exists(file) ? grayFrames(file, index.bar, size) : null);
    return cache.get(s.file);
  };
  const scenes = [];
  let start = 0;
  for (const [i, s] of index.scenes.entries()) {
    const cur = load(s);
    const prev = i ? load(index.scenes[i - 1]) : null;
    if (!cur || (i && !prev)) return { skipped: `the segment of scene ${s.id} is missing; run aav render again` };
    const expected = [];
    for (let j = -AROUND; j < AROUND; j++) {
      if (j < 0 && prev && prev.n + j >= 0) expected.push([j, prev.at(prev.n + j)]);
      if (j >= 0 && j < cur.n) expected.push([j, cur.at(j)]);
    }
    const errorAt = (d) => {
      let sum = 0;
      let n = 0;
      for (const [j, frame] of expected) {
        const k = start + j + d;
        if (k < 0 || k >= final.n) continue;
        sum += meanDiff(final.at(k), frame);
        n++;
      }
      return n >= expected.length / 2 ? sum / n : Infinity;
    };
    const zero = errorAt(0);
    let best = { d: 0, e: zero };
    for (let k = 1; k <= RANGE; k++) {
      for (const d of [-k, k]) {
        const e = errorAt(d);
        if (e < best.e) best = { d, e };
      }
    }
    // identical frames around a boundary cannot tell offsets apart, and then there is nothing to see
    if (zero <= best.e + 0.1) best = { d: 0, e: zero };
    scenes.push({ id: s.id, expected: start, deviation: best.d, error: best.e });
    start += s.frames;
  }
  return { fps: index.fps, frames: final.n, expectedFrames: start, scenes };
}

const RATE = 8000;
const PAD = 0.2; // silence kept before the line's first sound, so a match cannot slide inside it
const TAKE = 1.2; // seconds of the line used as the pattern
const SEARCH = 1.5; // seconds searched on each side

/** The start of a line as a pattern: { samples, lead } where lead = seconds from the WAV's start to the pattern's start. */
function pattern(wavFile) {
  const { rate, samples } = readWav(wavFile);
  const step = rate / RATE;
  const down = new Float64Array(Math.floor(samples.length / step));
  let peak = 0;
  for (let i = 0; i < down.length; i++) {
    let s = 0;
    for (let k = 0; k < step; k++) s += samples[i * step + k];
    down[i] = s / step;
    peak = Math.max(peak, Math.abs(down[i]));
  }
  if (peak < 200) return null;
  const onset = down.findIndex((x) => Math.abs(x) > peak * 0.05);
  const pad = Math.round(PAD * RATE);
  const out = new Float64Array(pad + Math.min(down.length - onset, Math.round(TAKE * RATE)));
  out.set(down.subarray(onset, onset + out.length - pad), pad);
  return { samples: out, lead: (onset - pad) / RATE };
}

/** Where (s) the pattern best matches the audio near `near` (s), and how well (0 to 1). */
function locate(audio, pat, near) {
  const from = Math.round((near - SEARCH) * RATE);
  const to = Math.round((near + SEARCH) * RATE);
  const y = (i) => (i >= 0 && i < audio.length ? audio[i] : 0);
  const n = pat.length;
  let energy = 0;
  let norm = 0;
  for (let k = 0; k < n; k++) {
    norm += pat[k] * pat[k];
    energy += y(from + k) ** 2;
  }
  let best = { at: near, score: 0 };
  for (let lag = from; lag <= to; lag++) {
    if (energy > 1) {
      let dot = 0;
      for (let k = Math.max(0, -lag), end = Math.min(n, audio.length - lag); k < end; k++) dot += pat[k] * audio[lag + k];
      const score = dot / Math.sqrt(norm * energy);
      if (score > best.score) best = { at: lag / RATE, score };
    }
    energy += y(lag + n) ** 2 - y(lag) ** 2;
  }
  return best;
}

/** The lines to check: the first sentence of each narrated scene, and the sound of each clip without narration. */
function spokenStarts(runDir, formatName) {
  const lines = [];
  const narrated = new Set();
  for (const s of readJson(path.join(runDir, 'audio', 'timeline.json'))?.scenes ?? []) {
    const first = s.sentences?.[0];
    if (!first) continue;
    narrated.add(s.scene);
    lines.push({ id: s.scene, wav: path.join(runDir, first.file.replace(/\\/g, '/')), at: s.start + first.start });
  }
  const index = readSegmentIndex(runDir, formatName);
  let frames = 0;
  for (const s of index?.scenes ?? []) {
    const wav = path.join(runDir, 'audio', `clip-${s.id}.wav`);
    if (!narrated.has(s.id) && index.clips?.includes(s.id) && exists(wav)) lines.push({ id: s.id, wav, at: frames / index.fps });
    frames += s.frames;
  }
  return lines;
}

/** How far (s) from its time each scene's speech starts in the final audio: [{ id, expected, deviation }]. */
export function speechSync({ video, runDir, formatName }) {
  const lines = spokenStarts(runDir, formatName);
  if (!lines.length) return { scenes: [] };
  const data = raw(['-i', video, '-map', '0:a:0', '-ac', '1', '-ar', String(RATE), '-f', 's16le']);
  if (!data) return { error: 'the video has no readable audio' };
  const audio = new Float64Array(Math.floor(data.length / 2));
  for (let i = 0; i < audio.length; i++) audio[i] = data.readInt16LE(i * 2);
  const scenes = [];
  for (const line of lines) {
    if (!exists(line.wav)) return { error: `the audio of scene ${line.id} is missing (${path.basename(line.wav)}); run aav render again` };
    const p = pattern(line.wav);
    if (!p) continue; // a silent clip has nothing to locate
    const want = line.at + p.lead;
    const found = locate(audio, p.samples, want);
    scenes.push({ id: line.id, expected: line.at, deviation: found.score < 0.3 ? null : found.at - want });
  }
  return { scenes };
}

/** Adds both checks to a QA report. */
export function syncChecks({ video, runDir, formatName, add }) {
  const b = sceneBoundaries({ video, runDir, formatName });
  if (b.skipped) add('scene-boundaries', false, b.skipped, 'warning');
  else {
    const bad = b.scenes.filter((s) => Math.abs(s.deviation) > MAX_FRAME_DEVIATION).map((s) => `scene ${s.id} starts ${Math.abs(s.deviation)} frames ${s.deviation > 0 ? 'late' : 'early'} (expected frame ${s.expected})`);
    const lost = b.scenes.filter((s) => s.error > 8).map((s) => `scene ${s.id} does not look like its render around frame ${s.expected}`);
    if (Math.abs(b.frames - b.expectedFrames) > MAX_FRAME_DEVIATION) bad.push(`the video has ${b.frames} frames and the scenes add up to ${b.expectedFrames}`);
    const all = [...bad, ...lost];
    add('scene-boundaries', all.length === 0, all.length ? all.join('; ') : `${b.scenes.length} scenes start on their frame`);
  }
  const s = speechSync({ video, runDir, formatName });
  if (s.error) add('speech-sync', false, s.error);
  else {
    const bad = s.scenes
      .filter((x) => x.deviation === null || Math.abs(x.deviation) > MAX_SPEECH_DEVIATION)
      .map((x) => (x.deviation === null ? `scene ${x.id}: its speech is not found near ${x.expected.toFixed(2)}s` : `scene ${x.id}: speech starts ${Math.abs(x.deviation).toFixed(2)}s ${x.deviation > 0 ? 'late' : 'early'} (expected at ${x.expected.toFixed(2)}s)`));
    add('speech-sync', bad.length === 0, bad.length ? bad.join('; ') : s.scenes.length ? `${s.scenes.length} scenes start speaking on time` : 'no speech to check');
  }
}
