import path from 'node:path';
import { EavError, readJson, run, runLogged, writeJson } from './util.mjs';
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
import fs from 'node:fs';

/** Loads and validates a spec (schema + sanity + direction). */
export function check(target, opts = {}) {
  const kit = opts.kit ?? kitDir(opts);
  const { spec, specFile, runDir } = loadSpec(target);
  const validation = validateSpec(spec, { kit, runDir });
  let direction = null;
  if (validation.ok) {
    let theme = null;
    try {
      theme = loadTheme(kit, spec.theme ?? 'default');
    } catch (err) {
      validation.errors.push({ code: 'theme', path: '/theme', message: err.message });
      validation.ok = false;
    }
    direction = lintDirection(spec, { kit, theme, runDir });
  }
  return { kit, spec, specFile, runDir, validation, direction };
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
    return writeResult(runDir, { ...base, status: 'failed', step: 'plan', message: 'invalid spec', errors: c.validation.errors, next: 'Fix video.spec.json and run eav render again.' });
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
    const d = lintDirection(spec, { kit: c.kit, theme: loadTheme(c.kit, spec.theme ?? 'default'), runDir });
    c.direction = { ...d, warnings: d.warnings.filter((w) => w.rule !== 'narration-fits') };
  }
  let clips = [];
  try {
    fs.mkdirSync(path.join(runDir, 'audio'), { recursive: true });
    clips = prepareClipAudio({ spec, runDir });
  } catch (err) {
    return writeResult(runDir, { ...base, status: 'failed', step: 'audio', message: err.message, next: 'Check the clip media (run eav ingest again if needed).' });
  }
  const composed = await compose({ spec, runDir, kit: c.kit, engine });
  const out = path.resolve(opts.output ?? path.join(runDir, 'video.mp4'));
  const withAudio = Boolean(voice) || clips.length > 0;
  const silent = withAudio ? path.join(runDir, 'logs', 'video-no-audio.mp4') : out;
  const logFile = path.join(runDir, 'logs', 'render.log');
  const args = [engine.hyperframes.bin, 'render', composed.compDir, '-o', silent, '-q', opts.quality ?? 'looks', '--fps', String(composed.fps), '--refuse-outside-files', '--no-browser-gpu', '--quiet'];
  if (opts.workers) args.push('-w', String(opts.workers));
  let cmd = process.execPath;
  let cmdArgs = args;
  let env = hyperframesEnv(engine, { HYPERFRAMES_RENDER_LOCK: 'off' });
  let isolated = false;
  if (opts.offline) {
    const wrap = offlineWrapper();
    if (!wrap) {
      return writeResult(runDir, { ...base, status: 'failed', step: 'render', message: 'could not isolate the network on this system (needs Linux with unshare and python3)', next: 'Run without --offline or on a Linux with user namespaces.' });
    }
    const w = wrap(cmd, cmdArgs);
    cmd = w.cmd;
    cmdArgs = w.args;
    env = { ...env, ...w.env };
    isolated = true;
  }
  const r = await runLogged(cmd, cmdArgs, { logFile, env, cwd: runDir });
  if (r.status !== 0) {
    return writeResult(runDir, { ...base, status: 'failed', step: 'render', message: `HyperFrames failed (exit code ${r.status})`, errors: [r.tail.slice(-1500)], next: `See ${path.relative(runDir, logFile)}.` });
  }
  if (withAudio) {
    try {
      const wav = mixNarration({ timeline: voice?.timeline ?? [], clips, duration: totalDuration(spec), runDir, out: path.join(runDir, 'audio', voice ? 'narration.wav' : 'mix.wav') });
      muxAudio({ video: silent, wav, out });
      fs.rmSync(silent, { force: true });
    } catch (err) {
      return writeResult(runDir, { ...base, status: 'failed', step: 'voice', message: err.message, next: 'The video without audio was left at logs/video-no-audio.mp4.' });
    }
  }
  const fit = await textFit({ runDir, engine });
  const report = qaVideo({ spec, runDir, video: out, direction: c.direction, voice, clips, kit: c.kit, textFit: fit });
  const seconds = Math.round((Date.now() - started) / 100) / 10;
  const result = {
    ...base,
    status: report.status === 'passed' ? 'done' : 'failed',
    step: 'qa',
    video: out,
    qaReport: path.join(runDir, 'qa', 'qa-report.json'),
    contactSheet: report.contactSheet ? path.join(runDir, report.contactSheet) : null,
    captions: path.join(runDir, 'captions.srt'),
    durationSeconds: composed.duration,
    renderSeconds: seconds,
    networkIsolated: isolated,
    voice: voice ? { engine: voice.engine, voice: voice.voice, test: voice.stub, timeline: 'audio/timeline.json' } : null,
    clipAudio: clips.length ? clips.map((x) => ({ scene: x.scene, start: x.start, from: x.from, length: x.length })) : null,
    warnings: c.direction.warnings,
    errors: report.checks.filter((x) => !x.ok && x.level === 'error').map((x) => `${x.id}: ${x.detail}`),
    message: report.status === 'passed' ? 'video rendered and checked' : 'the video was rendered, but QA failed',
    next: report.status === 'passed' ? 'Open the video and the contact sheet to check them.' : 'See qa/qa-report.json.',
  };
  writeRunManifest(runDir, c, engine, result);
  return writeResult(runDir, result);
}

function writeRunManifest(runDir, c, engine, result) {
  const prev = readJson(path.join(runDir, 'manifest.json')) ?? {};
  const ff = run('ffmpeg', ['-version']).stdout.split('\n')[0] ?? null;
  writeJson(path.join(runDir, 'manifest.json'), {
    ...prev,
    run: path.basename(runDir),
    title: c.spec.meta.title,
    renderedAt: new Date().toISOString(),
    tools: { eav: (readJson(path.join(c.kit, 'manifest.json')) ?? {}).version ?? null, hyperframes: engine.hyperframes.version, shiki: engine.shiki.version, ffmpeg: ff, node: process.version },
    networkIsolated: result.networkIsolated,
    outputs: { video: path.relative(runDir, result.video), qa: 'qa/qa-report.json', contactSheet: result.contactSheet ? path.relative(runDir, result.contactSheet) : null, captions: 'captions.srt' },
  });
}

export { EavError };
