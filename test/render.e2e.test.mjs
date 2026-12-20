import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { FAKE_TOKEN, makePrRepo } from './fixtures/pr-repo.mjs';
import { aav, hasEngine, json, sh, tmpDir, walkFiles } from './helpers/run.mjs';

// End to end: repo with a planted token -> plan --pr -> short spec -> render with the network blocked -> QA.
// Takes about a minute. Skip with AAV_SKIP_E2E=1.
const canIsolate = () => sh('unshare', ['-r', '-n', 'true']).code === 0 || sh('unshare', ['-n', 'true']).code === 0;
const skip = process.env.AAV_SKIP_E2E === '1' ? 'AAV_SKIP_E2E=1' : !hasEngine() ? 'render dependencies missing' : false;

test('end-to-end offline render produces a checked MP4 without the token', { skip, timeout: 900000 }, () => {
  const repo = tmpDir('aav-fx-');
  makePrRepo(repo);
  const run = path.join(tmpDir('aav-e2e-'), 'run');
  const p = aav(['plan', '--pr', 'main..feature/signup-validation', '--repo', repo, '--draft', '--out', run, '--json']);
  assert.equal(p.code, 0, p.out);
  // short reviewed spec: title + first code scene, square format
  const specFile = path.join(run, 'video.spec.json');
  const spec = JSON.parse(fs.readFileSync(specFile, 'utf8'));
  const code = spec.scenes.find((s) => s.type === 'CodeDiffScene');
  spec.scenes = [{ ...spec.scenes[0], duration: 3 }, { ...code, transitionIn: 'fade' }];
  spec.format = { preset: 'square', fps: 24 };
  spec.meta.recipe = 'demo';
  delete spec.meta.draft;
  fs.writeFileSync(specFile, JSON.stringify(spec, null, 2));
  const offline = canIsolate();
  const args = ['render', run, '--quality', 'draft', '--force', '--json'];
  if (offline) args.push('--offline');
  const r = aav(args, { timeout: 900000 });
  assert.equal(r.code, 0, r.out);
  const res = json(r);
  assert.equal(res.status, 'done');
  assert.equal(res.networkIsolated, offline);
  const probe = JSON.parse(sh('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', res.video]).stdout);
  const v = probe.streams.find((s) => s.codec_type === 'video');
  assert.equal(v.codec_name, 'h264');
  assert.equal(v.pix_fmt, 'yuv420p');
  assert.equal(v.width, 1080);
  assert.equal(v.height, 1080);
  const total = spec.scenes.reduce((a, s) => a + s.duration, 0);
  assert.ok(Math.abs(Number(probe.format.duration) - total) <= 0.5, `duration ${probe.format.duration} != ${total}`);
  const qa = JSON.parse(fs.readFileSync(res.qaReport, 'utf8'));
  assert.equal(qa.status, 'passed', JSON.stringify(qa.checks.filter((c) => c.status === 'failed')));
  assert.ok(fs.existsSync(res.contactSheet));
  // secret: none of the token in the spec, composition, captions, logs, analysis or report
  const leaks = walkFiles(run)
    .filter((f) => !f.endsWith('.mp4') && !f.endsWith('.png'))
    .filter((f) => fs.readFileSync(f).includes(FAKE_TOKEN));
  assert.deepEqual(leaks, []);
});
