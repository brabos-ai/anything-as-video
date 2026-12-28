import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { ROOT, aav, hasEngine, json, sh, tmpDir } from './helpers/run.mjs';
import { schemaValidator } from '../cli/src/lib/spec.mjs';

// End to end with the real renderer and the test voice. Takes several minutes. Skip with AAV_SKIP_E2E=1.
const skip = process.env.AAV_SKIP_E2E === '1' ? 'AAV_SKIP_E2E=1' : !hasEngine() ? 'render dependencies missing' : false;
const env = { AAV_VOICE_STUB: '1' };
const canIsolate = () => sh('unshare', ['-r', '-n', 'true']).code === 0 || sh('unshare', ['-n', 'true']).code === 0;
const FPS = 24;
const EACH = 56; // round(2.35 s * 24 fps)
// Lowest PSNR accepted for any frame. These are draft renders: the fast zoom into a hatched board node varies to about
// 36 dB between two renders of the same scene (compression and rasterizing). Content at the wrong time gives under 30.
const MIN_PSNR_SAME = 35; // partial render against a full render of the same spec
const MIN_PSNR_MONOLITHIC = 30; // against HyperFrames rendering the whole composition at once (34 dB measured)

const words = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'];

function makeRun() {
  const run = tmpDir('aav-inc-');
  fs.mkdirSync(path.join(run, 'assets'), { recursive: true });
  const r = sh('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `testsrc2=s=640x360:r=${FPS}`, '-f', 'lavfi', '-i', 'sine=frequency=440', '-t', '4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', path.join(run, 'assets', 'clip.mp4')]);
  assert.equal(r.code, 0, r.out);
  fs.writeFileSync(path.join(run, 'assets', 'board.sketch.json'), JSON.stringify({
    kind: 'graph',
    version: 1,
    fontSize: 20,
    nodes: [
      { id: 'plan', label: 'Plan', shape: 'rect', x: 100, y: 100, w: 160, h: 60 },
      { id: 'lint', label: 'Lint', shape: 'rect', x: 400, y: 100, w: 160, h: 60 },
    ],
    edges: [{ id: 'e1', from: 'plan', to: 'lint', points: [[180, 100], [320, 100]], arrowEnd: true }],
  }));
  const title = (id, n, extra = {}) => ({ id, type: 'TitleScene', duration: 2.35, narration: `Step ${words[n]}.`, props: { title: `Step ${words[n]}` }, ...extra });
  const spec = {
    schemaVersion: 1,
    meta: { title: 'Incremental', language: 'en-US', recipe: 'demo' },
    format: { width: 640, height: 360, fps: FPS },
    theme: 'default',
    voice: { voice: 'af_heart' },
    assets: [
      { id: 'clip', path: 'assets/clip.mp4', provenance: 'user', duration: 4, width: 640, height: 360, hasAudio: true },
      { id: 'board', path: 'assets/board.sketch.json', provenance: 'generated' },
    ],
    evidence: [],
    scenes: [
      title('s1', 0),
      { id: 'map', type: 'GraphScene', duration: 2.35, narration: 'The board.', props: { title: 'Board', layout: 'board', steps: [{ focus: 'plan', at: 0.6 }] } },
      title('inside', 1, { detailOf: { scene: 'map', node: 'lint' } }),
      title('s3', 2, { transitionIn: 'fade' }),
      title('s4', 3),
      { id: 'quote', type: 'MediaClipScene', duration: 2.35, props: { media: 'clip', audio: 'original' } },
      title('s5', 4),
      title('s6', 5),
      title('s7', 6),
      title('s8', 7),
    ],
  };
  save(run, spec);
  return { run, spec };
}

const save = (run, spec) => fs.writeFileSync(path.join(run, 'video.spec.json'), JSON.stringify(spec, null, 2));

function render(run, args = []) {
  const r = aav(['render', run, '--quality', 'draft', '--force', '--json', ...args], { env, timeout: 900000 });
  const res = json(r);
  assert.ok(res.status === 'done' || res.step === 'qa', r.out);
  return res;
}

/** Every QA check but the direction rules (the short test spec is rendered with --force). */
function assertQa(res) {
  const report = JSON.parse(fs.readFileSync(res.qaReport, 'utf8'));
  const bad = report.checks.filter((c) => !c.ok && c.level === 'error' && c.id !== 'direction');
  assert.deepEqual(bad, []);
  for (const id of ['scene-boundaries', 'speech-sync']) assert.equal(report.checks.find((c) => c.id === id)?.ok, true, id);
}

const frameCount = (file) => Number(JSON.parse(sh('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-count_packets', '-show_entries', 'stream=nb_read_packets', '-of', 'json', file]).stdout).streams[0].nb_read_packets);
const duration = (file) => Number(sh('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]).stdout);

/** Lowest PSNR of any frame, per scene (scenes of `frames` frames each). */
function psnrByScene(a, b, frames) {
  const log = path.join(tmpDir('aav-psnr-'), 'psnr.log');
  const r = sh('ffmpeg', ['-v', 'error', '-i', a, '-i', b, '-lavfi', `psnr=stats_file=${path.basename(log)}`, '-f', 'null', '-'], { cwd: path.dirname(log) });
  assert.equal(r.code, 0, r.out);
  const values = fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => l.match(/psnr_avg:(\S+)/)[1]).map((x) => (x === 'inf' ? 100 : Number(x)));
  let at = 0;
  return frames.map((n) => Math.min(...values.slice(at, (at += n))));
}

test('incremental render: only what changed is rendered, and the video is the same as a full render', { skip, timeout: 3600000 }, () => {
  const { run, spec } = makeRun();
  const ids = spec.scenes.map((s) => s.id);
  const timeline = () => JSON.parse(fs.readFileSync(path.join(run, 'audio', 'timeline.json'), 'utf8')).scenes;
  const wavs = () => fs.readdirSync(path.join(run, 'audio')).filter((f) => /-\d+-[0-9a-f]{16}\.wav$/.test(f));

  const first = render(run);
  assert.deepEqual(first.scenes, { rendered: ids, reused: [] });
  assertQa(first);
  assert.ok(schemaValidator(path.join(ROOT, 'kit', '.aav'), 'result')(JSON.parse(fs.readFileSync(path.join(run, 'result.json'), 'utf8'))));
  // ten scenes of 2.35 s: whole frames, no drift in the video, the captions or the timeline
  assert.equal(frameCount(first.video), ids.length * EACH);
  assert.ok(Math.abs(duration(first.video) - (ids.length * EACH) / FPS) < 0.05);
  for (const t of timeline()) assert.equal(t.start, (ids.indexOf(t.scene) * EACH) / FPS);
  assert.match(fs.readFileSync(path.join(run, 'captions.srt'), 'utf8'), /00:00:21,4\d\d --> /); // last scene starts at 504 frames = 21 s

  const second = render(run);
  assert.deepEqual(second.scenes, { rendered: [], reused: ids });
  assert.ok(second.renderSeconds < first.renderSeconds / 2, `${second.renderSeconds}s vs ${first.renderSeconds}s`);
  assertQa(second);

  // the text of one scene
  spec.scenes[4].props.title = 'Changed title';
  save(run, spec);
  const text = render(run);
  assert.deepEqual(text.scenes.rendered, ['s4']);
  assert.deepEqual(text.scenes.reused, ids.filter((x) => x !== 's4'));
  assert.ok(text.renderSeconds < first.renderSeconds / 2, `${text.renderSeconds}s vs ${first.renderSeconds}s`);
  assertQa(text);

  // review of a partial render: the redone scene and a frame on each side of every splice
  const review = aav(['review', run, '--no-scan', '--json'], { env });
  assert.equal(review.code, 0, review.out);
  const rv = JSON.parse(fs.readFileSync(path.join(run, 'review', 'review.json'), 'utf8'));
  assert.deepEqual(rv.incremental.rendered, ['s4']);
  assert.equal(rv.incremental.splices.length, ids.length - 1);
  for (const [i, s] of rv.incremental.splices.entries()) {
    assert.equal(s.frame, (i + 1) * EACH);
    const [before, after] = s.frames.map((n) => rv.frames[n - 1]);
    assert.equal(before.scene, s.from);
    assert.equal(after.scene, s.to);
    assert.ok(before.file && after.file);
  }
  assert.match(fs.readFileSync(path.join(run, 'review', 'review.md'), 'utf8'), /## Partial render/);

  // preview of one scene: the final video and its records are left alone
  const before = ['video.mp4', 'result.json', 'audio/timeline.json', 'captions.srt'].map((f) => fs.readFileSync(path.join(run, f)));
  const preview = render(run, ['--scene', 's3']);
  assert.equal(frameCount(preview.preview), EACH);
  assert.match(sh('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type', '-of', 'csv=p=0', preview.preview]).stdout, /audio/);
  assert.deepEqual(['video.mp4', 'result.json', 'audio/timeline.json', 'captions.srt'].map((f) => fs.readFileSync(path.join(run, f))), before);

  // the narration of one scene, longer: it grows, only it is rendered, only the new sentence is spoken
  const spoken = wavs().length;
  spec.scenes[3].narration = 'Step three now takes quite a lot longer to say out loud.';
  save(run, spec);
  const narration = render(run);
  assert.deepEqual(narration.scenes.rendered, ['s3']);
  assert.equal(wavs().length, spoken + 1);
  assertQa(narration);
  const longer = frameCount(narration.video) - (ids.length - 1) * EACH;
  assert.ok(longer > EACH, `scene s3 should have grown, has ${longer} frames`);
  assert.equal(timeline().find((t) => t.scene === 's4').start, (3 * EACH + longer) / FPS);

  // insert, remove and reorder
  spec.scenes.splice(1, 0, { id: 'extra', type: 'TitleScene', duration: 2.35, narration: 'An extra step.', props: { title: 'Extra' } });
  spec.scenes = spec.scenes.filter((s) => s.id !== 's5');
  const moved = spec.scenes.splice(spec.scenes.findIndex((s) => s.id === 's8'), 1)[0];
  spec.scenes.splice(spec.scenes.findIndex((s) => s.id === 's6'), 0, moved);
  save(run, spec);
  const shuffled = render(run);
  assert.deepEqual(shuffled.scenes.rendered, ['extra']);
  assertQa(shuffled);

  // the partial video is the same as a full render of the same spec, and as HyperFrames rendering it in one go
  const partial = path.join(run, 'partial.mp4');
  fs.copyFileSync(shuffled.video, partial);
  const frames = JSON.parse(fs.readFileSync(path.join(run, 'segments', first.format.name, 'index.json'), 'utf8')).scenes.map((s) => s.frames);
  const full = render(run, ['--no-cache']);
  assert.deepEqual(full.scenes.reused, []);
  assert.equal(frameCount(full.video), frameCount(partial));
  assert.ok(Math.abs(duration(full.video) - duration(partial)) < 0.01);
  for (const [i, v] of psnrByScene(partial, full.video, frames).entries()) assert.ok(v >= MIN_PSNR_SAME, `scene ${i}: PSNR ${v}`);
  const whole = path.join(run, 'monolithic.mp4');
  const engine = path.join(ROOT, 'node_modules', 'hyperframes', 'bin', 'hyperframes.mjs');
  const hf = sh(process.execPath, [engine, 'render', path.join(run, 'composition'), '-o', whole, '-q', 'draft', '--fps', String(FPS), '--no-browser-gpu', '--quiet'], { env: { HYPERFRAMES_NO_TELEMETRY: '1', HYPERFRAMES_NO_UPDATE_CHECK: '1' } });
  assert.equal(hf.code, 0, hf.out);
  assert.equal(frameCount(whole), frameCount(partial));
  for (const [i, v] of psnrByScene(partial, whole, frames).entries()) assert.ok(v >= MIN_PSNR_MONOLITHIC, `scene ${i}: PSNR ${v}`);
});

test('incremental render with variants, --no-voice, --offline and a clip with its own sound', { skip, timeout: 1800000 }, () => {
  const { run, spec } = makeRun();
  spec.scenes = spec.scenes.filter((s) => ['s1', 'quote', 's5'].includes(s.id));
  spec.format.variants = [{ width: 360, height: 640 }];
  save(run, spec);
  const args = ['--no-voice', ...(canIsolate() ? ['--offline'] : [])];
  const first = render(run, args);
  assert.equal(first.networkIsolated, canIsolate());
  assert.deepEqual(first.formats.map((f) => f.scenes.rendered), [['s1', 'quote', 's5'], ['s1', 'quote', 's5']]);
  const second = render(run, args);
  assert.deepEqual(second.formats.map((f) => f.scenes.rendered), [[], []]);
  assert.ok(schemaValidator(path.join(ROOT, 'kit', '.aav'), 'result')(second));
  for (const f of second.formats) {
    assert.equal(frameCount(f.video), 3 * EACH);
    assertQa(f);
  }
  // the clip's sound is in the mix, at its place
  const loud = (from) => Number(sh('ffmpeg', ['-v', 'info', '-ss', String(from), '-t', '1', '-i', second.video, '-map', '0:a', '-af', 'volumedetect', '-f', 'null', '-']).stderr.match(/mean_volume: (-?[\d.]+)/)[1]);
  assert.ok(loud(EACH / FPS + 0.5) > -40);
  assert.ok(loud(0.5) < -60);
});
