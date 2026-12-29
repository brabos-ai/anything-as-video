/**
 * Incremental render: one video segment without audio per scene and per size, in <run>/segments/<size>/,
 * named by the hash of what the scene renders (its isolated composition and the files it uses, plus size,
 * fps, quality and the kit and HyperFrames versions). Only scenes without a valid segment are rendered;
 * the video is then the segments joined by FFmpeg, which also draws the progress bar and adds the sound.
 *
 * A full render and a --scene preview may run in the same folder at once, so every temporary file carries
 * the pid of its process (work-<pid>/ or <name>.partial-<pid>.<ext>) and is only removed by others once
 * that process is gone. hold.partial-<pid>.txt lists the segments a render is still using.
 */
import fs from 'node:fs';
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

// The join re-encodes the whole video (the progress bar crosses every frame), close to what HyperFrames uses per quality.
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

/**
 * Joins segments into `out` (written to a temporary file first): progress bar over every frame and,
 * with `wav`, the sound. `startFrame`/`totalFrames` place a preview of part of the video on the bar.
 */
export function joinSegments({ segments, out, wav = null, theme, width, height, fps, quality = 'looks', startFrame = 0, totalFrames = null }) {
  const dir = path.dirname(segments[0].file);
  const frames = segments.reduce((n, s) => n + s.frames, 0);
  const total = totalFrames ?? frames;
  const h = barHeight(width, height);
  const list = path.join(dir, partialName('concat.txt'));
  const bar = path.join(dir, partialName('progress.ppm'));
  // relative names (hex hashes) next to the list: no path to escape on any system
  writeText(list, segments.map((s) => `file '${path.basename(s.file)}'\n`).join(''));
  writeBar(bar, width, h, theme);
  const [preset, crf] = ENCODE[quality] ?? ENCODE.looks;
  // from the timestamp: the frame counter `n` of the scale filter is not zero-based in every FFmpeg
  const at = `(round(t*${fps})+${startFrame})`;
  const graph = [
    `[0:v]setpts=N/(${fps}*TB)[main]`,
    `[1:v]scale=w='max(2,trunc(${width}*${at}/${total}/2)*2)':h=${h}:eval=frame:out_color_matrix=bt709:out_range=tv,format=yuva420p[bar]`,
    `[main][bar]overlay=x=0:y=${height - h}:eval=frame:enable='gt(${at},0)':format=yuv420[v]`,
  ].join(';');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  removeDeadTemps(path.dirname(out), `${path.basename(out, path.extname(out))}.partial-`);
  const tmp = partialName(out);
  const args = ['-v', 'error', '-nostdin', '-y', '-f', 'concat', '-i', list, '-loop', '1', '-framerate', String(fps), '-i', bar];
  if (wav) args.push('-i', wav);
  args.push('-filter_complex', graph, '-map', '[v]');
  if (wav) args.push('-map', '2:a:0', '-c:a', 'aac', '-b:a', '160k', '-ar', '48000');
  args.push('-frames:v', String(frames), '-t', (frames / fps).toFixed(6), '-c:v', 'libx264', '-preset', preset, '-crf', String(crf), '-bf', '0', '-pix_fmt', 'yuv420p',
    '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-color_range', 'tv', '-movflags', '+faststart', tmp);
  try {
    const r = run('ffmpeg', args);
    if (r.status !== 0) throw new AavError(`ffmpeg failed to join the scene segments: ${r.stderr.trim().slice(-800)}`);
    rename(tmp, out);
  } finally {
    fs.rmSync(tmp, { force: true });
    fs.rmSync(list, { force: true });
    fs.rmSync(bar, { force: true });
  }
  return out;
}

/** Records what the video is made of (used by QA and review) and drops the segments it no longer uses. */
export function writeSegmentIndex({ runDir, formatName, segments, fps, width, height, clips = [] }) {
  const dir = segmentDir(runDir, formatName);
  const keep = new Set(segments.map((s) => path.basename(s.file)));
  writeText(path.join(dir, 'index.json'), JSON.stringify({
    fps,
    bar: barHeight(width, height),
    clips,
    scenes: segments.map((s) => ({ id: s.id, file: path.basename(s.file), frames: s.frames, rendered: s.rendered })),
  }, null, 2) + '\n');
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
