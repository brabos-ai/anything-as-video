import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { exists } from './util.mjs';

/**
 * Frame-by-frame scan: decodes EVERY frame of the video at a small size (grayscale) and looks for
 * what a frame taken every few seconds misses:
 * - flash: one to three frames that differ sharply from the frames before and after, which match
 *   each other again (a blink, a flash, an element that vanishes for an instant and comes back);
 * - blank: a frame with almost nothing on it (black, white or one flat color), past the very start
 *   and end of the video;
 * - jitter: during a move (a pan, a zoom), frames that step back toward where the picture was a frame
 *   before, so the move shakes back and forth instead of gliding;
 * - jump: a sudden large change between two neighbor frames in the middle of a scene (a cut, a
 *   camera snap or a layout that pops), away from the cuts between scenes.
 * Each finding comes with the frame range, so the review exports the frames around it at full size.
 */

const W = 128; // decode width: small enough to scan a long video fast, big enough for a word-sized change
const GRID = 12; // the frame is split in GRID x GRID blocks; a change is measured per block so a small element counts

export const SCAN_LIMITS = {
  // mean absolute difference (0-255) of the most changed block
  flashIn: 10, // the change into the odd frames
  flashBack: 2.5, // how close the frames before and after must be to each other
  jump: 70, // a block that changes this much in one frame, with a large part of the frame changing too
  jumpMean: 18,
  blankStd: 3, // standard deviation of the luma below which a frame is flat
  jitterMove: 3, // a block counts as moving above this change per frame
  jitterBack: 0.55, // ...and steps back when frame i+1 is this close to frame i-1, relative to each step
};

function decode(video, fps) {
  const args = ['-v', 'error', '-nostdin', '-i', video, '-vf', `fps=${fps},scale=${W}:-2:flags=area,format=gray`, '-f', 'rawvideo', '-'];
  const r = spawnSync('ffmpeg', args, { maxBuffer: 1024 * 1024 * 1024 });
  if (r.error) return { error: r.error.code === 'ENOENT' ? 'ffmpeg not found' : r.error.message };
  if (r.status !== 0) return { error: String(r.stderr).trim() || 'ffmpeg failed' };
  return { data: r.stdout };
}

function probeSize(video) {
  const r = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,avg_frame_rate', '-of', 'json', video], { encoding: 'utf8' });
  if (r.status !== 0) return null;
  const s = JSON.parse(r.stdout).streams?.[0];
  if (!s) return null;
  const [a, b] = String(s.avg_frame_rate).split('/').map(Number);
  return { width: s.width, height: s.height, fps: b ? a / b : a };
}

/** Per block mean absolute difference between two frames; returns { max, mean, block, blocks }. */
function blockDiff(a, b, w, h) {
  const bw = Math.ceil(w / GRID);
  const bh = Math.ceil(h / GRID);
  const sums = new Float64Array(GRID * GRID);
  const counts = new Uint32Array(GRID * GRID);
  let total = 0;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    const by = Math.min(GRID - 1, Math.floor(y / bh)) * GRID;
    for (let x = 0; x < w; x++) {
      const d = Math.abs(a[row + x] - b[row + x]);
      const k = by + Math.min(GRID - 1, Math.floor(x / bw));
      sums[k] += d;
      counts[k]++;
      total += d;
    }
  }
  let max = 0;
  let block = 0;
  const blocks = new Float64Array(sums.length);
  for (let k = 0; k < sums.length; k++) {
    const m = counts[k] ? sums[k] / counts[k] : 0;
    blocks[k] = m;
    if (m > max) {
      max = m;
      block = k;
    }
  }
  return { max, mean: total / (w * h), block, blocks };
}

function stats(f) {
  let s = 0;
  let s2 = 0;
  for (let i = 0; i < f.length; i++) {
    s += f[i];
    s2 += f[i] * f[i];
  }
  const mean = s / f.length;
  return { mean, std: Math.sqrt(Math.max(0, s2 / f.length - mean * mean)) };
}

const r2 = (x) => Math.round(x * 100) / 100;

/**
 * Scans every frame. cuts: video times (s) where one scene ends and the next starts; changes there
 * are expected. Returns { fps, frames, findings: [{ kind, from, to, t, detail }], error }.
 */
export function scanVideo(video, { cuts = [], limits = SCAN_LIMITS } = {}) {
  const info = probeSize(video);
  if (!info) return { error: 'could not read the video size', findings: [] };
  const fps = Math.round(info.fps * 1000) / 1000;
  const h = Math.max(2, Math.round((W * info.height) / info.width / 2) * 2);
  const dec = decode(video, fps);
  if (dec.error) return { error: dec.error, findings: [] };
  const size = W * h;
  const n = Math.floor(dec.data.length / size);
  const frame = (i) => dec.data.subarray(i * size, (i + 1) * size);
  const t = (i) => r2(i / fps);
  const nearCut = (i, pad = 0.12) => cuts.some((c) => Math.abs(t(i) - c) <= pad + 1 / fps);
  const findings = [];
  const covered = new Set();
  const step = [];
  for (let i = 1; i < n; i++) step[i] = blockDiff(frame(i - 1), frame(i), W, h);

  // flash: frames i..i+L-1 jump away from i-1 in some block, and frame i+L brings that block back
  // close to i-1 (other parts of the frame, a moving cursor say, may keep changing meanwhile)
  for (let i = 1; i < n - 1; i++) {
    if (covered.has(i) || step[i].max < limits.flashIn) continue;
    const k = step[i].block;
    for (let L = 1; L <= 3 && i + L < n; L++) {
      const back = blockDiff(frame(i - 1), frame(i + L), W, h).blocks[k];
      const out = step[i + L].blocks[k];
      if (back <= Math.max(limits.flashBack, step[i].max * 0.12) && out >= limits.flashIn * 0.6) {
        const area = Math.round((step[i].mean / Math.max(1, step[i].max)) * 100);
        const whole = area >= 60;
        const atCut = nearCut(i + L, 0.1);
        findings.push({ kind: 'flash', from: i, to: i + L - 1, t: t(i), whole, detail: atCut ? `${L} frame${L > 1 ? 's' : ''} at ${t(i)}s, right before the cut to the next scene, ${L > 1 ? 'differ' : 'differs'} sharply from the frames before: something starts to change and the cut stops it halfway (a move or an exit cut short by the scene's end)` : `${L} frame${L > 1 ? 's' : ''} at ${t(i)}s ${L > 1 ? 'differ' : 'differs'} sharply from the frames around ${L > 1 ? 'them' : 'it'}, which match again: a blink or something that vanishes for an instant (${area < 15 ? 'a small part of the frame' : 'a large part of the frame'})` });
        for (let k = i; k <= i + L; k++) covered.add(k);
        break;
      }
    }
  }

  // jitter: in a move, frame i+1 comes back toward frame i-1 in many blocks (a smooth move keeps going)
  const shaky = [];
  for (let i = 1; i < n - 1; i++) {
    if (nearCut(i, 0.15) || nearCut(i + 1, 0.15)) continue;
    const a = step[i].blocks;
    const b = step[i + 1].blocks;
    let moving = 0;
    let candidates = false;
    for (let k = 0; k < a.length; k++) if (a[k] > limits.jitterMove && b[k] > limits.jitterMove) {
      moving++;
      candidates = true;
    }
    if (!candidates || moving < 4) continue;
    const back = blockDiff(frame(i - 1), frame(i + 1), W, h).blocks;
    let bad = 0;
    for (let k = 0; k < a.length; k++) if (a[k] > limits.jitterMove && b[k] > limits.jitterMove && back[k] < limits.jitterBack * Math.min(a[k], b[k])) bad++;
    if (bad >= Math.max(3, moving * 0.25)) shaky.push(i);
  }
  // A shaking move is a run of events close together: shaky frames, and blinks of a part of the frame
  // (a stale frame in a pan shows up as a blink). One event on its own is a blink, not a shake; a blink
  // of the whole frame (a flat frame, a white flash) is never part of a shake.
  const blinks = findings.filter((f) => f.kind === 'flash' && !f.whole);
  const inBlink = new Set();
  for (const f of findings) if (f.kind === 'flash') for (let j = f.from - 1; j <= f.to + 1; j++) inBlink.add(j);
  const events = [...blinks.map((f) => ({ from: f.from, to: f.to, flash: f })), ...shaky.filter((i) => !inBlink.has(i)).map((i) => ({ from: i, to: i }))].sort((x, y) => x.from - y.from);
  const gap = Math.round(0.4 * fps);
  for (let k = 0; k < events.length; ) {
    let end = k;
    while (end + 1 < events.length && events[end + 1].from - events[end].to <= gap) end++;
    const run = events.slice(k, end + 1);
    k = end + 1;
    if (run.length < 2) continue;
    const from = run[0].from;
    const to = Math.max(...run.map((e) => e.to));
    const count = run.reduce((m, e) => m + e.to - e.from + 1, 0);
    for (const e of run) if (e.flash) findings.splice(findings.indexOf(e.flash), 1);
    findings.push({ kind: 'jitter', from, to, t: t(from), detail: `from ${t(from)}s to ${t(to + 1)}s the picture moves back and forth instead of gliding (${count} frame${count > 1 ? 's' : ''} step back toward an earlier position): the camera or an element shakes during the move` });
  }

  // runs a few frames apart are one shaking move, and a blink right next to one is part of it
  const near = Math.round(0.6 * fps);
  findings.sort((x, y) => x.from - y.from);
  for (let i = 0; i < findings.length; i++) {
    const f = findings[i];
    if (f.kind !== 'jitter') continue;
    for (let j = 0; j < findings.length; j++) {
      const g = findings[j];
      if (j === i || !(g.kind === 'jitter' || (g.kind === 'flash' && !g.whole))) continue;
      if (g.to >= f.from - near && g.from <= f.to + near) {
        f.from = Math.min(f.from, g.from);
        f.to = Math.max(f.to, g.to);
        f.t = t(f.from);
        findings.splice(j, 1);
        if (j < i) i--;
        j = -1;
      }
    }
    f.detail = `from ${t(f.from)}s to ${t(f.to + 1)}s the picture moves back and forth instead of gliding: frames step back toward an earlier position, so the camera or an element shakes during the move`;
  }

  // blank: flat frames away from the first and last 0.25 s; consecutive ones form one finding
  const edge = Math.ceil(0.25 * fps);
  let run = null;
  const flush = () => {
    if (run) findings.push({ kind: 'blank', from: run.from, to: run.to, t: t(run.from), detail: `${run.to - run.from + 1} flat frame${run.to > run.from ? 's' : ''} (${run.mean < 30 ? 'black' : run.mean > 225 ? 'white' : 'one flat color'}) from ${t(run.from)}s to ${t(run.to)}s` });
    run = null;
  };
  for (let i = edge; i < n - edge; i++) {
    const s = stats(frame(i));
    if (s.std < limits.blankStd) {
      if (run && run.to === i - 1) run.to = i;
      else {
        flush();
        run = { from: i, to: i, mean: s.mean };
      }
    } else flush();
  }
  flush();

  // jump: a big change between neighbor frames inside a scene that is not a flash
  for (let i = 1; i < n; i++) {
    if (covered.has(i) || nearCut(i)) continue;
    if (step[i].max >= limits.jump && step[i].mean >= limits.jumpMean) {
      findings.push({ kind: 'jump', from: i - 1, to: i, t: t(i), detail: `the picture changes abruptly between ${t(i - 1)}s and ${t(i)}s, inside a scene (${Math.round(step[i].mean)} of 255 on average): a cut, a camera snap or a layout that pops` });
      covered.add(i);
    }
  }
  findings.sort((a, b) => a.from - b.from);
  return { fps, frames: n, findings };
}

/**
 * Writes a strip with the frames around a finding (two before, the odd ones, two after), frame
 * accurate, each tile numbered with its time. Returns the strip's path or null.
 */
export function stripAround(video, finding, { fps, frames, out, size = 360 }) {
  const a = Math.max(0, finding.from - 2);
  const b = Math.min(frames - 1, finding.to + 2, a + 11);
  const k = b - a + 1;
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const label = "drawtext=text='%{eif\\:n+" + a + "\\:d}  %{pts\\:hms}':x=6:y=h-22:fontsize=16:fontcolor=white";
  const base = `fps=${fps},select='between(n\\,${a}\\,${b})',scale=${size}:-2`;
  const cols = Math.min(6, k);
  const rows = Math.ceil(k / cols);
  const tiles = `tile=${cols}x${rows}:padding=4:color=0x05070f`;
  const tries = [`${base},pad=iw:ih+28:0:0:color=0x05070f,${label},${tiles}`, `${base},${tiles}`];
  for (const vf of tries) {
    const r = spawnSync('ffmpeg', ['-v', 'error', '-nostdin', '-y', '-i', video, '-vf', vf, '-frames:v', '1', '-q:v', '4', out]);
    if (r.status === 0 && exists(out)) return out;
  }
  return null;
}
