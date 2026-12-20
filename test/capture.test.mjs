import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { ROOT, copySpec, aav, hasEngine, json, sh, tmpDir, walkFiles } from './helpers/run.mjs';
import { validateCaptureScript } from '../cli/src/lib/capture.mjs';

const KIT = path.join(ROOT, 'kit', '.aav');
const DEMO = path.join(ROOT, 'examples', 'demo-app', 'capture.json');
const FIXTURE = path.join(ROOT, 'test', 'fixtures', 'capture', 'external', 'capture.json');
const skip = process.env.AAV_SKIP_E2E === '1' ? 'AAV_SKIP_E2E=1' : !hasEngine() ? 'no render dependencies' : false;

function newRun() {
  const run = tmpDir('aav-cap-');
  const r = aav(['plan', path.join(ROOT, 'examples', 'demo-app', 'public', 'app.js'), '--title', 'Capture test', '--out', run]);
  assert.equal(r.code, 0, r.out);
  // a minimal spec for --add-to-spec to merge the assets into
  fs.copyFileSync(path.join(ROOT, 'examples', 'specs', 'valid', 'ui-mock', 'video.spec.json'), path.join(run, 'video.spec.json'));
  return run;
}

function probe(file) {
  const r = sh('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name,width,height,pix_fmt:format=duration', '-of', 'json', file]);
  assert.equal(r.code, 0, r.out);
  return JSON.parse(r.stdout);
}

/** RGB pixels of a PNG crop, via ffmpeg. */
function crop(png, { x, y, w, h }) {
  const r = spawnSync('ffmpeg', ['-v', 'error', '-i', png, '-vf', `crop=${w}:${h}:${x}:${y}`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
  assert.equal(r.status, 0, String(r.stderr));
  assert.equal(r.stdout.length, w * h * 3);
  return r.stdout;
}

test('the capture script schema rejects what makes no sense', () => {
  const base = JSON.parse(fs.readFileSync(DEMO, 'utf8'));
  assert.equal(validateCaptureScript(base, KIT).ok, true);
  const bad = [
    { ...base, steps: [{ action: 'click' }] },
    { ...base, steps: [{ action: 'fill', selector: '#x' }] },
    { ...base, steps: [{ action: 'fill', selector: '#x', value: 'a', valueEnv: 'B' }] },
    { ...base, steps: [{ action: 'teleport', selector: '#x' }] },
    { ...base, viewport: { width: 10, height: 10 } },
    { ...base, network: 'everything' },
    { ...base, app: {} },
  ];
  for (const s of bad) assert.equal(validateCaptureScript(s, KIT).ok, false, JSON.stringify(s.steps ?? s.app ?? s.viewport ?? s.network));
});

test('aav capture rejects an invalid script before opening the browser', () => {
  const run = tmpDir('aav-cap-');
  const file = path.join(run, 'script.json');
  fs.writeFileSync(file, JSON.stringify({ schemaVersion: 1, app: { url: 'http://localhost:1/' }, steps: [{ action: 'click' }] }));
  const r = aav(['capture', file, '--run', run]);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /Invalid capture script/);
});

test('sample app capture: screenshots, recording, click boxes and masked password', { skip, timeout: 240000 }, () => {
  const run = newRun();
  // same script as the example, with the password field box measured in the error screenshot
  // (the error message pushes the field down, so the box from the typing step does not fit)
  const script = JSON.parse(fs.readFileSync(DEMO, 'utf8'));
  script.app.start.cwd = path.dirname(DEMO);
  const errorStep = script.steps.find((st) => st.action === 'screenshot' && st.id === 'error');
  errorStep.highlight = [...(errorStep.highlight ?? []), '#password'];
  const scriptFile = path.join(tmpDir('aav-script-'), 'capture.json');
  fs.writeFileSync(scriptFile, JSON.stringify(script));
  const r = aav(['capture', scriptFile, '--run', run, '--add-to-spec', '--json']);
  assert.equal(r.code, 0, r.out);
  const cap = json(r);
  assert.equal(cap.status, 'done');
  assert.deepEqual(cap.screenshots.map((s) => s.asset), ['signup-start', 'signup-error', 'signup-success']);
  for (const s of cap.screenshots) assert.ok(fs.existsSync(path.join(run, s.path)), s.path);
  assert.equal(cap.media.width, 1920);
  assert.equal(cap.media.height, 1080);

  // recording: h264, 1920x1080, with a duration
  const rec = probe(path.join(run, cap.recording.path));
  assert.equal(rec.streams[0].codec_name, 'h264');
  assert.equal(rec.streams[0].pix_fmt, 'yuv420p');
  assert.equal(rec.streams[0].width, 1920);
  assert.ok(Number(rec.format.duration) > 5);

  // each click has a box and a time inside the recording
  const clicks = cap.steps.filter((s) => s.action === 'click');
  assert.equal(clicks.length, 2);
  for (const c of clicks) {
    assert.ok(c.box && c.box.w > 0 && c.box.h > 0, JSON.stringify(c));
    assert.ok(c.t > 0 && c.t < cap.recording.duration, JSON.stringify(c));
  }
  const times = cap.steps.map((s) => s.t);
  assert.deepEqual([...times].sort((a, b) => a - b), times);

  // the test password does not show up in any run file
  const secret = 'test-password-123';
  for (const f of walkFiles(run)) assert.ok(!fs.readFileSync(f).includes(secret), `password in ${f}`);
  assert.ok(cap.masked.includes('input[type="password"]'));

  // the password field is covered: in the error screenshot, the field box has none of the black password dots
  const errorShot = cap.screenshots.find((s) => s.id === 'error');
  const password = errorShot.highlights.find((h) => h.selector === '#password');
  assert.ok(password, 'password field box in the error screenshot');
  const errorPng = path.join(run, errorShot.path);
  const b = password.box;
  const px = crop(errorPng, { x: Math.round(b.x + b.w * 0.1), y: Math.round(b.y + b.h * 0.3), w: Math.round(b.w * 0.6), h: Math.round(b.h * 0.4) });
  let dark = 0;
  for (let i = 0; i < px.length; i += 3) if (px[i] + px[i + 1] + px[i + 2] < 150) dark++;
  assert.equal(dark, 0, 'dark pixels inside the password field');

  // evidence and assets went into the spec, marked as a real capture
  const spec = JSON.parse(fs.readFileSync(path.join(run, 'video.spec.json'), 'utf8'));
  const recording = spec.assets.find((a) => a.id === 'signup-recording');
  assert.equal(recording.provenance, 'captured');
  assert.notEqual(recording.simulated, true);
  assert.ok(spec.evidence.some((e) => e.type === 'observed' && /^recording of localhost\//.test(e.ref.label)));
  assert.ok(!/localhost:\d+|127\.0\.0\.1:\d+/.test(JSON.stringify(spec.evidence)), 'port in the evidence');
  const materials = JSON.parse(fs.readFileSync(path.join(run, 'materials.json'), 'utf8'));
  assert.ok(JSON.stringify(materials).includes('capture'));

  // the suggested recording scene becomes real video in the composition, with the real capture badge
  // (the ui-mock spec is en-US, so the badge reads "real capture")
  const flow = cap.suggested.scenes.find((sc) => sc.props.media === 'signup-recording');
  assert.ok(flow, 'suggested scene for the recording');
  spec.assets = spec.assets.filter((a) => a.id !== 'screen-mock');
  spec.scenes = [spec.scenes[0], flow];
  fs.writeFileSync(path.join(run, 'video.spec.json'), JSON.stringify(spec, null, 2));
  const v = aav(['spec', 'validate', run]);
  assert.equal(v.code, 0, v.out);
  const c = aav(['compose', run, '--json']);
  assert.equal(c.code, 0, c.out);
  const html = fs.readFileSync(path.join(run, 'composition', 'index.html'), 'utf8');
  assert.match(html, /<video[^>]*data-media-start="[\d.]+"/);
  assert.match(html, /real capture/);
  assert.doesNotMatch(html, /aav-badge[^"]*"[^>]*>simulation/);
  const poster = html.match(/src="(assets\/[^"]*poster[^"]*\.jpg)"/);
  assert.ok(poster && fs.existsSync(path.join(run, 'composition', poster[1])), 'recording poster');
});

test('capture blocks the external network, masks [data-aav-mask] and works without recording', { skip, timeout: 180000 }, () => {
  const run = newRun();
  const r = aav(['capture', FIXTURE, '--run', run, '--no-record', '--json']);
  assert.equal(r.code, 0, r.out);
  const cap = json(r);
  assert.equal(cap.recording, null);
  assert.deepEqual(cap.network.blocked.map((b) => b.host), ['example.com']);
  const shot = path.join(run, cap.screenshots[0].path);
  // the marked field does not show its text: the input area has no black
  const px = crop(shot, { x: 50, y: 130, w: 380, h: 40 });
  let dark = 0;
  for (let i = 0; i < px.length; i += 3) if (px[i] + px[i + 1] + px[i + 2] < 150) dark++;
  assert.equal(dark, 0, 'masked field text showed up');
  assert.ok(!fs.readFileSync(path.join(run, 'capture', 'external', 'capture.json'), 'utf8').includes('VISIBLE-VALUE'));
});

test('a failed capture points to the step and keeps the screen at that moment', { skip, timeout: 180000 }, () => {
  const run = newRun();
  const script = JSON.parse(fs.readFileSync(FIXTURE, 'utf8'));
  script.app.start.args = [path.join(ROOT, 'examples', 'demo-app', 'server.mjs'), path.join(path.dirname(FIXTURE), 'public')];
  script.steps = [{ action: 'goto', url: '/' }, { action: 'waitFor', selector: '#does-not-exist', timeoutMs: 1500 }];
  const file = path.join(run, 'failure.json');
  fs.writeFileSync(file, JSON.stringify(script));
  const r = aav(['capture', file, '--run', run, '--no-record', '--json']);
  assert.equal(r.code, 1, r.out);
  const cap = json(r);
  assert.equal(cap.status, 'failed');
  assert.equal(cap.failure.step, 1);
  assert.equal(cap.failure.selector, '#does-not-exist');
  assert.ok(fs.existsSync(path.join(run, cap.failure.screenshot)), cap.failure.screenshot);
});

test('UIDemoScene with a simulated screen gets the simulation badge, not the capture one', { skip }, () => {
  const run = copySpec(path.join(ROOT, 'examples', 'specs', 'valid', 'ui-mock'));
  const c = aav(['compose', run, '--json']);
  assert.equal(c.code, 0, c.out);
  const html = fs.readFileSync(path.join(run, 'composition', 'index.html'), 'utf8');
  assert.match(html, /simulation/);
  assert.doesNotMatch(html, /real capture/);
  assert.match(html, /example\.local\/signup/);
});
