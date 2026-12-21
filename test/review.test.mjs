import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { ROOT, aav, hasEngine, json, tmpDir } from './helpers/run.mjs';
import { keywords, mentions, pickMoments, renderedSpec, sayingAt, sceneEvents, suspects } from '../cli/src/lib/review.mjs';
import { zoomWindows } from '../cli/src/scenes/ui-demo.mjs';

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
  for (let i = 1; i < m.length; i++) assert.ok(m[i].t - m[i - 1].t >= 0.3);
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
  assert.equal(res.sheets.length, 1);
  assert.ok(fs.existsSync(res.sheets[0]));
  const kinds = res.suspects.map((x) => x.kind);
  assert.ok(kinds.includes('camera-bounce'), kinds.join(','));
  assert.ok(kinds.includes('out-of-sync'), kinds.join(','));
  const rev = JSON.parse(fs.readFileSync(res.reviewJson, 'utf8'));
  assert.ok(rev.timingMatches);
  for (const f of rev.frames) assert.ok(fs.existsSync(path.join(run, f.file)), f.file);
  assert.ok(rev.frames.some((f) => f.word), 'frames name the word being said');
  const md = fs.readFileSync(res.review, 'utf8');
  assert.match(md, /## Checklist/);
  assert.match(md, /\*\*camera-bounce\*\*/);
  // the same video again is the same round; a new render is the next one
  assert.equal(json(aav(['review', run, '--json'], { env })).round, 1);
  const again = aav(['render', run, '--quality', 'draft', '--json'], { env, timeout: 900000 });
  assert.equal(json(again).status, 'done', again.out);
  assert.equal(json(aav(['review', run, '--json'], { env })).round, 2);
});
