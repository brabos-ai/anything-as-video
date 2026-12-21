import path from 'node:path';
import { AavError, readJson, run, runLogged, writeJson } from './util.mjs';
import { kitDir } from './paths.mjs';
import { loadSpec, validateSpec } from './spec.mjs';
import { lintDirection } from './direction.mjs';
import { loadTheme } from './theme.mjs';
import { compose } from './compose.mjs';
import { hyperframesEnv, requireEngine } from './engine.mjs';
import { offlineWrapper } from './isolate.mjs';
import { qaVideo } from './qa.mjs';
import { textFit } from './text-fit.mjs';
import { mixNarration, muxAudio, prepareClipAudio, prepareNarration } from './voice.mjs';
import { totalDuration } from './spec.mjs';
import { specFormats } from './format.mjs';
import fs from 'node:fs';

/** Loads and validates a spec (schema + sanity + direction). */
export function check(target, opts = {}) {
  const kit = opts.kit ?? kitDir(opts);
  const { spec, specFile, runDir } = loadSpec(target);
  const validation = validateSpec(spec, { kit, runDir });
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
    let theme = null;
    try {
      theme = loadTheme(kit, spec.theme ?? 'default');
    } catch (err) {
      validation.errors.push({ code: 'theme', path: '/theme', message: err.message });
      validation.ok = false;
    }
    direction = lintDirection(spec, { kit, theme, runDir, formats });
  }
  return { kit, spec, specFile, runDir, validation, direction, formats };
}

export function writeResult(runDir, result) {
  writeJson(path.join(runDir, 'result.json'), result);
  return result;
}

export async function composeRun(target, opts = {}) {
  const c = check(target, opts);
  if (!c.validation.ok) return { ...c, composed: null };
  const engine = requireEngine(opts);
  const composed = await compose({ spec: c.spec, runDir: c.runDir, kit: c.kit, engine });
  return { ...c, engine, composed };
}

/** validate → compose → render (HyperFrames) → QA. Writes result.json. */
export async function renderRun(target, opts = {}) {
  const started = Date.now();
  const c = check(target, opts);
  const runDir = c.runDir;
  const base = { run: runDir, video: null, qaReport: null };
  if (!c.validation.ok) {
    return writeResult(runDir, { ...base, status: 'failed', step: 'plan', message: 'invalid spec', errors: c.validation.errors, next: 'Fix video.spec.json and run aav render again.' });
  }
  if (!c.direction.ok && !opts.force) {
    return writeResult(runDir, {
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
    return writeResult(runDir, { ...base, status: 'needs-approval', step: 'plan', message: 'spec is still a draft (meta.draft)', next: 'Review the script and narration and remove meta.draft.' });
  }
  const engine = requireEngine(opts);
  writeJson(path.join(runDir, 'logs', '.keep.json'), {});
  let spec = c.spec;
  let voice = null;
  if (spec.voice && !opts.noVoice) {
    try {
      voice = prepareNarration({ spec, runDir, kit: c.kit, offline: Boolean(opts.offline), opts });
    } catch (err) {
      return writeResult(runDir, { ...base, status: 'failed', step: 'voice', message: err.message, next: err.hint ?? 'See logs/voice.log.' });
    }
    spec = voice.spec;
    // with a voice, each scene already fits its speech: redo the direction warnings with the new durations
    const d = lintDirection(spec, { kit: c.kit, theme: loadTheme(c.kit, spec.theme ?? 'default'), runDir, formats: c.formats });
    c.direction = { ...d, warnings: d.warnings.filter((w) => w.rule !== 'narration-fits') };
  }
  let clips = [];
  try {
    fs.mkdirSync(path.join(runDir, 'audio'), { recursive: true });
    clips = prepareClipAudio({ spec, runDir });
  } catch (err) {
    return writeResult(runDir, { ...base, status: 'failed', step: 'audio', message: err.message, next: 'Check the clip media (run aav ingest again if needed).' });
  }
  const withAudio = Boolean(voice) || clips.length > 0;
  // The sound is the same for every size: mix it once.
  let wav = null;
  if (withAudio) {
    try {
      wav = mixNarration({ timeline: voice?.timeline ?? [], clips, duration: totalDuration(spec), runDir, out: path.join(runDir, 'audio', voice ? 'narration.wav' : 'mix.wav') });
    } catch (err) {
      return writeResult(runDir, { ...base, status: 'failed', step: 'voice', message: err.message, next: 'See logs/voice.log.' });
    }
  }
  const main = specFormats(spec, c.kit)[0];
  const formats = c.formats ?? [main];
  const done = [];
  let isolated = false;
  for (const format of formats) {
    // The spec's own format goes in the run folder; every other size in formats/<name>/.
    const isMain = format.name === main.name;
    const outDir = isMain ? runDir : path.join(runDir, 'formats', format.name);
    const one = await renderFormat({ c, spec, runDir, outDir, format, engine, opts, voice, clips, wav, out: path.resolve(isMain && opts.output ? opts.output : path.join(outDir, 'video.mp4')) });
    if (one.isolated) isolated = true;
    if (one.failed) {
      if (formats.length === 1) return writeResult(runDir, { ...base, ...one.failed });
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
    format: { name: first.name, label: first.label, width: first.width, height: first.height },
    durationSeconds: first.durationSeconds ?? totalDuration(spec),
    renderSeconds: seconds,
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
  return writeResult(runDir, result);
}

/** Composes, renders, adds the sound and checks one size. Returns its summary, or { failed } with the result to write. */
async function renderFormat({ c, spec, runDir, outDir, format, engine, opts, voice, clips, wav, out }) {
  const rel = (f) => path.relative(runDir, f);
  fs.mkdirSync(path.join(outDir, 'logs'), { recursive: true });
  const composed = await compose({ spec, runDir, kit: c.kit, engine, format, outDir });
  const silent = wav ? path.join(outDir, 'logs', 'video-no-audio.mp4') : out;
  const logFile = path.join(outDir, 'logs', 'render.log');
  const args = [engine.hyperframes.bin, 'render', composed.compDir, '-o', silent, '-q', opts.quality ?? 'looks', '--fps', String(composed.fps), '--refuse-outside-files', '--no-browser-gpu', '--quiet'];
  if (opts.workers) args.push('-w', String(opts.workers));
  let cmd = process.execPath;
  let cmdArgs = args;
  let env = hyperframesEnv(engine, { HYPERFRAMES_RENDER_LOCK: 'off' });
  let isolated = false;
  if (opts.offline) {
    const wrap = offlineWrapper();
    if (!wrap) {
      return { failed: { status: 'failed', step: 'render', message: 'could not isolate the network on this system (needs Linux with unshare and python3)', next: 'Run without --offline or on a Linux with user namespaces.' } };
    }
    const w = wrap(cmd, cmdArgs);
    cmd = w.cmd;
    cmdArgs = w.args;
    env = { ...env, ...w.env };
    isolated = true;
  }
  const r = await runLogged(cmd, cmdArgs, { logFile, env, cwd: runDir });
  if (r.status !== 0) {
    return { failed: { status: 'failed', step: 'render', message: `HyperFrames failed (exit code ${r.status})${format.name ? ` for ${format.label}` : ''}`, errors: [r.tail.slice(-1500)], next: `See ${rel(logFile)}.` } };
  }
  if (wav) {
    try {
      muxAudio({ video: silent, wav, out });
      fs.rmSync(silent, { force: true });
    } catch (err) {
      return { failed: { status: 'failed', step: 'voice', message: err.message, next: `The video without audio was left at ${rel(silent)}.` } };
    }
  }
  const fit = await textFit({ runDir, engine, compDir: composed.compDir, zones: format.zones, warnZones: format.warnZones });
  const report = qaVideo({ spec, runDir, video: out, direction: c.direction, voice, clips, kit: c.kit, textFit: fit, format, outDir });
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
    durationSeconds: composed.duration,
    errors: report.checks.filter((x) => !x.ok && x.level === 'error').map((x) => `${x.id}: ${x.detail}`),
    warnings: report.checks.filter((x) => !x.ok && x.level === 'warning').map((x) => `${x.id}: ${x.detail}`),
    isolated,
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
