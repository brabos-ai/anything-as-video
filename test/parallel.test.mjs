import assert from 'node:assert/strict';
import { fork, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import Ajv2020 from 'ajv/dist/2020.js';
import { AAV, ROOT, aav, json, sh, tmpDir } from './helpers/run.mjs';
import { resolveEngine } from '../cli/src/lib/engine.mjs';
import { resolveFormat } from '../cli/src/lib/format.mjs';
import { loadTheme } from '../cli/src/lib/theme.mjs';
import { buildSegments, segmentDir, writeSegmentIndex } from '../cli/src/lib/segments.mjs';
import { prepareClipAudio } from '../cli/src/lib/voice.mjs';

// Two processes in the same run folder, without Chrome: the real "aav render", with HyperFrames replaced
// by test/helpers/fake-hyperframes.mjs, which can be held in the middle of a render. Needs ffmpeg.
const skip = sh('ffmpeg', ['-version']).code !== 0 && 'ffmpeg missing';
const KIT = path.join(ROOT, 'kit', '.aav');
const HELPERS = path.join(ROOT, 'test', 'helpers');

function fakeEngine() {
  const dir = tmpDir('aav-engine-');
  const pkg = path.join(dir, 'node_modules', 'hyperframes');
  fs.mkdirSync(path.join(pkg, 'bin'), { recursive: true });
  fs.writeFileSync(path.join(pkg, 'package.json'), JSON.stringify({ version: '0.0.0-test' }));
  fs.copyFileSync(path.join(HELPERS, 'fake-hyperframes.mjs'), path.join(pkg, 'bin', 'hyperframes.mjs'));
  return dir;
}

const spec = (last = 'Second') => ({
  schemaVersion: 1,
  meta: { title: 'Parallel', language: 'en-US', recipe: 'demo' },
  format: { width: 320, height: 320, fps: 24 },
  theme: 'default',
  voice: { voice: 'af_heart' },
  assets: [],
  evidence: [],
  scenes: ['First', last].map((title, i) => ({ id: `s${i + 1}`, type: 'TitleScene', duration: 1, narration: `Scene ${title} speaks.`, props: { title } })),
});

const writeSpec = (run, data) => fs.writeFileSync(path.join(run, 'video.spec.json'), JSON.stringify(data));
const env = () => ({ AAV_ENGINE_DIR: fakeEngine(), AAV_VOICE_STUB: '1', AAV_TEST_GATE: '' });
const render = (run, e, ...args) => aav(['render', run, '--force', '--quality', 'draft', ...args], { env: e });

async function waitFor(ok, what) {
  for (const end = Date.now() + 120000; !ok(); ) {
    assert.ok(Date.now() < end, `timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}

/** Starts "aav render --scene s2" and returns once it is in the middle of rendering the scene. */
async function heldPreview(t, run, e) {
  const gate = path.join(tmpDir('aav-gate-'), 'gate');
  const child = spawn(process.execPath, [AAV, 'render', run, '--force', '--quality', 'draft', '--scene', 's2'], { cwd: ROOT, env: { ...process.env, ...e, AAV_TEST_GATE: gate }, stdio: ['ignore', 'pipe', 'pipe'] });
  // a failed test must not leave the preview, or its renderer, waiting
  t.after(() => {
    fs.writeFileSync(`${gate}.go`, '');
    child.kill();
  });
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (out += d));
  const done = new Promise((resolve) => child.on('close', (code) => resolve({ code, out })));
  await waitFor(() => fs.existsSync(`${gate}.ready`) || child.exitCode !== null, 'the preview to start rendering');
  assert.equal(child.exitCode, null, out);
  return { child, done, renderer: Number(fs.readFileSync(`${gate}.ready`, 'utf8')), release: () => fs.writeFileSync(`${gate}.go`, '') };
}

const temporaries = (run) => fs.readdirSync(run, { recursive: true }).map(String).filter((f) => /(^|[\\/])work-|\.partial-/.test(f));

test('a full render that finishes while a --scene preview runs does not break it', { skip, timeout: 600000 }, async (t) => {
  const run = tmpDir('aav-par-');
  const e = env();
  writeSpec(run, spec());
  let r = render(run, e);
  assert.equal(r.code, 0, r.out);

  writeSpec(run, spec('Changed')); // the preview loads this one
  const preview = await heldPreview(t, run, e);
  let removed;
  try {
    const held = temporaries(run);
    assert.ok(held.length, 'the preview has temporary files');
    writeSpec(run, spec()); // and the full render has every scene cached
    r = render(run, e);
    assert.equal(r.code, 0, r.out);
    assert.match(r.stdout, /scenes rendered: none/);
    removed = held.filter((f) => !fs.existsSync(path.join(run, f)));
  } finally {
    preview.release();
  }
  const p = await preview.done;
  assert.equal(p.code, 0, p.out);
  assert.deepEqual(removed, [], 'files of the running preview were removed');
  assert.ok(fs.statSync(path.join(run, 'preview', 's2.mp4')).size > 0);
  assert.ok(fs.statSync(path.join(run, 'video.mp4')).size > 0);
  assert.deepEqual(temporaries(run), []);
  assert.equal(fs.existsSync(path.join(run, 'audio', 'preview.wav')), false);
});

test('the next render cleans what a killed render left behind', { skip, timeout: 600000 }, async (t) => {
  const run = tmpDir('aav-dead-');
  const e = env();
  writeSpec(run, spec('Changed'));
  const preview = await heldPreview(t, run, e);
  preview.child.kill('SIGKILL');
  await preview.done;
  preview.release(); // the renderer it leaves behind (Linux) ends
  await waitFor(() => {
    try {
      process.kill(preview.renderer, 0);
      return false;
    } catch {
      return true;
    }
  }, 'the orphan renderer to end');
  // what a kill during the join or the voice would also leave
  const dead = preview.child.pid;
  const dir = segmentDir(run, resolveFormat(spec().format, KIT).name);
  for (const f of [path.join(dir, `concat.partial-${dead}.txt`), path.join(dir, `progress.partial-${dead}.ppm`), path.join(dir, `old.partial-${dead}.mp4`),
    path.join(run, `video.partial-${dead}.mp4`), path.join(run, 'audio', `job.partial-${dead}.json`)]) fs.writeFileSync(f, 'x');
  assert.ok(temporaries(run).some((f) => f.endsWith(`work-${dead}`)), 'the killed preview left its work folder');

  writeSpec(run, spec());
  const r = render(run, e);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(temporaries(run), []);
});

test('segments a running preview is using survive the cleanup of another render', { skip, timeout: 600000 }, async (t) => {
  const run = tmpDir('aav-hold-');
  const format = resolveFormat(spec().format, KIT);
  const one = spec();
  delete one.voice;
  const renderScene = async (_c, out, want) => {
    const r = sh('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=s=${want.width}x${want.height}:r=24`, '-frames:v', String(want.frames), '-c:v', 'libx264', '-preset', 'ultrafast', '-bf', '0', '-pix_fmt', 'yuv420p', out]);
    assert.equal(r.code, 0, r.out);
  };
  const build = { spec: one, runDir: run, kit: KIT, engine: resolveEngine(), format, only: 1 };
  await buildSegments({ ...build, renderScene });

  const out = path.join(run, 'preview.mp4');
  const args = path.join(tmpDir('aav-args-'), 'args.json');
  fs.writeFileSync(args, JSON.stringify({ build, join: { out, theme: loadTheme(KIT), width: 320, height: 320, fps: 24 } }));
  const child = fork(path.join(HELPERS, 'hold-render.mjs'), [args], { stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
  t.after(() => child.kill());
  const exited = new Promise((resolve) => child.on('exit', resolve));
  const file = await new Promise((resolve, reject) => {
    child.once('message', (m) => resolve(m.built));
    child.once('exit', (code) => reject(new Error(`the preview ended early (${code})`)));
  });
  // another render, whose video does not have this scene, finishes now
  const other = await buildSegments({ ...build, only: 0, renderScene });
  const finish = () => writeSegmentIndex({ runDir: run, formatName: format.name, segments: other, fps: 24, width: 320, height: 320 });
  finish();
  assert.ok(fs.existsSync(file), 'the segment in use was removed');
  child.send('join');
  assert.equal(await exited, 0);
  assert.ok(fs.statSync(out).size > 0);
  // once the preview is gone, its segment is an unused one again
  finish();
  assert.equal(fs.existsSync(file), false);
  assert.deepEqual(temporaries(run), []);
});

test('a preview cuts the clip audio into its own file', { skip, timeout: 120000 }, () => {
  const run = tmpDir('aav-clip-');
  fs.mkdirSync(path.join(run, 'audio'), { recursive: true });
  const made = spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=d=2', path.join(run, 'clip.wav')]);
  assert.equal(made.status, 0);
  const s = { assets: [{ id: 'm', path: 'clip.wav' }], scenes: [{ id: 'c', type: 'MediaClipScene', duration: 1, props: { media: 'm' } }] };
  fs.writeFileSync(path.join(run, 'audio', 'clip-c.wav'), 'the one a full render is reading');
  const [clip] = prepareClipAudio({ spec: s, runDir: run, temporary: true });
  assert.equal(path.basename(clip.file), `clip-c.partial-${process.pid}.wav`);
  assert.equal(fs.readFileSync(path.join(run, 'audio', 'clip-c.wav'), 'utf8'), 'the one a full render is reading');
});

// ---------------------------------------------------------------- times of qa and review after a render with voice

const qa = (run, e, ...args) => json(aav(['qa', run, '--json', ...args], { env: e }));
const rendered = (run, e) => {
  const r = render(run, e);
  assert.equal(r.code, 0, r.out);
  return JSON.parse(fs.readFileSync(path.join(run, 'result.json'), 'utf8'));
};

test('aav qa warns with the durations of the render, and with the estimate without one', { skip, timeout: 600000 }, () => {
  const run = tmpDir('aav-times-');
  const e = env();
  writeSpec(run, spec());
  const before = qa(run, e, '--spec-only').direction.warnings;
  rendered(run, e);
  writeSpec(run, spec('Changed to a much longer sentence that takes far more time to say'));
  // the render on disk is of the older spec: its times do not count
  const stale = qa(run, e, '--spec-only').direction;
  assert.equal(stale.totalSeconds, 2);
  const result = rendered(run, e);
  const after = qa(run, e).direction;
  assert.ok(Math.abs(after.totalSeconds - result.durationSeconds) < 0.01, `${after.totalSeconds} / ${result.durationSeconds}`);
  assert.deepEqual(after.warnings, result.warnings);
  assert.notDeepEqual(after.warnings, before);
  // no video: the estimate again
  fs.rmSync(path.join(run, 'video.mp4'));
  assert.equal(qa(run, e, '--spec-only').direction.totalSeconds, 2);
});

test('review.md shows splice times with 2 decimals, and the frame stays the exact one', { skip, timeout: 600000 }, () => {
  const run = tmpDir('aav-times-');
  const e = env();
  writeSpec(run, spec());
  rendered(run, e);
  writeSpec(run, spec('Changed'));
  rendered(run, e);
  const r = aav(['review', run, '--no-scan'], { env: e });
  assert.equal(r.code, 0, r.out);
  const md = fs.readFileSync(path.join(run, 'review', 'review.md'), 'utf8');
  assert.match(md, /## Partial render/);
  assert.deepEqual(md.match(/\d+\.\d{3,}s/g), null);
  const review = JSON.parse(fs.readFileSync(path.join(run, 'review', 'review.json'), 'utf8'));
  const { fps, splices } = review.incremental;
  const [before, after] = review.frames.filter((f) => f.splice);
  assert.equal(before.t, (splices[0].frame - 1 - 0.4) / fps);
  assert.equal(after.t, (splices[0].frame - 0.4) / fps);
  assert.equal(after.sceneTime, 0);
  assert.doesNotMatch(md, /\+-/);
  assert.ok(fs.existsSync(path.join(run, before.file)));
});

test('aav qa drops the estimated "until" warning once the video has a voice', { skip, timeout: 600000 }, () => {
  const run = tmpDir('aav-times-');
  const e = env();
  const png = sh('ffmpeg', ['-v', 'error', '-nostdin', '-y', '-f', 'lavfi', '-i', 'color=c=navy:s=320x320', '-frames:v', '1', path.join(run, 'screen.png')]);
  assert.equal(png.code, 0, png.out);
  // the estimate puts "botão" after 5.1s; the voice says it before
  writeSpec(run, {
    ...spec(),
    meta: { title: 'Until', language: 'pt-BR', recipe: 'demo' },
    voice: { voice: 'pf_dora' },
    assets: [{ id: 'screen', path: 'screen.png', provenance: 'generated', width: 320, height: 320 }],
    scenes: [{ id: 'demo', type: 'UIDemoScene', duration: 5, simulated: true, narration: 'Primeiro você digita o seu e-mail no campo azul. Depois clica no botão verde para salvar.', props: { media: 'screen', highlights: [{ at: { word: 'botão' }, until: 5.1, box: { x: 10, y: 10, w: 100, h: 60 } }] } }],
  });
  const validate = () => aav(['spec', 'validate', run], { env: e }).out;
  assert.match(validate(), /warning .*estimated/);
  assert.match(aav(['qa', run, '--spec-only'], { env: e }).out, /estimated times/);
  rendered(run, e);
  const r = aav(['qa', run], { env: e });
  assert.match(r.out, /ok duration/);
  assert.doesNotMatch(r.out, /estimated times/);
  assert.equal(qa(run, e).direction.ok, true);
  assert.match(validate(), /warning .*estimated/);
});

/** A run with one scene for each warning that depends on how long the scene lasts, all with a long narration. */
function mediaRun() {
  const run = tmpDir('aav-media-');
  for (const seconds of [6, 12]) {
    const r = sh('ffmpeg', ['-v', 'error', '-nostdin', '-y', '-f', 'lavfi', '-i', 'color=c=navy:s=320x320:r=24', '-t', String(seconds), '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', path.join(run, `${seconds}s.mp4`)]);
    assert.equal(r.code, 0, r.out);
  }
  const asset = (seconds) => ({ id: `v${seconds}`, path: `${seconds}s.mp4`, provenance: 'generated', width: 320, height: 320, duration: seconds, hasAudio: false });
  const narration = 'This narration is long enough to stretch the scene far past the few seconds that the spec gives to it, so the video that exists is not the one that was planned.';
  const scene = (id, type, duration, props) => ({ id, type, duration, narration, simulated: true, props });
  const data = {
    ...spec(),
    assets: [asset(6), asset(12)],
    scenes: [
      scene('pause', 'MediaScene', 3, { media: 'v12', pauseAt: 4 }),
      // anchored past the end of the scene as written: judged by the word's real time, not the estimated one
      scene('word', 'MediaScene', 3, { media: 'v12', pauseAt: { word: 'planned' } }),
      scene('cut', 'MediaClipScene', 3, { media: 'v12', mediaEnd: 5, audio: 'muted' }),
      scene('short', 'UIDemoScene', 4, { media: 'v6' }),
    ],
  };
  writeSpec(run, data);
  return { run, data };
}

const PLANNED = ['media-pause pause', 'media-cut cut'];
const mediaWarnings = (run, e, data) => qa(run, e, '--spec-only').schema.warnings
  .filter((w) => /^media-(short|cut|pause)$/.test(w.code))
  .map((w) => `${w.code} ${data.scenes[Number(w.path.split('/')[2])].id}`);

test('aav qa judges media-short, media-cut and media-pause by the scenes of the render', { skip, timeout: 600000 }, () => {
  const { run, data } = mediaRun();
  const e = env();
  const validate = () => aav(['spec', 'validate', run, '--json'], { env: e }).stdout;
  const planned = validate();
  assert.deepEqual(mediaWarnings(run, e, data), PLANNED, 'no video yet');
  rendered(run, e);
  assert.deepEqual(mediaWarnings(run, e, data), ['media-short short']);
  const full = aav(['qa', run], { env: e }).out;
  assert.match(full, /past the end of the recording/);
  assert.doesNotMatch(full, /never stops|end of the clip is left out/);
  assert.equal(validate(), planned, 'spec validate does not read the render');

  // a timeline without specHash (an older render) cannot be matched to the spec: the spec's durations
  const file = path.join(run, 'audio', 'timeline.json');
  const timeline = fs.readFileSync(file, 'utf8');
  const { specHash: _, ...old } = JSON.parse(timeline);
  fs.writeFileSync(file, JSON.stringify(old));
  assert.deepEqual(mediaWarnings(run, e, data), PLANNED, 'no specHash');
  fs.writeFileSync(file, timeline);

  writeSpec(run, { ...data, meta: { ...data.meta, title: 'Changed' } });
  assert.deepEqual(mediaWarnings(run, e, data), PLANNED, 'spec changed after the render');
  writeSpec(run, data);
  fs.rmSync(path.join(run, 'video.mp4'));
  assert.deepEqual(mediaWarnings(run, e, data), PLANNED, 'video removed');
});

// ---------------------------------------------------------------- result.json timings

const STAGES = ['compose', 'sceneSetup', 'sceneRender', 'join', 'textFit', 'backgroundContrast', 'qa'];
const validResult = new Ajv2020({ allErrors: true, strict: false }).compile(JSON.parse(fs.readFileSync(path.join(KIT, 'schemas', 'result.schema.json'), 'utf8')));

/** result.json fits the schema, lists every scene in spec order and its stages add up to renderSeconds. */
function checkTimings(result, formats, ids) {
  assert.ok(validResult(result), JSON.stringify(validResult.errors));
  const { timings, renderSeconds } = result;
  assert.deepEqual(Object.keys(timings), ['plan', 'voice', 'audio', 'formats']);
  assert.deepEqual(timings.formats.map((f) => f.name), formats);
  let sum = timings.plan + timings.voice + timings.audio;
  for (const f of timings.formats) {
    assert.deepEqual(Object.keys(f), ['name', ...STAGES, 'scenes']);
    assert.deepEqual(f.scenes.map((s) => s.id), ids);
    for (const s of f.scenes) {
      assert.deepEqual(Object.keys(s), ['id', 'frames', 'rendered', 'setup', 'render']);
      assert.ok(Number.isInteger(s.frames) && s.frames > 0);
      assert.ok(s.setup > 0, `setup of ${s.id}`);
      assert.equal(s.render > 0, s.rendered, `render of ${s.id}`);
    }
    // the scenes add up to their stages (each value is rounded to the millisecond)
    const of = (k) => f.scenes.reduce((n, s) => n + s[k], 0);
    assert.ok(Math.abs(of('render') - f.sceneRender) < 0.01, `${of('render')} / ${f.sceneRender}`);
    assert.ok(of('setup') < f.sceneSetup + 0.01, `${of('setup')} / ${f.sceneSetup}`);
    for (const k of STAGES) sum += f[k];
  }
  assert.ok(Math.abs(renderSeconds - sum) <= Math.max(1, renderSeconds * 0.05), `stages add up to ${sum}s, renderSeconds is ${renderSeconds}s`);
}

test('result.json times every stage and scene of a render, and a --scene preview leaves it alone', { skip, timeout: 600000 }, () => {
  const run = tmpDir('aav-timing-');
  const e = env();
  writeSpec(run, spec());
  const first = rendered(run, e);
  const size = first.format.name;
  checkTimings(first, [size], ['s1', 's2']);
  const [format] = first.timings.formats;
  assert.ok(first.timings.voice > 0 && first.timings.audio > 0);
  assert.ok(format.sceneRender > 0);
  assert.deepEqual(format.scenes.map((s) => s.rendered), [true, true]);

  const again = rendered(run, e);
  checkTimings(again, [size], ['s1', 's2']);
  const [reused] = again.timings.formats;
  assert.equal(reused.sceneRender, 0);
  assert.ok(reused.sceneSetup > 0);
  assert.deepEqual(reused.scenes.map((s) => [s.rendered, s.render]), [[false, 0], [false, 0]]);

  writeSpec(run, spec('Changed'));
  const before = fs.readFileSync(path.join(run, 'result.json'), 'utf8');
  const preview = json(render(run, e, '--scene', 's2', '--json'));
  assert.equal(preview.status, 'done');
  assert.equal(preview.timings, undefined);
  assert.equal(fs.readFileSync(path.join(run, 'result.json'), 'utf8'), before);
});

test('result.json times each size, with plan, voice and audio once', { skip, timeout: 600000 }, () => {
  const run = tmpDir('aav-timing-');
  const e = env();
  writeSpec(run, spec());
  const r = render(run, e, '--formats', '320x320,480x320');
  assert.equal(r.code, 0, r.out);
  const result = JSON.parse(fs.readFileSync(path.join(run, 'result.json'), 'utf8'));
  assert.equal(result.formats.length, 2);
  checkTimings(result, result.formats.map((f) => f.name), ['s1', 's2']);
  for (const f of result.formats) assert.equal(f.timings, undefined);
});

test('result.json times the background contrast apart from text-fit', { skip, timeout: 600000 }, () => {
  const e = env();
  const stages = (data) => {
    const run = tmpDir('aav-timing-');
    writeSpec(run, data);
    const result = rendered(run, e);
    checkTimings(result, [result.format.name], ['s1', 's2']);
    return result.timings.formats[0];
  };
  const plain = stages(spec());
  assert.equal(plain.backgroundContrast, 0);
  const behind = stages({ ...spec(), background: { css: ':root{background:var(--bg)}' } });
  // without a Chrome the check only finds out it has none, and that time is its own
  assert.ok(behind.backgroundContrast > 0, JSON.stringify(behind));
  assert.ok(behind.textFit > 0);
});
