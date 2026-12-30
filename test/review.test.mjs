import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { ROOT, aav, hasEngine, json, tmpDir } from './helpers/run.mjs';
import { keywords, mentions, pickMoments, renderedSpec, sayingAt, sceneEvents, suspects } from '../cli/src/lib/review.mjs';
import { zoomWindows } from '../cli/src/scenes/ui-demo.mjs';
import { scanVideo } from '../cli/src/lib/scan.mjs';
import { capturedMedia, checkTargets } from '../cli/src/lib/targets.mjs';
import { sh } from './helpers/run.mjs';

const word = (w, start, end = start + 0.3) => ({ w, start, end });
const uiScene = (zoom, highlights = []) => ({ id: 'ui', type: 'UIDemoScene', duration: 8, narration: 'x', props: { media: 'm', highlights, zoom } });
const spec = (scenes) => ({ assets: [{ id: 'm', path: 'm.png', width: 960, height: 540 }], scenes });

test('label keywords: long words and numbers, not function words; hyphens kept together', () => {
  assert.deepEqual(keywords('E-mail válido'), ['email', 'valido']);
  assert.deepEqual(keywords('Senha com 8 caracteres'), ['senha', '8', 'caracteres']);
  assert.deepEqual(keywords('the and for'), []);
  const said = mentions('Botão verde', [word('clica', 1), word('no', 1.4), word('botão', 1.6)]);
  assert.deepEqual(said.map((w) => w.start), [1.6]);
  // plural and accents still match
  assert.equal(mentions('Validation errors', [word('error', 2)]).length, 1);
});

test('zoom windows: a zoom followed closely by the next goes straight to it', () => {
  const w = zoomWindows([{ at: 3, box: {} }, { at: 1, box: {} }], 10);
  assert.deepEqual(w.map((x) => [x.at, x.until, x.back]), [[1, 3, false], [3, 5.5, true]]);
  // far apart: zooms out in between
  const far = zoomWindows([{ at: 1, box: {} }, { at: 6, box: {} }], 10);
  assert.equal(far[0].back, true);
  // an explicit "until" is kept
  const kept = zoomWindows([{ at: 1, until: 2, box: {} }, { at: 3, box: {} }], 10);
  assert.deepEqual([kept[0].until, kept[0].back], [2, true]);
  // a zoom out that the scene's end would cut halfway does not start: the zoom holds
  assert.equal(zoomWindows([{ at: 5, box: {} }], 8)[0].back, false);
});

test('frame scan: a one-frame flash, a two-frame vanish and a flat frame are found; a clean video has none', () => {
  const dir = tmpDir('aav-scan-');
  const clean = path.join(dir, 'clean.mp4');
  const bad = path.join(dir, 'bad.mp4');
  // a slowly moving test card: changes a little every frame, like an animation
  const base = ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=30:duration=4', '-pix_fmt', 'yuv420p'];
  assert.equal(sh('ffmpeg', [...base, clean]).code, 0);
  const vf = "drawbox=x=20:y=20:w=60:h=40:color=red:t=fill:enable='eq(n,30)',drawbox=x=200:y=100:w=80:h=50:color=black:t=fill:enable='between(n,60,61)',drawbox=x=0:y=0:w=iw:h=ih:color=black:t=fill:enable='eq(n,90)'";
  assert.equal(sh('ffmpeg', [...base, '-vf', vf, bad]).code, 0);
  assert.deepEqual(scanVideo(clean).findings, []);
  const f = scanVideo(bad).findings;
  const at = (kind) => f.filter((x) => x.kind === kind).map((x) => [x.from, x.to]);
  assert.deepEqual(at('flash'), [[30, 30], [60, 61], [90, 90]], JSON.stringify(f));
  assert.deepEqual(at('blank'), [[90, 90]]);
});

test('frame scan: a pan that steps back every few frames is a shaking move; the same pan without that is clean', () => {
  const dir = tmpDir('aav-jitter-');
  const make = (x, out) => sh('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0xf3f4f8:s=320x180:r=30:d=3', '-f', 'lavfi', '-i', 'color=c=0x223366:s=60x40:r=30:d=3', '-f', 'lavfi', '-i', 'color=c=0xcc3333:s=40x30:r=30:d=3', '-filter_complex', `[0][1]overlay=x='${x}':y=60[a];[a][2]overlay=x='${x}+90':y=110`, '-pix_fmt', 'yuv420p', out]);
  const smooth = path.join(dir, 'smooth.mp4');
  const shaky = path.join(dir, 'shaky.mp4');
  assert.equal(make('n*2', smooth).code, 0);
  // every sixth frame shows where the boxes were two frames before, like a frame rendered stale
  assert.equal(make('if(eq(mod(n\\,6)\\,0)\\,(n-2)*2\\,n*2)', shaky).code, 0);
  assert.deepEqual(scanVideo(smooth).findings.filter((f) => f.kind !== 'blank'), []);
  const f = scanVideo(shaky).findings;
  assert.deepEqual(f.map((x) => x.kind), ['jitter'], JSON.stringify(f));
  assert.ok(f[0].to - f[0].from > 40);
});

test('targets: a highlight off its captured element and a click on the wrong one are found', () => {
  const run = tmpDir('aav-targets-');
  fs.mkdirSync(path.join(run, 'capture', 'signup'), { recursive: true });
  const cap = {
    screenshots: [{ id: 'start', asset: 'shot', path: 'assets/capture/shot.png', t: 1, highlights: [{ selector: '#form', box: { x: 1000, y: 200, w: 600, h: 600 } }] }],
    steps: [
      { action: 'type', label: 'Email', t: 2, box: { x: 1100, y: 490, w: 560, h: 70 } },
      { action: 'type', label: 'Password', t: 3, box: { x: 1100, y: 620, w: 560, h: 70 } },
      { action: 'click', label: 'Create account', t: 4, box: { x: 1100, y: 730, w: 560, h: 70 } },
      { action: 'waitFor', label: 'Account created', t: 6, box: { x: 1000, y: 200, w: 600, h: 500 } },
    ],
  };
  fs.writeFileSync(path.join(run, 'capture', 'signup', 'capture.json'), JSON.stringify(cap));
  const sp = { assets: [{ id: 'shot', path: 'assets/capture/shot.png', width: 1920, height: 1080 }], scenes: [] };
  const media = capturedMedia(sp, run, 'shot');
  assert.equal(media.kind, 'shot');
  assert.ok(!media.elements.some((e) => e.label === 'Account created'), 'an element waited for after the shot was not on it');
  const scene = uiScene([], [
    { at: 1, box: { x: 1100, y: 620, w: 560, h: 70 }, kind: 'box', label: 'Email' },
    { at: 3, box: { x: 1100, y: 490, w: 560, h: 70 }, kind: 'click', label: 'Create account' },
    { at: 5, box: { x: 1100, y: 732, w: 560, h: 68 }, kind: 'click' },
  ]);
  scene.props.media = 'shot';
  const r = checkTargets(scene, sp, run);
  assert.match(r.effects[0].issue, /"Email".*captured element "Email" is at 1100,490/);
  assert.match(r.effects[1].issue, /"Create account".*captured element "Create account" is at 1100,730/);
  assert.equal(r.effects[2].issue, null);
  assert.equal(r.effects[2].match.label, 'Create account');
});

test('suspects: camera that zooms in and out in a row, item out of sync, silence', () => {
  const box = { x: 570, y: 270, w: 280, h: 40 };
  const scene = uiScene([{ at: 1, until: 2, box }, { at: 2.8, box }], [{ at: 0.5, box, kind: 'box', label: 'Botão verde' }]);
  const ev = sceneEvents(scene, 0, spec([scene]), {});
  assert.deepEqual(ev.camera.map((c) => c.at), [0, 1, 2, 2.8, 5.3]);
  const words = [word('Primeiro', 0.4), word('clica', 3.5), word('no', 3.9), word('botão', 4.2), word('verde', 4.6, 5)];
  const sus = suspects(scene, 10, ev, words, { voiced: true });
  const kinds = sus.map((s) => s.kind);
  assert.equal(kinds.filter((k) => k === 'camera-bounce').length, 1, JSON.stringify(sus));
  const sync = sus.find((s) => s.kind === 'out-of-sync');
  assert.match(sync.detail, /"botão" at \+4\.2s \(3\.7s early\)/);
  assert.equal(sync.at, 10.5);
  assert.ok(kinds.includes('silence'), 'nearly 3 s with nothing said at the end');
  // the same scene, fixed: zooms box to box, highlight when "botão" is said, speech to the end
  const fixed = uiScene([{ at: 1, box }, { at: 2.8, box }], [{ at: 4.2, box, kind: 'box', label: 'Botão verde' }]);
  const fixedEv = sceneEvents(fixed, 0, spec([fixed]), {});
  const tail = [...words, word('para', 5.5), word('criar', 6.2), word('conta.', 6.8, 7.2)];
  assert.deepEqual(suspects(fixed, 10, fixedEv, tail, { voiced: true }), []);
});

test('bullets shown all at once, long before the narration reads them, are out of sync', () => {
  const scene = { id: 'b', type: 'BulletScene', duration: 10, narration: 'x', props: { title: 'T', bullets: [{ text: 'Email', at: 0.5 }, { text: 'Senha forte', at: 0.8 }] } };
  const ev = sceneEvents(scene, 0, spec([scene]), {});
  const words = [word('email', 1), word('senha', 6), word('forte', 6.4, 9)];
  const sus = suspects(scene, 0, ev, words, { voiced: true });
  assert.deepEqual(sus.map((s) => s.kind), ['out-of-sync']);
  assert.match(sus[0].detail, /Senha forte/);
});

test('what is said at an instant: the word in bold, or the pause it falls in', () => {
  const words = [word('one', 0.4, 0.7), word('two', 0.75, 1), word('three.', 1.05, 1.4), word('four', 2.5, 2.8)];
  const at = sayingAt(0.8, [], words);
  assert.equal(at.word, 'two');
  assert.match(at.context, /one \*\*two\*\* three\./);
  assert.equal(sayingAt(2, [], words).pause, 'pause of 1.1s');
  assert.equal(sayingAt(0.1, [], words).pause, 'before the first word');
  assert.equal(sayingAt(3.5, [], words).pause, 'after the last word');
});

test('moments: scene keys and interval frames, merged when close, capped', () => {
  const scenes = [
    { id: 'a', type: 'TitleScene', duration: 4, props: { title: 't' } },
    { id: 'b', type: 'TitleScene', duration: 6, props: { title: 't' } },
  ];
  const per = scenes.map(() => ({ events: { camera: [], shows: [] }, suspects: [] }));
  const m = pickMoments({ scenes }, per, { every: 1 });
  for (let i = 1; i < m.length; i++) assert.ok(m[i].t - m[i - 1].t >= 0.2);
  assert.ok(m.some((x) => x.why.includes('scene start') && x.t > 4 && x.t < 4.6));
  const few = pickMoments({ scenes }, per, { every: 0.25, max: 8 });
  assert.ok(few.length <= 8, `${few.length} frames`);
  assert.ok(few.filter((x) => x.why.includes('scene end')).length === 2, 'scene keys survive the cap');
});

test('rendered spec: durations, sentences and words from audio/timeline.json', () => {
  const run = tmpDir('aav-review-');
  fs.mkdirSync(path.join(run, 'audio'));
  const tl = { scenes: [{ scene: 'a', start: 0, duration: 6.2, cues: [{ start: 0.4, end: 2, text: 'Hi there.' }], words: [word('Hi', 0.4), word('there.', 0.8)], wordTiming: 'model' }] };
  fs.writeFileSync(path.join(run, 'audio', 'timeline.json'), JSON.stringify(tl));
  const s = { voice: { engine: 'kokoro' }, scenes: [{ id: 'a', duration: 3, narration: 'Hi there.' }, { id: 'b', duration: 2 }] };
  const r = renderedSpec(s, run).spec;
  assert.equal(r.scenes[0].duration, 6.2);
  assert.equal(r.scenes[0].voiceWords.length, 2);
  assert.equal(r.scenes[1].duration, 2);
  // without a voice the spec stays as written
  assert.equal(renderedSpec({ ...s, voice: null }, run).spec.scenes[0].duration, 3);
});

const skip = process.env.AAV_SKIP_E2E === '1' ? 'AAV_SKIP_E2E=1' : !hasEngine() ? 'render dependencies missing' : false;
test('aav review: frames with the speech, a sheet per scene, suspects, rounds; aav qa accepts the stretched durations', { skip, timeout: 900000 }, () => {
  const run = tmpDir('aav-review-e2e-');
  fs.mkdirSync(path.join(run, 'assets'));
  fs.copyFileSync(path.join(ROOT, 'examples/specs/valid/ui-mock/assets/screen-mock.png'), path.join(run, 'assets/screen-mock.png'));
  const box = { x: 570, y: 270, w: 280, h: 40 };
  const s = {
    schemaVersion: 1,
    meta: { title: 'Review test', language: 'en-US', recipe: 'demo', recipeReason: 'test' },
    format: { preset: 'square', fps: 24 },
    theme: 'default',
    voice: { engine: 'kokoro', voice: 'af_heart' },
    assets: [{ id: 'screen', path: 'assets/screen-mock.png', provenance: 'generated', simulated: true, width: 960, height: 540 }],
    evidence: [{ id: 'ev', type: 'code', claim: 'The form asks for an email.', ref: { path: 'src/signup.js' } }],
    scenes: [
      { id: 'screen', type: 'UIDemoScene', duration: 5, simulated: true, evidenceIds: ['ev'], narration: 'First the person types the email. Then the green button creates the account.', props: { media: 'screen', frame: 'browser', highlights: [{ at: 0.4, box, kind: 'box', label: 'Green button' }], zoom: [{ at: 1, until: 1.8, box }, { at: 2.4, box }] } },
    ],
  };
  fs.writeFileSync(path.join(run, 'video.spec.json'), JSON.stringify(s));
  const env = { AAV_VOICE_STUB: '1' };
  const r = aav(['render', run, '--quality', 'draft', '--json'], { env, timeout: 900000 });
  assert.equal(json(r).status, 'done', r.out);
  const q = aav(['qa', run, '--json'], { env });
  assert.equal(json(q).status, 'passed', `qa after a voice render: ${q.out}`);
  const v = aav(['review', run, '--every', '1', '--json'], { env });
  const res = json(v);
  assert.equal(res.status, 'done', v.out);
  assert.equal(res.round, 1);
  assert.ok(res.frames >= 8, `${res.frames} frames`);
  assert.ok(res.sheets.length >= 1);
  assert.ok(fs.existsSync(res.sheets[0]));
  const kinds = res.suspects.map((x) => x.kind);
  assert.ok(kinds.includes('camera-bounce'), kinds.join(','));
  assert.ok(kinds.includes('out-of-sync'), kinds.join(','));
  const rev = JSON.parse(fs.readFileSync(res.reviewJson, 'utf8'));
  assert.ok(rev.timingMatches);
  for (const f of rev.frames) assert.ok(fs.existsSync(path.join(run, f.file)), f.file);
  assert.ok(rev.frames.some((f) => f.word), 'frames name the word being said');
  // every element's entrance and exit, read from the composition; the effects with their frames; the scan and the map
  assert.ok(res.elements >= 3, `${res.elements} element moments`);
  assert.equal(res.effects, 3);
  assert.ok(rev.effects.every((e) => e.frames.length >= 2), JSON.stringify(rev.effects.map((e) => e.frames)));
  assert.ok(rev.frames.some((f) => f.why.some((w) => /starts entering|fully in/.test(w))));
  assert.ok(res.scannedFrames > 100);
  assert.equal(res.targetMaps.length, 1);
  assert.ok(fs.existsSync(res.targetMaps[0]));
  // an explicit interval is kept, and a window keeps only that stretch
  const close = json(aav(['review', run, '--every', '0.25', '--from', '1', '--to', '2', '--no-scan', '--json'], { env }));
  const closeRev = JSON.parse(fs.readFileSync(close.reviewJson, 'utf8'));
  assert.ok(closeRev.frames.every((f) => f.t >= 1 && f.t <= 2));
  assert.ok(closeRev.frames.filter((f) => f.why.includes('interval')).length >= 3);
  assert.equal(closeRev.scan, null);
  const md = fs.readFileSync(res.review, 'utf8');
  assert.match(md, /## Checklist/);
  assert.match(md, /## Pointing effects/);
  assert.match(md, /\*\*camera-bounce\*\*/);
  // the same video again is the same round, also after a render with no changes, which keeps it;
  // a render that makes a new video is the next one
  const round = () => json(aav(['review', run, '--json'], { env })).round;
  const render = () => {
    const out = aav(['render', run, '--quality', 'draft', '--json'], { env, timeout: 900000 });
    assert.equal(json(out).status, 'done', out.out);
  };
  const video = () => fs.readFileSync(path.join(run, 'video.mp4'));
  assert.equal(round(), 1);
  const before = video();
  render();
  assert.deepEqual(video(), before, 'a render with no changes keeps the video');
  assert.equal(round(), 1);
  s.scenes[0].props.highlights[0].label = 'Create button';
  fs.writeFileSync(path.join(run, 'video.spec.json'), JSON.stringify(s));
  render();
  assert.notDeepEqual(video(), before, 'a changed label makes a new video');
  assert.equal(round(), 2);
});
