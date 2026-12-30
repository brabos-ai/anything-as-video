import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { ROOT, hasEngine, sh, tmpDir } from './helpers/run.mjs';
import { resolveEngine } from '../cli/src/lib/engine.mjs';
import { resolveFormat } from '../cli/src/lib/format.mjs';
import { loadTheme } from '../cli/src/lib/theme.mjs';
import { quantizeSpec, sceneFrames } from '../cli/src/lib/timing.mjs';
import { mixNarration, prepareNarration } from '../cli/src/lib/voice.mjs';
import { buildSegments, joinSegments, readSegmentIndex, sceneLists, segmentDir, writeSegmentIndex } from '../cli/src/lib/segments.mjs';
import { syncChecks } from '../cli/src/lib/sync-qa.mjs';

// The incremental render without Chrome: the compositions (and so the segment keys) are the real ones,
// HyperFrames is replaced by FFmpeg test patterns. Needs ffmpeg and the engine's node_modules.
const skip = !hasEngine() && 'ffmpeg or render dependencies missing';
const KIT = path.join(ROOT, 'kit', '.aav');

test('every scene lasts a whole number of frames, without drift over many scenes', () => {
  for (const fps of [24, 25, 30, 60]) {
    const spec = quantizeSpec({ format: { fps }, scenes: Array.from({ length: 40 }, () => ({ duration: 2.35 })) });
    const each = sceneFrames(2.35, fps);
    for (const s of spec.scenes) assert.equal(s.duration * fps, each);
    assert.equal(Math.round(spec.scenes.reduce((n, s) => n + s.duration, 0) * fps * 1e6) / 1e6, 40 * each);
    assert.deepEqual(quantizeSpec(spec), spec);
  }
  assert.equal(sceneFrames(0.001, 30), 1);
});

const layout = (lintColor) => ({
  kind: 'graph',
  version: 1,
  fontSize: 20,
  nodes: [
    { id: 'plan', label: 'Plan', shape: 'rect', x: 100, y: 100, w: 160, h: 60 },
    { id: 'lint', label: 'Lint', shape: 'rect', x: 400, y: 100, w: 160, h: 60, ...(lintColor ? { color: lintColor } : {}) },
  ],
  edges: [{ id: 'e1', from: 'plan', to: 'lint', points: [[180, 100], [320, 100]], arrowEnd: true }],
});

function baseSpec() {
  const title = (id, extra = {}) => ({ id, type: 'TitleScene', duration: 1, narration: `Scene ${id} speaks.`, props: { title: `Title ${id}` }, ...extra });
  return {
    schemaVersion: 1,
    meta: { title: 'Segments', language: 'en-US', recipe: 'demo' },
    format: { width: 320, height: 320, fps: 24 },
    theme: 'default',
    assets: [{ id: 'board', path: 'assets/board.sketch.json', provenance: 'generated' }, { id: 'logo', path: 'assets/logo.svg', provenance: 'user' }],
    evidence: [],
    scenes: [
      title('a', { props: { title: 'Title a', logo: 'logo' } }),
      { id: 'map', type: 'GraphScene', duration: 2, narration: 'The plan goes to the lint.', props: { title: 'Board', layout: 'board', steps: [{ focus: 'plan', at: 0.6 }] } },
      title('inside', { detailOf: { scene: 'map', node: 'lint' } }),
      title('d'),
      title('e'),
    ],
  };
}

const writeAsset = (run, name, text) => {
  fs.mkdirSync(path.join(run, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(run, 'assets', name), text);
};

function newRun() {
  const run = tmpDir('aav-seg-');
  writeAsset(run, 'board.sketch.json', JSON.stringify(layout()));
  writeAsset(run, 'logo.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>');
  return run;
}

function fakeRender(fps, { frames = null, pattern = () => null } = {}) {
  return async (_compDir, out, want) => {
    const src = pattern(want) ?? `color=c=0x203040:s=${want.width}x${want.height}:r=${fps}`;
    const r = sh('ffmpeg', ['-v', 'error', '-nostdin', '-y', '-f', 'lavfi', '-i', src, '-frames:v', String(frames ?? want.frames), '-c:v', 'libx264', '-preset', 'ultrafast', '-bf', '0', '-pix_fmt', 'yuv420p', out]);
    assert.equal(r.code, 0, r.out);
  };
}

function build(spec, run, opts = {}) {
  const kit = opts.kit ?? KIT;
  const engine = opts.engine ?? resolveEngine();
  const q = quantizeSpec(spec);
  return buildSegments({ spec: q, runDir: run, kit, engine, format: resolveFormat(q.format, kit), renderScene: fakeRender(q.format.fps), ...opts });
}

test('only the scenes whose picture changed are rendered again', { skip, timeout: 300000 }, async () => {
  const run = newRun();
  const spec = baseSpec();
  const ids = (s) => s.scenes.map((x) => x.id);
  const rendered = async (s, opts) => sceneLists(await build(s, run, opts)).rendered;
  const edit = (fn) => {
    const s = structuredClone(spec);
    fn(s);
    return s;
  };

  assert.deepEqual(await rendered(spec), ids(spec), 'first render');
  assert.deepEqual(await rendered(spec), [], 'nothing changed');
  assert.deepEqual(await rendered(edit((s) => (s.meta.title = 'Another video title'))), []);
  assert.deepEqual(await rendered(edit((s) => (s.scenes[3].props.title = 'New text'))), ['d']);
  assert.deepEqual(await rendered(edit((s) => (s.scenes[4].narration = 'Another line, a longer one.'))), ['e']);
  assert.deepEqual(await rendered(edit((s) => (s.scenes[3].duration = 2.35))), ['d']);

  // insert, remove and reorder: position is not part of the key
  assert.deepEqual(await rendered(edit((s) => s.scenes.splice(3, 0, { id: 'new', type: 'TitleScene', duration: 1, props: { title: 'Inserted' } }))), ['new']);
  assert.deepEqual(await rendered(edit((s) => s.scenes.splice(3, 1))), []);
  assert.deepEqual(await rendered(edit((s) => s.scenes.push(s.scenes.splice(3, 1)[0]))), []);
  assert.deepEqual(await rendered(edit((s) => s.scenes.unshift(s.scenes.pop()))), []);

  // the node color changes the portal of the neighbor scene too
  writeAsset(run, 'board.sketch.json', JSON.stringify(layout('red')));
  assert.deepEqual(await rendered(spec), ['map', 'inside']);
  writeAsset(run, 'board.sketch.json', JSON.stringify(layout()));
  await build(spec, run);

  writeAsset(run, 'logo.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"/>');
  assert.deepEqual(await rendered(spec), ['a'], 'asset content');

  assert.deepEqual(await rendered(edit((s) => (s.captions = { style: 'karaoke' }))), ids(spec), 'caption style');
  assert.deepEqual(await rendered(edit((s) => (s.format.fps = 30))), ids(spec), 'fps');
  assert.deepEqual(await rendered(edit((s) => (s.format.height = 400))), ids(spec), 'size');
  await build(spec, run);
  assert.deepEqual(await rendered(spec, { quality: 'delivery' }), ids(spec), 'quality');
  await build(spec, run);

  const kit = path.join(tmpDir('aav-kit-'), '.aav');
  fs.cpSync(KIT, kit, { recursive: true });
  assert.deepEqual(await rendered(spec, { kit }), [], 'the same kit elsewhere');
  fs.writeFileSync(path.join(kit, 'manifest.json'), JSON.stringify({ version: '9.9.9' }));
  assert.deepEqual(await rendered(spec, { kit }), ids(spec), 'kit version');
  const theme = JSON.parse(fs.readFileSync(path.join(kit, 'themes', 'default.json'), 'utf8'));
  theme.colors.ink = '#FF0000';
  fs.writeFileSync(path.join(kit, 'themes', 'default.json'), JSON.stringify(theme));
  assert.deepEqual(await rendered(spec, { kit }), ids(spec), 'theme');
  const engine = resolveEngine();
  assert.deepEqual(await rendered(spec, { kit, engine: { ...engine, hyperframes: { ...engine.hyperframes, version: '0.0.0' } } }), ids(spec), 'HyperFrames version');

  await build(spec, run);
  assert.deepEqual(await rendered(spec, { noCache: true }), ids(spec), '--no-cache');
});

test('an interrupted or incomplete render never leaves a segment that counts', { skip, timeout: 300000 }, async () => {
  const run = newRun();
  const spec = baseSpec();
  spec.scenes = [spec.scenes[3]];
  const dir = segmentDir(run, resolveFormat(spec.format, KIT).name);
  const killed = async (_c, out) => {
    fs.writeFileSync(out, 'half a video');
    throw new Error('killed');
  };
  await assert.rejects(build(spec, run, { renderScene: killed }), /killed/);
  assert.deepEqual(fs.readdirSync(dir), []);
  await assert.rejects(build(spec, run, { renderScene: fakeRender(24, { frames: 5 }) }), /incomplete/);
  assert.deepEqual(fs.readdirSync(dir), []);
  const [first] = await build(spec, run);
  // a damaged file under the final name is rendered again
  fs.truncateSync(first.file, Math.floor(fs.statSync(first.file).size / 2));
  const [again] = await build(spec, run);
  assert.equal(again.rendered, true);
  // and the index drops what the video no longer uses
  const gone = spawnSync(process.execPath, ['-e', '']).pid;
  fs.writeFileSync(path.join(dir, `old.partial-${gone}.mp4`), 'x');
  writeSegmentIndex({ runDir: run, formatName: path.basename(dir), segments: [again], fps: 24, width: 320, height: 320 });
  assert.deepEqual(fs.readdirSync(dir).sort(), [path.basename(again.file), 'index.json'].sort());
});

test('join keeps every frame and QA catches a shifted scene or speech', { skip, timeout: 600000 }, async () => {
  const fps = 24;
  const run = tmpDir('aav-join-');
  fs.mkdirSync(path.join(run, 'logs'), { recursive: true });
  const format = resolveFormat({ width: 320, height: 320 }, KIT);
  const given = {
    schemaVersion: 1,
    meta: { title: 'Join', language: 'en-US', recipe: 'demo' },
    format: { width: 320, height: 320, fps },
    voice: { voice: 'af_heart' },
    assets: [],
    scenes: Array.from({ length: 12 }, (_, i) => ({ id: `s${i + 1}`, type: 'TitleScene', duration: 2.35, narration: 'Scene speaks.', props: { title: `Number ${i + 1}` } })),
  };
  process.env.AAV_VOICE_STUB = '1';
  let voice;
  try {
    voice = prepareNarration({ spec: given, runDir: run, kit: KIT });
  } finally {
    delete process.env.AAV_VOICE_STUB;
  }
  const spec = voice.spec;
  const each = sceneFrames(2.35, fps);
  const total = 12 * each;
  voice.timeline.forEach((s, i) => assert.equal(s.start, (i * each) / fps, 'timeline without drift'));
  let n = 0;
  const segments = await build(spec, run, { format, renderScene: fakeRender(fps, { pattern: (w) => `testsrc2=s=${w.width}x${w.height}:r=${fps},drawbox=x=${(n % 6) * 45}:y=${Math.floor(n++ / 6) * 90 + 20}:w=60:h=60:color=white:t=fill` }) });
  const wav = mixNarration({ timeline: voice.timeline, duration: total / fps, runDir: run, out: path.join(run, 'audio', 'narration.wav') });
  const video = path.join(run, 'video.mp4');
  await joinSegments({ segments, out: video, wav, theme: loadTheme(KIT), width: 320, height: 320, fps });
  writeSegmentIndex({ runDir: run, formatName: format.name, segments, fps, width: 320, height: 320 });
  assert.equal(readSegmentIndex(run, format.name).scenes.length, 12);

  const probe = (file) => JSON.parse(sh('ffprobe', ['-v', 'error', '-count_packets', '-show_entries', 'stream=codec_type,nb_read_packets,duration', '-of', 'json', file]).stdout).streams;
  const [v, a] = probe(video);
  assert.equal(Number(v.nb_read_packets), total);
  assert.ok(Math.abs(Number(v.duration) - total / fps) < 0.001);
  assert.ok(Math.abs(Number(a.duration) - total / fps) < 0.05);

  // the progress bar: empty at the start, half way across in the middle of the video
  const pixel = (frame, x) => {
    const png = path.join(run, 'px.gray');
    assert.equal(sh('ffmpeg', ['-v', 'error', '-y', '-i', video, '-vf', `select=eq(n\\,${frame}),crop=2:2:${x}:318,format=gray`, '-frames:v', '1', '-f', 'rawvideo', png]).code, 0);
    return fs.readFileSync(png)[0];
  };
  assert.ok(pixel(total / 2, 150) > 120 && pixel(total / 2, 300) !== pixel(total / 2, 150), 'bar drawn up to the middle');
  assert.ok(pixel(total - 1, 310) > 120, 'bar full at the end');

  const checks = (file) => {
    const out = {};
    syncChecks({ video: file, runDir: run, formatName: format.name, add: (id, ok, detail) => (out[id] = { ok, detail }) });
    return out;
  };
  const good = checks(video);
  assert.ok(good['scene-boundaries'].ok, good['scene-boundaries'].detail);
  assert.ok(good['speech-sync'].ok, good['speech-sync'].detail);
  assert.match(good['speech-sync'].detail, /12 scenes/);

  // audio 0.3 s late from the middle on, same total length
  const mid = (6 * each) / fps;
  const late = path.join(run, 'late.mp4');
  let r = sh('ffmpeg', ['-v', 'error', '-y', '-i', video, '-filter_complex', `[0:a]asplit[x][y];[x]atrim=0:${mid},asetpts=N/SR/TB[h];[y]atrim=${mid},asetpts=N/SR/TB,adelay=300:all=1[t];[h][t]concat=n=2:v=0:a=1,atrim=0:${total / fps}[a]`, '-map', '0:v', '-map', '[a]', '-c:v', 'copy', '-c:a', 'aac', late]);
  assert.equal(r.code, 0, r.out);
  const shifted = checks(late);
  assert.ok(Math.abs(Number(probe(late)[1].duration) - total / fps) < 0.05);
  assert.ok(shifted['scene-boundaries'].ok);
  assert.equal(shifted['speech-sync'].ok, false);
  assert.match(shifted['speech-sync'].detail, /scene s7: speech starts 0\.30s late/);
  assert.doesNotMatch(shifted['speech-sync'].detail, /scene s6:/);

  // frames held before scene 4: one frame is tolerated, three are not
  const held = (extra) => {
    const out = path.join(run, `held-${extra}.mp4`);
    const res = sh('ffmpeg', ['-v', 'error', '-y', '-i', video, '-vf', `loop=loop=${extra}:size=1:start=${3 * each - 1},setpts=N/(${fps}*TB)`, '-c:v', 'libx264', '-preset', 'ultrafast', '-bf', '0', '-an', out]);
    assert.equal(res.code, 0, res.out);
    return checks(out)['scene-boundaries'];
  };
  assert.ok(held(1).ok, held(1).detail);
  const three = held(3);
  assert.equal(three.ok, false);
  assert.match(three.detail, /scene s4 starts 3 frames late/);
  assert.doesNotMatch(three.detail, /scene s3 /);
});
