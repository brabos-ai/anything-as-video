import path from 'node:path';
import { AavError, readJson, run, writeJson } from './util.mjs';
import { kitDir } from './paths.mjs';
import { loadSpec, validateSpec } from './spec.mjs';
import { estimateAnchors, resolveAnchors } from './anchors.mjs';
import { lintDirection } from './direction.mjs';
import { loadTheme } from './theme.mjs';
import { compose } from './compose.mjs';
import { requireEngine } from './engine.mjs';
import { buildSegments, hyperframesRenderer, joinSegments, partialName, readJoinRecord, releaseSegments, removeDeadTemps, sceneLists, segmentDir, writeSegmentIndex } from './segments.mjs';
import { quantizeSpec, sceneFrames } from './timing.mjs';
import { qaVideo } from './qa.mjs';
import { textFit } from './text-fit.mjs';
import { backgroundContrast } from './bg-contrast.mjs';
import { hasAgentBackground } from './background.mjs';
import { background3dErrors } from './bg-3d.mjs';
import { mixNarration, prepareClipAudio, prepareNarration, readWav, writeWav } from './voice.mjs';
import { totalDuration } from './spec.mjs';
import { specFormats } from './format.mjs';
import fs from 'node:fs';

/** Loads and validates a spec (schema + sanity + direction). */
export async function check(target, opts = {}) {
  const kit = opts.kit ?? kitDir(opts);
  const { spec, specFile, runDir } = loadSpec(target);
  const validation = validateSpec(spec, { kit, runDir, noVoice: Boolean(opts.noVoice) });
  let direction = null;
  let formats = null;
  if (validation.ok) {
    // the sizes to render: the spec's format and its variants, or only the ones asked for (--formats)
    try {
      formats = specFormats(spec, kit, { only: opts.formats?.length ? opts.formats : null });
    } catch (err) {
      validation.errors.push({ code: 'format', path: '--formats', message: err.message, hint: err.hint });
      validation.ok = false;
    }
  }
  if (validation.ok) {
    // needs the sizes, so it comes after them
    validation.errors.push(...(await background3dErrors(spec, { formats })));
    validation.ok = validation.errors.length === 0;
  }
  if (validation.ok) {
    let theme = null;
    try {
      theme = loadTheme(kit, spec.theme ?? 'default');
    } catch (err) {
      validation.errors.push({ code: 'theme', path: '/theme', message: err.message });
      validation.ok = false;
    }
    const timed = estimateAnchors(spec, { voiced: Boolean(spec.voice) && !opts.noVoice }).spec;
    direction = lintDirection(timed, { kit, theme, runDir, formats });
  }
  return { kit, spec, specFile, runDir, validation, direction, formats };
}

/** The direction rules with the voice's durations: each scene already fits its speech. */
export function voicedDirection(c, spec) {
  const d = lintDirection(spec, { kit: c.kit, theme: loadTheme(c.kit, spec.theme ?? 'default'), runDir: c.runDir, formats: c.formats });
  return { ...d, warnings: d.warnings.filter((w) => w.rule !== 'narration-fits') };
}

const STAGES = ['compose', 'sceneSetup', 'sceneRender', 'join', 'textFit', 'backgroundContrast', 'qa'];
/** Milliseconds to the seconds of result.json's timings, with 3 decimals so per-scene sums do not drift. */
const secs = (ms) => Math.round(ms) / 1000;

/** Runs `fn` and adds how long it took to times[stage], also when it fails. */
async function timed(times, stage, fn) {
  const from = performance.now();
  try {
    return await fn();
  } finally {
    times[stage] += performance.now() - from;
  }
}

/** result.json's timings: plan, voice and audio once, then every size with its stages and its scenes in spec order. */
function timingsResult(shared, formats) {
  return {
    plan: secs(shared.plan),
    voice: secs(shared.voice),
    audio: secs(shared.audio),
    formats: formats.map((f) => ({
      name: f.name,
      ...Object.fromEntries(STAGES.map((k) => [k, secs(f[k])])),
      scenes: f.scenes.map((s) => ({ ...s, setup: secs(s.setup), render: secs(s.render) })),
    })),
  };
}

export function writeResult(runDir, result) {
  writeJson(path.join(runDir, 'result.json'), result);
  return result;
}

export async function composeRun(target, opts = {}) {
  // no voice here: word anchors take the estimated times of the scene as written
  const c = await check(target, { ...opts, noVoice: true });
  if (!c.validation.ok) return { ...c, composed: null };
  const engine = requireEngine(opts);
  const { spec } = resolveAnchors(quantizeSpec(c.spec));
  const composed = await compose({ spec, runDir: c.runDir, kit: c.kit, engine });
  return { ...c, engine, composed };
}

/** validate → compose → render (HyperFrames) → QA. Writes result.json. */
export async function renderRun(target, opts = {}) {
  const started = Date.now();
  const planStarted = performance.now();
  const c = await check(target, opts);
  const runDir = c.runDir;
  const base = { run: runDir, video: null, qaReport: null };
  // a preview leaves the final video and everything that describes it (result.json, timeline, captions) alone
  const preview = opts.scene !== undefined && opts.scene !== null;
  const write = (dir, result) => (preview ? result : writeResult(dir, result));
  if (preview && c.spec?.scenes && !c.spec.scenes.some((s) => s.id === opts.scene)) {
    throw new AavError(`unknown scene: ${opts.scene}`, { hint: `Scenes: ${c.spec.scenes.map((s) => s.id).join(', ')}.` });
  }
  if (!c.validation.ok) {
    return write(runDir, { ...base, status: 'failed', step: 'plan', message: 'invalid spec', errors: c.validation.errors, next: 'Fix video.spec.json and run aav render again.' });
  }
  if (!c.direction.ok && !opts.force) {
    return write(runDir, {
      ...base,
      status: 'failed',
      step: 'plan',
      message: 'the spec breaks direction rules',
      errors: c.direction.errors,
      warnings: c.direction.warnings,
      next: 'Fix the spec following the guide cited in each error (or use --force to render anyway).',
    });
  }
  if (c.spec.meta.draft && opts.requireReviewed) {
    return write(runDir, { ...base, status: 'needs-approval', step: 'plan', message: 'spec is still a draft (meta.draft)', next: 'Review the script and narration and remove meta.draft.' });
  }
  const engine = requireEngine(opts);
  writeJson(path.join(runDir, 'logs', '.keep.json'), {});
  removeDeadTemps(path.join(runDir, 'audio'));
  let spec = quantizeSpec(c.spec);
  let voice = null;
  const shared = { voice: 0, audio: 0 }; // ms spent once, whatever the number of sizes
  if (spec.voice && !opts.noVoice) {
    const from = performance.now();
    try {
      voice = prepareNarration({ spec, runDir, kit: c.kit, offline: Boolean(opts.offline), opts, writeTimeline: !preview });
    } catch (err) {
      return write(runDir, { ...base, status: 'failed', step: 'voice', message: err.message, next: err.hint ?? 'See logs/voice.log.' });
    }
    shared.voice = performance.now() - from;
    spec = voice.spec;
  } else if (!preview) fs.rmSync(path.join(runDir, 'audio', 'timeline.json'), { force: true }); // left by an earlier render with voice
  // word anchors become seconds here: after the voice, before anything is composed or hashed
  const anchored = resolveAnchors(spec);
  if (anchored.errors.length) {
    return write(runDir, { ...base, status: 'failed', step: 'plan', message: 'a word anchor cannot be placed', errors: anchored.errors, next: 'Fix the anchors in video.spec.json and run aav render again.' });
  }
  spec = anchored.spec;
  if (voice) {
    // with a voice, each scene already fits its speech: redo the direction warnings with the new durations
    c.direction = voicedDirection(c, spec);
  }
  let clips = [];
  const clipsStarted = performance.now();
  try {
    fs.mkdirSync(path.join(runDir, 'audio'), { recursive: true });
    // a preview cuts its own copies: a full render running now reads the ones in audio/
    clips = prepareClipAudio({ spec, runDir, temporary: preview });
  } catch (err) {
    return write(runDir, { ...base, status: 'failed', step: 'audio', message: err.message, next: 'Check the clip media (run aav ingest again if needed).' });
  }
  shared.audio = performance.now() - clipsStarted;
  const withAudio = Boolean(voice) || clips.length > 0;
  // The sound is the same for every size: mix it once.
  let wav = null;
  if (withAudio) {
    const from = performance.now();
    try {
      const fps = spec.format.fps ?? 30;
      const duration = spec.scenes.reduce((n, s) => n + sceneFrames(s.duration, fps), 0) / fps;
      const mixed = preview ? partialName('preview.wav') : voice ? 'narration.wav' : 'mix.wav';
      wav = mixNarration({ timeline: voice?.timeline ?? [], clips, duration, runDir, out: path.join(runDir, 'audio', mixed) });
      if (preview) for (const x of clips) fs.rmSync(path.join(runDir, x.file), { force: true });
      shared.audio += performance.now() - from;
    } catch (err) {
      return write(runDir, { ...base, status: 'failed', step: 'voice', message: err.message, next: 'See logs/voice.log.' });
    }
  }
  const main = specFormats(spec, c.kit)[0];
  const formats = c.formats ?? [main];
  if (preview) return renderPreview({ c, spec, runDir, formats: opts.formats?.length ? formats : [main], main, engine, opts, wav, started });
  // all of the above that is not voice or audio: validation, anchors, direction
  const plan = performance.now() - planStarted - shared.voice - shared.audio;
  const done = [];
  const stages = [];
  let isolated = false;
  for (const format of formats) {
    // The spec's own format goes in the run folder; every other size in formats/<name>/.
    const isMain = format.name === main.name;
    const outDir = isMain ? runDir : path.join(runDir, 'formats', format.name);
    const times = { name: format.name, ...Object.fromEntries(STAGES.map((k) => [k, 0])), scenes: [] };
    stages.push(times);
    const one = await renderFormat({ c, spec, runDir, outDir, format, engine, opts, voice, clips, wav, times, out: path.resolve(isMain && opts.output ? opts.output : path.join(outDir, 'video.mp4')) });
    if (one.isolated) isolated = true;
    if (one.failed) {
      if (formats.length === 1) return write(runDir, { ...base, ...one.failed });
      done.push({ name: format.name, label: format.label, width: format.width, height: format.height, status: 'failed', step: one.failed.step, message: one.failed.message, errors: one.failed.errors ?? [], folder: path.relative(runDir, outDir) || '.' });
      continue;
    }
    done.push(one);
  }
  const ok = done.every((f) => f.status === 'done');
  const first = done.find((f) => f.video) ?? done[0];
  const seconds = Math.round((Date.now() - started) / 100) / 10;
  const result = {
    ...base,
    status: ok ? 'done' : 'failed',
    step: 'qa',
    video: first.video ?? null,
    qaReport: first.qaReport ?? null,
    contactSheet: first.contactSheet ?? null,
    captions: first.captions ?? null,
    scenes: first.scenes ?? null,
    format: { name: first.name, label: first.label, width: first.width, height: first.height },
    durationSeconds: first.durationSeconds ?? totalDuration(spec),
    renderSeconds: seconds,
    timings: timingsResult({ plan, ...shared }, stages),
    networkIsolated: isolated,
    voice: voice ? { engine: voice.engine, voice: voice.voice, test: voice.stub, timeline: 'audio/timeline.json' } : null,
    clipAudio: clips.length ? clips.map((x) => ({ scene: x.scene, start: x.start, from: x.from, length: x.length })) : null,
    warnings: c.direction.warnings,
    errors: done.flatMap((f) => (f.errors ?? []).map((e) => (done.length > 1 ? `[${f.name}] ${e}` : e))),
    message: ok ? (done.length > 1 ? `${done.length} sizes rendered and checked` : 'video rendered and checked') : done.length > 1 ? `${done.filter((f) => f.status !== 'done').length} of ${done.length} sizes failed` : 'the video was rendered, but QA failed',
    next: ok ? `Before delivering, run "aav review ${runDir}" and look at its frames: sync of speech and picture, camera, legibility (skill aav-qa).` : done.length > 1 ? 'See qa/qa-report.json in the folder of each size that failed.' : 'See qa/qa-report.json.',
  };
  if (done.length > 1) result.formats = done.map(({ isolated: _i, failed: _f, ...f }) => f);
  writeRunManifest(runDir, c, engine, result);
  return write(runDir, result);
}

/** Composes, renders the scenes that changed, joins them with the sound and checks one size. Returns its summary, or { failed } with the result to write. */
async function renderFormat({ c, spec, runDir, outDir, format, engine, opts, voice, clips, wav, out, times }) {
  const rel = (f) => path.relative(runDir, f);
  fs.mkdirSync(path.join(outDir, 'logs'), { recursive: true });
  // the whole composition is not rendered: text-fit, review, captions and the secret scan read it
  const composed = await timed(times, 'compose', () => compose({ spec, runDir, kit: c.kit, engine, format, outDir }));
  const logFile = path.join(outDir, 'logs', 'render.log');
  let segments;
  try {
    const from = performance.now();
    try {
      segments = await renderSegments({ c, spec, runDir, format, engine, opts, logFile, fps: composed.fps, times: times.scenes });
    } finally {
      // everything the segments took that was not HyperFrames is preparation
      times.sceneRender = times.scenes.reduce((n, s) => n + s.render, 0);
      times.sceneSetup = performance.now() - from - times.sceneRender;
    }
    await timed(times, 'join', async () => {
      const previous = readJoinRecord(runDir, format.name);
      const join = await joinSegments({ segments, out, wav, theme: loadTheme(c.kit, spec.theme ?? 'default'), width: composed.width, height: composed.height, fps: composed.fps, quality: opts.quality, noCache: Boolean(opts.noCache), previous });
      writeSegmentIndex({ runDir, formatName: format.name, segments, fps: composed.fps, width: composed.width, height: composed.height, clips: clips.map((x) => x.scene), join });
    });
  } catch (err) {
    return { failed: { status: 'failed', step: 'render', message: `${err.message.split(':')[0]} for ${format.label}`, errors: [err.message], next: err.hint ?? `See ${rel(logFile)}.` } };
  }
  const isolated = Boolean(opts.offline);
  const fit = await timed(times, 'textFit', () => textFit({ runDir, engine, compDir: composed.compDir, zones: format.zones, warnZones: format.warnZones }));
  const contrast = hasAgentBackground(spec) ? await timed(times, 'backgroundContrast', () => backgroundContrast({ runDir, engine, compDir: composed.compDir, fps: composed.fps })) : null;
  const report = await timed(times, 'qa', () => qaVideo({ spec, runDir, video: out, direction: c.direction, voice, clips, kit: c.kit, textFit: fit, contrast, format, outDir }));
  return {
    name: format.name,
    label: format.label,
    width: format.width,
    height: format.height,
    placement: format.placement,
    status: report.status === 'passed' ? 'done' : 'failed',
    folder: rel(outDir) || '.',
    video: out,
    qaReport: path.join(outDir, 'qa', 'qa-report.json'),
    contactSheet: report.contactSheet ? path.join(outDir, report.contactSheet) : null,
    captions: composed.captionsFile,
    scenes: sceneLists(segments),
    durationSeconds: composed.duration,
    errors: report.checks.filter((x) => !x.ok && x.level === 'error').map((x) => `${x.id}: ${x.detail}`),
    warnings: report.checks.filter((x) => !x.ok && x.level === 'warning').map((x) => `${x.id}: ${x.detail}`),
    isolated,
  };
}

function renderSegments({ c, spec, runDir, format, engine, opts, logFile, fps, only = null, times = null }) {
  const renderScene = hyperframesRenderer({ engine, runDir, logFile, fps, opts });
  return buildSegments({ spec, runDir, kit: c.kit, engine, format, quality: opts.quality, noCache: Boolean(opts.noCache), only, renderScene, times });
}

/** --scene: one scene with its sound and its stretch of the progress bar, in preview/. The final video is not touched. */
async function renderPreview({ c, spec, runDir, formats, main, engine, opts, wav, started }) {
  const fps = spec.format.fps ?? 30;
  const index = spec.scenes.findIndex((s) => s.id === opts.scene);
  const frames = spec.scenes.map((s) => sceneFrames(s.duration, fps));
  const before = frames.slice(0, index).reduce((a, b) => a + b, 0);
  const total = frames.reduce((a, b) => a + b, 0);
  let sound = null;
  if (wav) {
    const { rate, samples } = readWav(wav);
    sound = wav; // this preview's own file: cut down to the scene
    writeWav(sound, samples.slice(Math.round((before / fps) * rate), Math.round(((before + frames[index]) / fps) * rate)), rate);
  }
  const theme = loadTheme(c.kit, spec.theme ?? 'default');
  const previews = [];
  let segments;
  try {
    for (const format of formats) {
      const logFile = path.join(runDir, 'logs', 'render.log');
      fs.mkdirSync(path.dirname(logFile), { recursive: true });
      segments = await renderSegments({ c, spec, runDir, format, engine, opts, logFile, fps, only: index });
      const isMain = format.name === main.name;
      const out = path.resolve(isMain && opts.output ? opts.output : path.join(runDir, 'preview', `${opts.scene}${isMain ? '' : `-${format.name}`}.mp4`));
      await joinSegments({ segments, out, wav: sound, theme, width: format.width, height: format.height, fps, quality: opts.quality, startFrame: before, totalFrames: total, noCache: Boolean(opts.noCache) });
      releaseSegments(segmentDir(runDir, format.name));
      previews.push(out);
    }
  } finally {
    if (sound) fs.rmSync(sound, { force: true });
  }
  return {
    run: runDir,
    status: 'done',
    step: 'render',
    preview: previews[0],
    previews,
    video: null,
    qaReport: null,
    scene: opts.scene,
    scenes: sceneLists(segments),
    durationSeconds: Math.round((frames[index] / fps) * 1000) / 1000,
    renderSeconds: Math.round((Date.now() - started) / 100) / 10,
    message: `preview of scene ${opts.scene}; the final video was not touched`,
  };
}

function writeRunManifest(runDir, c, engine, result) {
  const prev = readJson(path.join(runDir, 'manifest.json')) ?? {};
  const ff = run('ffmpeg', ['-version']).stdout.split('\n')[0] ?? null;
  writeJson(path.join(runDir, 'manifest.json'), {
    ...prev,
    run: path.basename(runDir),
    title: c.spec.meta.title,
    renderedAt: new Date().toISOString(),
    tools: { aav: (readJson(path.join(c.kit, 'manifest.json')) ?? {}).version ?? null, hyperframes: engine.hyperframes.version, shiki: engine.shiki.version, ffmpeg: ff, node: process.version },
    networkIsolated: result.networkIsolated,
    outputs: {
      video: result.video ? path.relative(runDir, result.video) : null,
      qa: result.qaReport ? path.relative(runDir, result.qaReport) : null,
      contactSheet: result.contactSheet ? path.relative(runDir, result.contactSheet) : null,
      captions: result.captions ? path.relative(runDir, result.captions) : null,
      ...(result.formats ? { formats: result.formats.map((f) => ({ name: f.name, size: `${f.width}x${f.height}`, folder: f.folder, status: f.status })) } : {}),
    },
  });
}

export { AavError };
