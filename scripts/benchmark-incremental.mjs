#!/usr/bin/env node
// Measures how long each stage of "aav render" takes, with the CLI, kit and engine of this checkout,
// and prints the medians as Markdown. Specs and media are made outside the repository.
//
//   node scripts/benchmark-incremental.mjs                      # every case, 3 runs each
//   node scripts/benchmark-incremental.mjs --runs 1 --cases short16,clip --work <dir> --json-out <file>
//
// Cases: tour-first, tour-nochange, tour-title, tour-narration (group: tour), short16, parallel,
// clip-first, clip-nochange (group: clip). The tour needs the voice (aav setup --voice; AAV_VOICE_DIR
// is respected).
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { compose } from '../cli/src/lib/compose.mjs';
import { hyperframesEnv, requireEngine } from '../cli/src/lib/engine.mjs';
import { quantizeSpec } from '../cli/src/lib/timing.mjs';
import { voiceDir } from '../cli/src/lib/voice.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const AAV = path.join(ROOT, 'cli', 'bin', 'aav.mjs');
const KIT = path.join(ROOT, 'kit', '.aav');
const STAGES = ['plan', 'voice','audio', 'compose', 'sceneSetup', 'sceneRender', 'join', 'textFit', 'backgroundContrast', 'qa'];
const TOUR = ['tour-first', 'tour-nochange', 'tour-title', 'tour-narration'];
const CLIP = ['clip-first', 'clip-nochange'];
const ALL = [...TOUR, 'short16', 'parallel', ...CLIP];
const LABELS = {
  'tour-first': '(a) tour pt-BR, first render (--no-cache, narration cached)',
  'tour-nochange': '(b) tour pt-BR, no change',
  'tour-title': "(c) tour pt-BR, one scene's title changed",
  'tour-narration': "(d) tour pt-BR, one scene's narration changed (new duration)",
  short16: '16 scenes of 3 s, no voice (--no-cache)',
  'parallel-A': 'two renders at once, first',
  'parallel-B': 'two renders at once, second',
  'clip-first': 'clip with original audio (--no-cache)',
  'clip-nochange': 'clip with original audio, no change',
};

const { values: args } = parseArgs({
  options: { runs: { type: 'string', default: '3' }, work: { type: 'string' }, cases: { type: 'string' }, 'json-out': { type: 'string' }, help: { type: 'boolean' } },
});
if (args.help) {
  console.log(`node scripts/benchmark-incremental.mjs [--runs N] [--cases ${ALL.join(',')},tour,clip] [--work <dir>] [--json-out <file>]`);
  process.exit(0);
}
const RUNS = Number(args.runs);
if (!Number.isInteger(RUNS) || RUNS < 1) throw new Error('--runs needs a whole number, 1 or more');
const asked = (args.cases ?? ALL.join(',')).split(',').map((x) => x.trim()).filter(Boolean)
  .flatMap((x) => (x === 'tour' ? TOUR : x === 'clip' ? CLIP : [x]));
const unknown = asked.filter((x) => !ALL.includes(x));
if (unknown.length) throw new Error(`unknown case: ${unknown.join(', ')} (cases: ${ALL.join(', ')}, tour, clip)`);
// the two renders at once are compared with one alone
const selected = new Set(asked.includes('parallel') ? [...asked, 'short16'] : asked);

const base = path.resolve(args.work ?? os.tmpdir());
fs.mkdirSync(base, { recursive: true });
const work = fs.mkdtempSync(path.join(base, 'aav-bench-'));

// An installation of aav would take the place of this checkout's kit and engine: hide it from the renders.
// The voice stays where it is.
const env = { ...process.env, AAV_VOICE_DIR: voiceDir(), AAV_HOME: path.join(work, 'no-install') };
delete env.AAV_SOURCE_DIR;
process.env.AAV_HOME = env.AAV_HOME;

const log = (text) => process.stderr.write(`[benchmark] ${text}\n`);
const scrub = (text) => String(text).split(work).join('<work>').split(ROOT).join('<repo>').split(os.homedir()).join('~');
const results = {}; // case -> [run]
const loads = {}; // case -> { start, end }
const notes = [];
const failures = [];
let invalid = false;
/** A note that makes the measurement invalid: the report is still printed, and the exit code is 1. */
const invalidate = (note) => {
  notes.push(note);
  invalid = true;
};
let voiceUsed = null;

const readSpec = (run) => JSON.parse(fs.readFileSync(path.join(run, 'video.spec.json'), 'utf8'));
const writeSpec = (run, spec) => fs.writeFileSync(path.join(run, 'video.spec.json'), `${JSON.stringify(spec, null, 2)}\n`);
const folder = (name) => {
  const dir = path.join(work, name);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
};

/** Runs "aav render" and returns its result.json. */
function render(run, extra = []) {
  return new Promise((resolve, reject) => {
    fs.rmSync(path.join(run, 'result.json'), { force: true });
    const child = spawn(process.execPath, [AAV, 'render', run, ...extra], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (d) => (out = (out + d).slice(-4000)));
    child.stderr.on('data', (d) => (out = (out + d).slice(-4000)));
    child.on('error', reject);
    child.on('close', (code) => {
      let result = null;
      try {
        result = JSON.parse(fs.readFileSync(path.join(run, 'result.json'), 'utf8'));
      } catch {}
      // a render that fails QA still has its times; any other failure has nothing to measure
      if (!result?.timings) return reject(new Error(`aav render failed (exit code ${code}): ${scrub(out)}`));
      resolve(result);
    });
  });
}

/** What one run measured. */
function measure(result) {
  const t = result.timings;
  const format = t.formats[0];
  if (result.voice) voiceUsed = result.voice.test ? 'test voice (stub): not a real baseline' : `${result.voice.engine.split('@')[0]}, ${result.voice.voice}`;
  return {
    status: result.status,
    renderSeconds: result.renderSeconds,
    durationSeconds: result.durationSeconds,
    plan: t.plan,
    voice: t.voice,
    audio: t.audio,
    ...Object.fromEntries(STAGES.slice(3).map((k) => [k, format[k]])),
    scenes: format.scenes,
    errors: (result.errors ?? []).map(scrub),
  };
}

const rendered = (run) => run.scenes.filter((s) => s.rendered).map((s) => s.id);

function record(name, result, expected = null) {
  const m = measure(result);
  (results[name] ??= []).push(m);
  const n = results[name].length;
  if (m.status !== 'done') invalidate(`${name}, run ${n}: the render ended as ${m.status} (${m.errors.join('; ')})`);
  if (expected && rendered(m).join() !== expected.join()) invalidate(`${name}, run ${n}: expected to render [${expected.join(', ')}], rendered [${rendered(m).join(', ')}]`);
  log(`${name} ${n}/${RUNS}: ${m.renderSeconds}s`);
  if (args['json-out']) writeJsonOut();
  return m;
}

function writeJsonOut() {
  const file = path.resolve(args['json-out']);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify({ environment: environment(), runs: results, loadAverage: loads, notes, failures }, null, 2)}\n`);
}

/** A group of cases: a failure is reported and does not lose the other groups. */
async function group(names, body) {
  const picked = names.filter((n) => selected.has(n));
  if (!picked.length) return;
  try {
    await body((n) => selected.has(n));
  } catch (err) {
    failures.push(`${picked.join(', ')}: ${scrub(err.message)}`);
    log(`failed: ${scrub(err.message)}`);
  }
}

async function measured(name, body) {
  const start = os.loadavg();
  for (let i = 0; i < RUNS; i++) await body(i);
  loads[name] = { start, end: os.loadavg() };
}

// ---------------------------------------------------------------- the videos

function tourRun() {
  const run = folder('tour');
  fs.cpSync(path.join(ROOT, 'examples', 'specs', 'valid', 'tour-pt-br'), run, { recursive: true });
  writeSpec(run, { ...readSpec(run), voice: { voice: 'pf_dora' } });
  return run;
}

const SHORT16 = {
  schemaVersion: 1,
  meta: { title: 'Sixteen short scenes', language: 'en-US', recipe: 'demo' },
  format: { preset: 'landscape', fps: 30 },
  theme: 'default',
  voice: null,
  assets: [],
  evidence: [],
  scenes: Array.from({ length: 16 }, (_, i) => ({ id: `s${String(i + 1).padStart(2, '0')}`, type: 'TitleScene', duration: 3, props: { title: `Short scene ${i + 1}`, subtitle: 'Three seconds, no voice' } })),
};

function shortRun(name) {
  const run = folder(name);
  writeSpec(run, SHORT16);
  return run;
}

/** A MediaClipScene with audio "original" is the scene whose sound is cut from the clip and mixed. */
function clipRun() {
  const run = folder('clip');
  fs.mkdirSync(path.join(run, 'assets'), { recursive: true });
  const r = spawnSync('ffmpeg', ['-v', 'error', '-nostdin', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30:d=6', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=6',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', path.join(run, 'assets', 'clip.mp4')], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`FFmpeg could not draw the clip: ${r.stderr ?? r.error?.message}`);
  writeSpec(run, {
    ...SHORT16,
    meta: { title: 'Clip with its sound', language: 'en-US', recipe: 'demo' },
    assets: [{ id: 'clip', path: 'assets/clip.mp4', provenance: 'generated', width: 640, height: 360, duration: 6, hasAudio: true }],
    evidence: [{ id: 'ev-clip', type: 'inference', claim: 'The clip is a generated test pattern with a tone.', ref: { material: 'clip' } }],
    scenes: [
      { id: 'intro', type: 'TitleScene', duration: 3, props: { title: 'A clip with its sound' } },
      // a generated clip stands in for a recording: marked as simulated
      { id: 'clip', type: 'MediaClipScene', duration: 5, simulated: true, evidenceIds: ['ev-clip'], props: { media: 'clip', audio: 'original' } },
    ],
  });
  return run;
}

// ---------------------------------------------------------------- the cases

async function tourCases(wants) {
  const run = tourRun();
  const all = readSpec(run).scenes.map((s) => s.id);
  log('tour: warming the narration cache');
  await render(run);
  if (wants('tour-first')) await measured('tour-first', async () => record('tour-first', await render(run, ['--no-cache']), all));
  if (!['tour-nochange', 'tour-title', 'tour-narration'].some(wants)) return;
  let last;
  if (wants('tour-nochange')) await measured('tour-nochange', async () => (last = record('tour-nochange', await render(run), [])));
  else last = measure(await render(run));

  const edits = {
    'tour-title': { scene: 'list', edit: (s) => (s.props.title = 'O que o spec descreve') },
    'tour-narration': { scene: 'diagram', edit: (s) => (s.narration = 'Um diagrama vira um arquivo local e entra com um efeito simples. Ele é desenhado uma única vez, fica guardado junto do vídeo e pode ser revisado por qualquer pessoa antes de cada entrega, sem precisar abrir nenhum programa de edição.') },
  };
  for (const [name, { scene, edit }] of Object.entries(edits)) {
    if (!wants(name)) continue;
    await measured(name, async (i) => {
      // every run starts from the state right after "no change", with the edit still to apply
      const copy = path.join(work, `${name}-${i + 1}`);
      fs.cpSync(run, copy, { recursive: true });
      const spec = readSpec(copy);
      edit(spec.scenes.find((s) => s.id === scene));
      writeSpec(copy, spec);
      const m = record(name, await render(copy), [scene]);
      if (name === 'tour-narration' && m.durationSeconds === last.durationSeconds) invalidate(`${name}, run ${i + 1}: the total duration did not change`);
      fs.rmSync(copy, { recursive: true, force: true });
    });
  }
}

const shortCase = async () => {
  const run = shortRun('short16');
  const all = SHORT16.scenes.map((s) => s.id);
  await measured('short16', async () => record('short16', await render(run, ['--no-cache', '--force']), all));
};

const parallelCase = async () => {
  const runs = ['parallel-A', 'parallel-B'].map((n) => [n, shortRun(n)]);
  const start = os.loadavg();
  for (let i = 0; i < RUNS; i++) {
    // both settle before anything else runs, also when one fails
    const done = await Promise.allSettled(runs.map(([, run]) => render(run, ['--no-cache', '--force'])));
    for (const [k, d] of done.entries()) {
      if (d.status === 'rejected') throw d.reason;
      record(runs[k][0], d.value);
    }
  }
  loads.parallel = { start, end: os.loadavg() };
};

async function clipCases(wants) {
  const run = clipRun();
  const check = (result) => {
    if (!result.clipAudio?.length) throw new Error('the clip audio was not extracted: the case does not measure what it should');
    return result;
  };
  if (wants('clip-first')) await measured('clip-first', async () => record('clip-first', check(await render(run, ['--no-cache', '--force'])), ['intro', 'clip']));
  if (!wants('clip-nochange')) return;
  if (!wants('clip-first')) await render(run, ['--force']);
  await measured('clip-nochange', async () => record('clip-nochange', check(await render(run, ['--force'])), []));
}

// ---------------------------------------------------------------- the report

/**
 * HyperFrames picks its workers from the machine and the frames of each render, and "--quiet" hides the
 * number: render one scene of each length again, without it, and read what it says. Not timed.
 */
async function probeWorkers() {
  const engine = requireEngine();
  const lengths = new Map(); // frames -> { video, index }
  for (const [name, runs] of Object.entries(results)) {
    const video = name.startsWith('tour') ? 'tour' : name.startsWith('clip') ? 'clip' : 'short16';
    for (const [index, s] of (runs[0]?.scenes ?? []).entries()) {
      if (!lengths.has(s.frames) && fs.existsSync(path.join(work, video))) lengths.set(s.frames, { video, index });
    }
  }
  const found = [];
  for (const [frames, { video, index }] of [...lengths].sort((a, b) => a[0] - b[0])) {
    try {
      const runDir = path.join(work, video);
      const spec = quantizeSpec(readSpec(runDir));
      spec.scenes[index].duration = frames / spec.format.fps; // the voice may have stretched it
      const compDir = path.join(work, `probe-${frames}`);
      await compose({ spec, runDir, kit: KIT, engine, only: index, compDir });
      const r = spawnSync(process.execPath, [engine.hyperframes.bin, 'render', compDir, '-o', path.join(work, `probe-${frames}.mp4`), '-q', 'looks', '--fps', String(spec.format.fps), '--refuse-outside-files', '--no-browser-gpu'],
        { cwd: work, env: hyperframesEnv(engine, { HYPERFRAMES_RENDER_LOCK: 'off' }), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
      // HyperFrames logs "workerCount":N; a parallel capture also says "(N workers)"
      const out = `${r.stdout}\n${r.stderr}`;
      const said = out.match(/"workerCount":\s*(\d+)/) ?? out.match(/\((\d+) workers?\)/);
      found.push({ frames, workers: said ? Number(said[1]) : null });
    } catch (err) {
      notes.push(`workers for ${frames} frames: ${scrub(err.message).slice(0, 300)}`);
      found.push({ frames, workers: null });
    }
  }
  return found;
}

let workers = null;
function environment() {
  return {
    cpus: os.cpus().length,
    availableParallelism: os.availableParallelism(),
    totalMemoryGiB: Math.round((os.totalmem() / 2 ** 30) * 10) / 10,
    platform: `${process.platform} ${os.release()} ${process.arch}`,
    node: process.version,
    hyperframes: requireEngine().hyperframes.version,
    voice: voiceUsed,
    workersPerScene: workers,
    runsPerCase: RUNS,
  };
}

function median(values) {
  const v = [...values].sort((a, b) => a - b);
  const m = v.length >> 1;
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}
const num = (x) => x.toFixed(3);
const table = (head, rows) => [`| ${head.join(' | ')} |`, `|${head.map((_, i) => (i ? '---:' : '---')).join('|')}|`, ...rows.map((r) => `| ${r.join(' | ')} |`)].join('\n');

function report() {
  const e = environment();
  const names = Object.keys(LABELS).filter((n) => results[n]?.length);
  const total = (n) => median(results[n].map((r) => r.renderSeconds));
  const out = [
    '## aav render baseline',
    '',
    `- CPUs: ${e.cpus} (available parallelism ${e.availableParallelism}); memory: ${e.totalMemoryGiB} GiB`,
    `- Platform: ${e.platform}; Node ${e.node}; HyperFrames ${e.hyperframes}`,
    `- HyperFrames workers per scene (by frames): ${e.workersPerScene?.length ? e.workersPerScene.map((w) => `${w.frames} frames: ${w.workers ?? 'not reported'}`).join(', ') : 'not read'}`,
    `- Voice: ${e.voice ?? 'none measured'}`,
    `- Runs per case: ${RUNS}; every value is a median, in seconds`,
    '',
    '### Stages',
    '',
    table(['case', 'runs', 'total', ...STAGES, 'scenes rendered'], names.map((n) => [
      LABELS[n], results[n].length, num(total(n)), ...STAGES.map((k) => num(median(results[n].map((r) => r[k])))), median(results[n].map((r) => rendered(r).length)),
    ])),
  ];
  if (results.short16?.length) {
    out.push('', '### 16 scenes of 3 s, per scene', '', table(['scene', 'frames', 'setup', 'render'], results.short16[0].scenes.map((s, i) => [
      s.id, s.frames, num(median(results.short16.map((r) => r.scenes[i].setup))), num(median(results.short16.map((r) => r.scenes[i].render))),
    ])));
  }
  if (results['parallel-A']?.length && results.short16?.length) {
    out.push('', '### Two renders at once, compared with one alone', '', table(['render', 'total', 'times one alone'], ['short16', 'parallel-A', 'parallel-B'].map((n) => [
      n === 'short16' ? 'one alone' : LABELS[n], num(total(n)), (total(n) / total('short16')).toFixed(2),
    ])));
  }
  const load = (l) => l.map((x) => x.toFixed(2)).join(' / ');
  out.push('', '### Host load average (1 / 5 / 15 min)', '', table(['cases', 'start', 'end'], Object.entries(loads).map(([n, l]) => [n, load(l.start), load(l.end)])));
  if (notes.length) out.push('', '### Notes', '', ...notes.map((n) => `- ${n}`));
  if (failures.length) out.push('', '### Failed cases', '', ...failures.map((f) => `- ${f}`));
  return out.join('\n');
}

try {
  await group(TOUR, tourCases);
  await group(['short16'], shortCase);
  await group(['parallel'], parallelCase);
  await group(CLIP, clipCases);
  log('reading the HyperFrames workers');
  workers = await probeWorkers();
  if (args['json-out']) writeJsonOut();
  console.log(report());
} finally {
  if (!args.work) fs.rmSync(work, { recursive: true, force: true, maxRetries: 3 });
}
process.exitCode = failures.length || invalid ? 1 : 0;
