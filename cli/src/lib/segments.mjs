/**
 * Incremental render: one video segment without audio per scene and per size, in <run>/segments/<size>/,
 * named by the hash of what the scene renders (its isolated composition and the files it uses, plus size,
 * fps, quality and the kit and HyperFrames versions). Only scenes without a valid segment are rendered.
 *
 * The join draws the progress bar on each segment (cached as bar-<hash>.mp4, named by everything that
 * goes into it) and concatenates those without encoding them again, adding the sound. When nothing that
 * makes the video changed and the file is still the one written, the join is skipped altogether.
 *
 * A full render and a --scene preview may run in the same folder at once, so every temporary file carries
 * the pid of its process (work-<pid>/ or <name>.partial-<pid>.<ext>) and is only removed by others once
 * that process is gone. hold.partial-<pid>.txt lists the segments a render is still using.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AavError, VERSION, exists, listFiles, readJson, run, runLogged, sha256File, sha256Text, writeText } from './util.mjs';
import { compose } from './compose.mjs';
import { hyperframesEnv } from './engine.mjs';
import { offlineWrapper } from './isolate.mjs';
import { sceneFrames } from './timing.mjs';
import { parseColor } from './theme.mjs';
import { isRunning, rename } from './swap.mjs';

export const segmentDir = (runDir, formatName) => path.join(runDir, 'segments', formatName);
export const readSegmentIndex = (runDir, formatName) => readJson(path.join(segmentDir(runDir, formatName), 'index.json')) ?? null;

/** The record of the last join of a size, or null: a damaged index only means the video is joined again. */
export function readJoinRecord(runDir, formatName) {
  try {
    return readSegmentIndex(runDir, formatName)?.join ?? null;
  } catch {
    return null;
  }
}

// The join encodes the segments again (the progress bar crosses every frame), close to what HyperFrames uses per quality.
const ENCODE = { draft: ['veryfast', 23], standard: ['medium', 17], looks: ['medium', 15], high: ['medium', 14], delivery: ['medium', 14] };

/** A temporary name next to the file, with the same extension (FFmpeg and HyperFrames pick the format from it). */
export function partialName(file) {
  const ext = path.extname(file);
  return `${file.slice(0, file.length - ext.length)}.partial-${process.pid}${ext}`;
}

const OWNED = /^work-(\d+)$|\.partial-(\d+)\.[^.]+$/;
const HOLD = /^hold\.partial-\d+\.txt$/;
const holdFile = (dir) => path.join(dir, partialName('hold.txt'));
const alive = (pid) => pid === process.pid || isRunning(pid);

function remove(file) {
  try {
    fs.rmSync(file, { recursive: true, force: true, maxRetries: 3 });
  } catch {
    // still locked (Windows): a later render removes it
  }
}

/** Removes the temporary files of processes that no longer exist. `prefix` limits it to some names. */
export function removeDeadTemps(dir, prefix = '') {
  if (!exists(dir)) return;
  for (const f of fs.readdirSync(dir)) {
    const m = f.startsWith(prefix) && f.match(OWNED);
    if (m && !alive(Number(m[1] ?? m[2]))) remove(path.join(dir, f));
  }
}

/** Ends this process's claim on the segments of a size. */
export const releaseSegments = (dir) => remove(holdFile(dir));

export function segmentKey(compDir, params) {
  const files = listFiles(compDir).map((f) => [f, sha256File(path.join(compDir, f))]);
  return sha256Text(JSON.stringify({ params, files })).slice(0, 24);
}

/** A segment counts only when FFmpeg reads all of it and it has exactly the expected frames and size. */
export function validSegment(file, { frames, width, height }) {
  if (!exists(file)) return false;
  const r = run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-count_packets', '-show_entries', 'stream=width,height,nb_read_packets', '-of', 'json', file]);
  if (r.status !== 0) return false;
  const s = JSON.parse(r.stdout).streams?.[0];
  return Boolean(s) && Number(s.nb_read_packets) === frames && s.width === width && s.height === height;
}

/** Returns async (compDir, out) that renders one composition with HyperFrames, offline when asked. */
export function hyperframesRenderer({ engine, runDir, logFile, fps, opts }) {
  const wrap = opts.offline ? offlineWrapper() : null;
  if (opts.offline && !wrap) throw new AavError('could not isolate the network on this system (needs Linux with unshare and python3)', { hint: 'Run without --offline or on a Linux with user namespaces.' });
  return async (compDir, out) => {
    let cmd = process.execPath;
    let args = [engine.hyperframes.bin, 'render', compDir, '-o', out, '-q', opts.quality ?? 'looks', '--fps', String(fps), '--refuse-outside-files', '--no-browser-gpu', '--quiet'];
    if (opts.workers) args.push('-w', String(opts.workers));
    let env = hyperframesEnv(engine, { HYPERFRAMES_RENDER_LOCK: 'off' });
    if (wrap) {
      const w = wrap(cmd, args);
      cmd = w.cmd;
      args = w.args;
      env = { ...env, ...w.env };
    }
    const r = await runLogged(cmd, args, { logFile, env, cwd: runDir });
    if (r.status !== 0) throw new AavError(`HyperFrames failed (exit code ${r.status}): ${r.tail.slice(-1500)}`);
  };
}

/**
 * Makes every scene of a size have a valid segment, rendering only the missing ones (all with noCache).
 * `only` limits it to one scene index. Returns [{ id, index, file, frames, rendered }].
 * `times`, when given, receives per scene { id, frames, rendered, setup, render } in ms: `render` is the
 * time in renderScene (0 for a reused segment) and `setup` the rest of the scene's work.
 */
export async function buildSegments({ spec, runDir, kit, engine, format, quality = 'looks', noCache = false, only = null, renderScene, times = null }) {
  const dir = segmentDir(runDir, format.name);
  const work = path.join(dir, `work-${process.pid}`);
  fs.mkdirSync(dir, { recursive: true });
  const kitVersion = readJson(path.join(kit, 'manifest.json'))?.version ?? VERSION;
  const fps = spec.format.fps ?? 30;
  const made = new Set();
  const out = [];
  releaseSegments(dir);
  try {
    for (const [i, scene] of spec.scenes.entries()) {
      if (only !== null && i !== only) continue;
      const sceneStarted = performance.now();
      let renderMs = 0;
      const compDir = path.join(work, String(i));
      const c = await compose({ spec, runDir, kit, engine, format, only: i, compDir });
      const want = { frames: sceneFrames(scene.duration, fps), width: c.width, height: c.height };
      const hash = segmentKey(compDir, { ...want, fps, quality, aav: VERSION, kit: kitVersion, hyperframes: engine.hyperframes.version });
      const file = path.join(dir, `${hash}.mp4`);
      let rendered = false;
      // claimed before looking at it, so the cleanup of another render does not take it away
      fs.appendFileSync(holdFile(dir), `${path.basename(file)}\n`);
      if (!made.has(hash) && (noCache || !validSegment(file, want))) {
        // inside the work folder: HyperFrames puts its own temporary folder next to the output
        const tmp = path.join(work, path.basename(partialName(file)));
        fs.rmSync(tmp, { force: true });
        try {
          const renderStarted = performance.now();
          await renderScene(compDir, tmp, want);
          renderMs = performance.now() - renderStarted;
          if (!validSegment(tmp, want)) throw new AavError(`the render of scene ${scene.id} is incomplete (expected ${want.frames} frames of ${want.width}x${want.height})`);
          try {
            rename(tmp, file);
          } catch (err) {
            // Windows: another render made the same segment and is reading it
            if (!validSegment(file, want)) throw err;
          }
        } finally {
          fs.rmSync(tmp, { force: true });
        }
        rendered = true;
      }
      made.add(hash);
      out.push({ id: scene.id, index: i, file, frames: want.frames, rendered });
      fs.rmSync(compDir, { recursive: true, force: true });
      times?.push({ id: scene.id, frames: want.frames, rendered, setup: performance.now() - sceneStarted - renderMs, render: renderMs });
    }
  } catch (err) {
    releaseSegments(dir);
    throw err;
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
  return out;
}

export function barHeight(width, height) {
  return Math.max(2, Math.round((6 * Math.min(width, height)) / 1080 / 2) * 2);
}

/** The progress bar's gradient as a PPM image (width x height, accent to accent2). */
function writeBar(file, width, height, theme) {
  const a = parseColor(theme.colors.accent) ?? parseColor('#7DD3FC');
  const b = parseColor(theme.colors.accent2) ?? parseColor('#C4B5FD');
  const row = Buffer.alloc(width * 3);
  for (let x = 0; x < width; x++) {
    const k = (x + 0.5) / width;
    for (const [j, c] of ['r', 'g', 'b'].entries()) row[x * 3 + j] = Math.round(a[c] + (b[c] - a[c]) * k);
  }
  fs.writeFileSync(file, Buffer.concat([Buffer.from(`P6\n${width} ${height}\n255\n`), ...Array(height).fill(row)]));
}

let ffmpegBuild = null;
/** Encoded segments are only concatenated with others made by the same FFmpeg. */
const ffmpegVersion = () => (ffmpegBuild ??= run('ffmpeg', ['-version']).stdout.split('\n')[0]);

const joinArgs = (args) => ['-v', 'error', '-nostdin', '-y', ...args];
const joinError = (stderr) => new AavError(`ffmpeg failed to join the scene segments: ${stderr.trim().slice(-800)}`);

function ffmpegJoin(args) {
  const r = run('ffmpeg', joinArgs(args));
  if (r.status !== 0) throw joinError(r.stderr);
}

/** ffmpegJoin without blocking, so that several can run at once. */
function ffmpegJoinAsync(args) {
  return new Promise((resolve, reject) => {
    const child = spawn('ffmpeg', joinArgs(args), { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (d) => (stderr = (stderr + d).slice(-800)));
    child.on('error', (err) => reject(joinError(err.message)));
    child.on('close', (code) => (code === 0 ? resolve() : reject(joinError(stderr))));
  });
}

/** How many of `count` segments to encode at once: up to 4, leaving each encoder at least two CPUs. */
const encodersFor = (count) => Math.min(count, Math.max(1, Math.min(4, Math.floor(os.availableParallelism() / 2))));

/**
 * Encodes the segments, `concurrency` at a time, sharing the CPUs between the encoders. After a failure
 * no other one starts, and the error is thrown once the running ones have ended.
 */
async function encodeAll(barred, look, concurrency) {
  const threads = concurrency > 1 ? Math.max(1, Math.floor(os.availableParallelism() / concurrency)) : null;
  const queue = [...barred];
  let failure = null;
  const worker = async () => {
    while (queue.length && !failure) {
      try {
        await encodeBarred(queue.shift(), { ...look, threads });
      } catch (err) {
        failure ??= err;
      }
    }
  };
  await Promise.all(Array.from({ length: concurrency }, worker));
  if (failure) throw failure;
}

/** Encodes one segment with its stretch of the progress bar, which starts at frame `start` of the video. */
async function encodeBarred({ source, file, frames, start }, { ppm, width, height, h, fps, total, preset, crf, threads }) {
  // from the timestamp: the frame counter `n` of the scale filter is not zero-based in every FFmpeg
  const at = `(round(t*${fps})+${start})`;
  // padded back to a constant size: FFmpeg 8 overlay keeps the size of the first frame it gets
  const graph = [
    `[0:v]setpts=N/(${fps}*TB)[main]`,
    `[1:v]scale=w='min(${width},max(2,trunc(${width}*${at}/${total}/2)*2))':h=${h}:eval=frame:out_color_matrix=bt709:out_range=tv,format=yuva420p,pad=${width}:${h}:0:0:color=black@0:eval=frame[bar]`,
    `[main][bar]overlay=x=0:y=${height - h}:eval=frame:enable='gt(${at},0)':format=yuv420[v]`,
  ].join(';');
  const tmp = partialName(file);
  try {
    await ffmpegJoinAsync(['-i', source, '-loop', '1', '-framerate', String(fps), '-i', ppm, '-filter_complex', graph, '-map', '[v]', '-frames:v', String(frames),
      '-c:v', 'libx264', '-preset', preset, '-crf', String(crf), ...(threads ? ['-threads', String(threads)] : []), '-bf', '0', '-pix_fmt', 'yuv420p',
      '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-color_range', 'tv', '-video_track_timescale', String(fps * 1000), tmp]);
    try {
      rename(tmp, file);
    } catch (err) {
      // Windows: another render made the same segment and is reading it
      if (!validSegment(file, { frames, width, height })) throw err;
    }
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

/** The file is still the one the record describes. */
function unchanged(file, { size, sha256 }) {
  try {
    return fs.statSync(file).size === size && sha256File(file) === sha256;
  } catch {
    return false;
  }
}

/**
 * Joins segments into `out` (written to a temporary file first): progress bar over every frame and,
 * with `wav`, the sound. `startFrame`/`totalFrames` place a preview of part of the video on the bar.
 * `previous` is the record of an earlier join: when it was made of the same things and `out` still is
 * that file, nothing is encoded. `noCache` encodes everything again. `concurrency` overrides how many
 * segments are encoded at once.
 * Returns { reused, bars, record }: `bars` are the cached files of this video, `record` describes `out`.
 */
export async function joinSegments({ segments, out, wav = null, theme, width, height, fps, quality = 'looks', startFrame = 0, totalFrames = null, noCache = false, previous = null, version = VERSION, concurrency = null }) {
  const dir = path.dirname(segments[0].file);
  const frames = segments.reduce((n, s) => n + s.frames, 0);
  const total = totalFrames ?? frames;
  const h = barHeight(width, height);
  const [preset, crf] = ENCODE[quality] ?? ENCODE.looks;
  const { accent, accent2 } = theme.colors;
  const look = { width, height, fps, quality, preset, crf, total, bar: h, accent, accent2, aav: version, ffmpeg: ffmpegVersion() };
  let start = startFrame;
  const barred = segments.map((s) => {
    const key = sha256Text(JSON.stringify({ ...look, segment: sha256File(s.file), frames: s.frames, start })).slice(0, 24);
    const bar = { source: s.file, file: path.join(dir, `bar-${key}.mp4`), frames: s.frames, start };
    start += s.frames;
    return bar;
  });
  const bars = barred.map((b) => path.basename(b.file));
  // claimed before looking at them, so the cleanup of another render does not take them away
  fs.appendFileSync(holdFile(dir), bars.map((f) => `${f}\n`).join(''));

  fs.mkdirSync(path.dirname(out), { recursive: true });
  removeDeadTemps(path.dirname(out), `${path.basename(out, path.extname(out))}.partial-`);
  const target = path.resolve(out);
  const key = sha256Text(JSON.stringify({ bars, audio: wav ? sha256File(wav) : null, out: target }));
  if (!noCache && previous?.key === key && unchanged(out, previous)) return { reused: true, bars, record: previous };

  const list = path.join(dir, partialName('concat.txt'));
  const ppm = path.join(dir, partialName('progress.ppm'));
  const tmp = partialName(out);
  try {
    writeBar(ppm, width, h, theme);
    const missing = barred.filter((b) => noCache || !validSegment(b.file, { frames: b.frames, width, height }));
    await encodeAll(missing, { ppm, width, height, h, fps, total, preset, crf }, Math.min(missing.length, concurrency ?? encodersFor(missing.length)));
    // relative names (hex hashes) next to the list: no path to escape on any system
    writeText(list, barred.map((b) => `file '${path.basename(b.file)}'\nduration ${(b.frames / fps).toFixed(6)}\n`).join(''));
    const args = ['-f', 'concat', '-i', list];
    if (wav) args.push('-i', wav);
    args.push('-map', '0:v:0', '-c:v', 'copy');
    if (wav) args.push('-map', '1:a:0', '-c:a', 'aac', '-b:a', '160k', '-ar', '48000');
    ffmpegJoin([...args, '-t', (frames / fps).toFixed(6), '-video_track_timescale', String(fps * 1000), '-movflags', '+faststart', tmp]);
    const record = { key, out: target, size: fs.statSync(tmp).size, sha256: sha256File(tmp) };
    rename(tmp, out);
    return { reused: false, bars, record };
  } finally {
    fs.rmSync(tmp, { force: true });
    fs.rmSync(list, { force: true });
    fs.rmSync(ppm, { force: true });
  }
}

/**
 * Records what the video is made of (used by QA and review) and drops the segments it no longer uses.
 * `join` is what joinSegments returned: its record is kept for the next render, with its barred segments.
 */
export function writeSegmentIndex({ runDir, formatName, segments, fps, width, height, clips = [], join = null }) {
  const dir = segmentDir(runDir, formatName);
  const keep = new Set([...segments.map((s) => path.basename(s.file)), ...(join?.bars ?? [])]);
  const index = path.join(dir, 'index.json');
  const tmp = partialName(index);
  writeText(tmp, JSON.stringify({
    fps,
    bar: barHeight(width, height),
    clips,
    scenes: segments.map((s) => ({ id: s.id, file: path.basename(s.file), frames: s.frames, rendered: s.rendered })),
    ...(join ? { join: join.record } : {}),
  }, null, 2) + '\n');
  rename(tmp, index);
  // what a killed render left behind, and the segments neither this video nor a running render uses
  removeDeadTemps(dir);
  const files = fs.readdirSync(dir);
  for (const f of files.filter((x) => HOLD.test(x) && x !== path.basename(holdFile(dir)))) {
    try {
      for (const held of fs.readFileSync(path.join(dir, f), 'utf8').split('\n')) keep.add(held);
    } catch (err) {
      if (err.code !== 'ENOENT') throw err; // released meanwhile
    }
  }
  for (const f of files) if (f.endsWith('.mp4') && !OWNED.test(f) && !keep.has(f)) remove(path.join(dir, f));
  releaseSegments(dir);
}

export function sceneLists(segments) {
  return { rendered: segments.filter((s) => s.rendered).map((s) => s.id), reused: segments.filter((s) => !s.rendered).map((s) => s.id) };
}
