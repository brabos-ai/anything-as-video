import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { ROOT, aav, hasEngine, json, sh, tmpDir } from './helpers/run.mjs';
import { estimateAnchors, findWords, resolveAnchors } from '../cli/src/lib/anchors.mjs';
import { resolveEngine } from '../cli/src/lib/engine.mjs';
import { resolveFormat } from '../cli/src/lib/format.mjs';
import { compose } from '../cli/src/lib/compose.mjs';
import { loadTheme } from '../cli/src/lib/theme.mjs';
import { buildReview, renderedSpec } from '../cli/src/lib/review.mjs';
import { buildSegments, joinSegments, sceneLists } from '../cli/src/lib/segments.mjs';
import { validateSpec } from '../cli/src/lib/spec.mjs';
import { check } from '../cli/src/lib/pipeline.mjs';
import { quantizeSpec } from '../cli/src/lib/timing.mjs';
import { loadLexicon, mixNarration, prepareNarration, spokenText } from '../cli/src/lib/voice.mjs';

const KIT = path.join(ROOT, 'kit', '.aav');
const skip = !hasEngine() && 'ffmpeg or render dependencies missing';

const specOf = (...scenes) => ({ schemaVersion: 1, meta: { title: 'Anchors', language: 'en-US', recipe: 'demo' }, format: { width: 320, height: 320, fps: 24 }, evidence: [], scenes });
const bullets = (narration, at, extra = {}) => ({ id: 'list', type: 'BulletScene', duration: 8, narration, props: { title: 'List', bullets: [{ text: 'Item', at }] }, ...extra });
const errorsOf = (scene) => resolveAnchors(specOf(scene)).errors;
const atOf = (scene) => resolveAnchors(specOf(scene)).spec.scenes[0].props.bullets[0].at;
/** A scene with voice timings: word i starts at second i + 1. */
const voiced = (narration, at, extra = {}) => bullets(narration, at, { duration: 20, voiceWords: narration.split(' ').map((w, i) => ({ w, start: i + 1, end: i + 1.5 })), ...extra });

test('words match without case, accents, punctuation or hyphens', () => {
  const words = 'Você abre a Configuração, a ação do e-mail e o email. Depois "e mail": fim no Node.js, no tá.'.split(' ');
  const said = (q) => findWords(q, words).map((m) => words.slice(m.first, m.last + 1).join(' '));
  assert.deepEqual(said('voce'), ['Você']);
  assert.deepEqual(said('CONFIGURACAO'), ['Configuração,']);
  assert.deepEqual(said('a ação'), ['a ação']);
  assert.deepEqual(said('e-mail'), ['e-mail', 'email.', '"e mail":']);
  assert.deepEqual(said('e mail'), ['e-mail', '"e mail":']);
  assert.deepEqual(said('email'), ['e-mail', 'email.']);
  assert.deepEqual(said('node.js'), ['Node.js,']);
  assert.deepEqual(said('nota'), [], 'two words do not make another one');
  assert.deepEqual(said('mail'), ['mail":'], 'whole words only');
  assert.deepEqual(said('?!'), []);
});

test('an anchor is the start of the word plus the offset, with sentence and occurrence from 1', () => {
  const n = 'The test runs. The test passes and the test ends.';
  assert.equal(atOf(voiced(n, { word: 'passes' })), 6);
  assert.equal(atOf(voiced(n, { word: 'passes', offset: -0.25 })), 5.75);
  assert.equal(atOf(voiced(n, { word: 'test', occurrence: 1 })), 2);
  assert.equal(atOf(voiced(n, { word: 'test', occurrence: 3 })), 9);
  assert.equal(atOf(voiced(n, { word: 'test', sentence: 1 })), 2);
  assert.equal(atOf(voiced(n, { word: 'test', sentence: 2, occurrence: 2 })), 9);
  assert.equal(atOf(voiced(n, { word: 'the test', sentence: 2, occurrence: 1 })), 4);
});

test('a resolved time stays inside the scene', () => {
  const last = 20 - 1 / 24;
  const early = atOf(voiced('One two.', { word: 'one', offset: -9 }));
  const late = atOf(voiced('One two.', { word: 'two', offset: 30 }));
  assert.equal(early, 0);
  assert.ok(late <= last && late > last - 0.002, String(late));
  const demo = { id: 'demo', type: 'UIDemoScene', duration: 8, narration: 'Click the button.', props: { media: 'm', highlights: [{ at: { word: 'click' }, until: { word: 'button', offset: 30 }, box: {} }] } };
  assert.equal(resolveAnchors(specOf(demo)).spec.scenes[0].props.highlights[0].until, 8);
  const media = { id: 'media', type: 'MediaScene', duration: 8, narration: 'Stop here.', props: { media: 'm', pauseAt: { word: 'stop', offset: -5 } } };
  assert.ok(resolveAnchors(specOf(media)).spec.scenes[0].props.pauseAt > 0);
});

test('every time field of the list takes an anchor', () => {
  const at = { word: 'alpha' };
  const scenes = [
    ['UIDemoScene', { highlights: [{ at, until: { word: 'omega' } }], zoom: [{ at, until: { word: 'omega' } }] }],
    ['BulletScene', { bullets: ['plain', { text: 'x', at }] }],
    ['CodeDiffScene', { steps: [{ at }] }],
    ['DataFlowScene', { nodes: [{ id: 'a', at }] }],
    ['LogTimelineScene', { events: [{ at }] }],
    ['TerminalScene', { lines: [{ at }] }],
    ['SourcesScene', { items: [{ at }] }],
    ['MediaClipScene', { notes: [{ at }] }],
    ['BeforeAfterScene', { afterAt: at }],
    ['MediaScene', { pauseAt: at }],
  ].map(([type, props], i) => ({ id: `s${i}`, type, duration: 5, narration: 'Then alpha and omega.', props }));
  const given = specOf(...scenes);
  const copy = structuredClone(given);
  const r = resolveAnchors(given);
  assert.deepEqual(r.errors, []);
  assert.doesNotMatch(JSON.stringify(r.spec.scenes.map((s) => s.props)), /"word"/);
  assert.equal(r.spec.scenes.reduce((n, s) => n + s.anchors.length, 0), 13);
  assert.deepEqual(given, copy, 'the given spec is not changed');
});

test('a spec with numbers only is left exactly as it is', () => {
  const spec = specOf(bullets('One two.', 1.5), { id: 't', type: 'TitleScene', duration: 3, props: { title: 'x' } });
  assert.equal(resolveAnchors(spec).spec, spec);
  assert.equal(estimateAnchors(spec, { voiced: true }).spec, spec);
});

test('errors say which scene and field, and how to fix', () => {
  const n = 'The test runs. The test passes and the test ends.';
  const one = (anchor, extra) => {
    const e = errorsOf(bullets(n, anchor, extra));
    assert.equal(e.length, 1, JSON.stringify(e));
    assert.equal(e[0].path, '/scenes/0/props/bullets/0/at');
    assert.match(e[0].message, /^scene list, bullets\[0\]\.at: /);
    return e[0];
  };
  assert.equal(one({ word: 'deploy' }).code, 'anchor-not-found');
  assert.equal(one({ word: 'test' }, { narration: '' }).code, 'anchor-no-narration');
  const many = one({ word: 'test' });
  assert.equal(many.code, 'anchor-ambiguous');
  assert.match(many.message, /"occurrence": 1 \(sentence 1\) in "The \[test\] runs\. The test …"/);
  assert.match(many.message, /"occurrence": 3 \(sentence 2\)/);
  const inSentence = one({ word: 'test', sentence: 2 });
  assert.match(inSentence.message, /said 2 times in sentence 2/);
  assert.doesNotMatch(inSentence.message, /"occurrence": 3/);
  assert.equal(one({ word: 'test', sentence: 3 }).code, 'anchor-sentence');
  assert.match(one({ word: 'runs', sentence: 2 }).message, /not in sentence 2.*"sentence": 1, "occurrence": 1/);
  assert.equal(one({ word: 'test', occurrence: 4 }).code, 'anchor-occurrence');
});

test('"until" may not resolve at or before "at"', () => {
  const demo = (at, until) => ({ id: 'demo', type: 'UIDemoScene', duration: 8, narration: 'Open the menu then close it.', props: { media: 'm', zoom: [{ at, until, box: {} }] } });
  for (const [at, until] of [[{ word: 'close' }, { word: 'menu' }], [{ word: 'menu' }, { word: 'menu' }], [6, { word: 'open' }], [{ word: 'close' }, 0.5]]) {
    const [e, ...rest] = errorsOf(demo(at, until));
    assert.equal(e?.code, 'anchor-until', JSON.stringify([at, until]));
    assert.equal(e.path, '/scenes/0/props/zoom/0/until');
    assert.equal(rest.length, 0);
  }
  assert.deepEqual(errorsOf(demo({ word: 'menu' }, { word: 'close' })), []);
});

test('aav spec validate reports anchors, and the schema checks their form', () => {
  const run = tmpDir('aav-anchor-');
  const validate = (scene) => validateSpec(specOf(scene), { kit: KIT, runDir: run });
  assert.equal(validate(bullets('One two.', { word: 'two' })).ok, true);
  assert.equal(validate(bullets('One two.', { word: 'six' })).errors[0].code, 'anchor-not-found');
  for (const bad of [{}, { word: '' }, { word: 'one', sentence: 0 }, { word: 'one', occurrence: 0 }, { word: 'one', offset: '1' }, { word: 'one', scene: 'x' }, -1, '2']) {
    const v = validate(bullets('One two.', bad));
    assert.equal(v.ok, false, JSON.stringify(bad));
    assert.ok(v.errors.every((e) => e.path.startsWith('/scenes/0/props')), JSON.stringify(v.errors));
  }
  fs.writeFileSync(path.join(run, 'video.spec.json'), JSON.stringify({ ...specOf(bullets('One two.', { word: 'six' })), meta: { title: 'x', language: 'en-US', recipe: 'demo' } }));
  const r = aav(['spec', 'validate', run]);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /\/scenes\/0\/props\/bullets\/0\/at: scene list, bullets\[0\]\.at: "six" is not said/);
});

// ---------------------------------------------------------------- the pipeline, with the test voice and no Chrome

const FPS = 24;
const newRun = () => {
  const run = tmpDir('aav-anchor-');
  fs.mkdirSync(path.join(run, 'logs'), { recursive: true });
  fs.mkdirSync(path.join(run, 'assets'), { recursive: true });
  return run;
};

/** The voice pass of a render, with the test voice. */
function speak(spec, run) {
  process.env.AAV_VOICE_STUB = '1';
  try {
    return prepareNarration({ spec: quantizeSpec(spec), runDir: run, kit: KIT });
  } finally {
    delete process.env.AAV_VOICE_STUB;
  }
}

/** Voice, then anchors: what a render composes. */
function voicedRender(spec, run) {
  const voice = speak(spec, run);
  const r = resolveAnchors(voice.spec);
  assert.deepEqual(r.errors, []);
  return { ...r, voice };
}

const timelineWords = (run, id) => JSON.parse(fs.readFileSync(path.join(run, 'audio', 'timeline.json'), 'utf8')).scenes.find((s) => s.scene === id).words;
const wordStart = (run, id, word) => timelineWords(run, id).find((w) => w.w === word).start;

const segmentsOf = (spec, run) => buildSegments({
  spec, runDir: run, kit: KIT, engine: resolveEngine(), format: resolveFormat(spec.format, KIT),
  renderScene: async (_compDir, out, want) => {
    const r = sh('ffmpeg', ['-v', 'error', '-nostdin', '-y', '-f', 'lavfi', '-i', `color=c=0x203040:s=${want.width}x${want.height}:r=${FPS}`, '-frames:v', String(want.frames), '-c:v', 'libx264', '-preset', 'ultrafast', '-bf', '0', '-pix_fmt', 'yuv420p', out]);
    assert.equal(r.code, 0, r.out);
  },
});

async function html(spec, run) {
  const { compDir } = await compose({ spec, runDir: run, kit: KIT, engine: resolveEngine() });
  return fs.readFileSync(path.join(compDir, 'index.html'), 'utf8');
}

function media(run) {
  const image = sh('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=s=640x360', '-frames:v', '1', path.join(run, 'assets', 'screen.png')]);
  const video = sh('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=s=640x360:r=${FPS}`, '-t', '12', '-pix_fmt', 'yuv420p', path.join(run, 'assets', 'clip.mp4')]);
  assert.equal(image.code + video.code, 0, image.out + video.out);
  return [
    { id: 'screen', path: 'assets/screen.png', provenance: 'generated', width: 640, height: 360 },
    { id: 'clip', path: 'assets/clip.mp4', provenance: 'generated', width: 640, height: 360, duration: 12, hasAudio: false },
  ];
}

const box = { x: 10, y: 10, w: 100, h: 60 };
const NARRATION = 'First we open the menu, then we save the file and close everything.';
const a = (word, offset) => ({ word, ...(offset === undefined ? {} : { offset }) });
const side = (label) => ({ label, points: ['one point'] });

/** Per scene type: its props, given how to write each time (an anchor, or the number it resolves to). */
const TYPES = {
  UIDemoScene: (t) => ({ media: 'screen', highlights: [{ at: t(0, a('menu')), until: t(1, a('file')), box }], zoom: [{ at: t(2, a('save', -0.2)), until: t(3, a('close', 0.3)), box }] }),
  BulletScene: (t) => ({ title: 'T', bullets: [{ text: 'Menu', at: t(0, a('menu')) }, { text: 'File', at: t(1, a('file')) }] }),
  CodeDiffScene: (t) => ({ file: 'a.js', lines: [{ type: 'add', text: 'save();' }], steps: [{ at: t(0, a('save')), lines: [1] }] }),
  DataFlowScene: (t) => ({ nodes: [{ id: 'a', label: 'Menu', at: t(0, a('menu')) }, { id: 'b', label: 'File', at: t(1, a('file')) }] }),
  LogTimelineScene: (t) => ({ events: [{ time: '10:00:00', text: 'saved', at: t(0, a('save')) }] }),
  TerminalScene: (t) => ({ lines: [{ kind: 'cmd', text: 'save', at: t(0, a('save')) }, { kind: 'out', text: 'done', at: t(1, a('close')) }] }),
  SourcesScene: (t) => ({ items: [{ evidence: 'web', at: t(0, a('file')) }] }),
  MediaClipScene: (t) => ({ media: 'clip', audio: 'muted', notes: [{ at: t(0, a('save')), text: 'Saved' }] }),
  BeforeAfterScene: (t) => ({ before: side('Before'), after: side('After'), afterAt: t(0, a('then')) }),
  MediaScene: (t) => ({ media: 'clip', pauseAt: t(0, a('file')) }),
};

for (const [type, props] of Object.entries(TYPES)) {
  test(`${type} takes anchors and composes like the same times written as numbers`, { skip, timeout: 120000 }, async () => {
    const run = newRun();
    const evidence = [{ id: 'web', type: 'web', claim: 'c', ref: { url: 'https://example.com', accessed: '2026-12-01' } }];
    const build = (values) => ({ ...specOf({ id: 'one', type, duration: 8, narration: NARRATION, props: props((i, anchor) => (values ? values[i] : anchor)) }), assets: media(run), evidence });
    const anchored = build();
    assert.deepEqual(validateSpec(structuredClone(anchored), { kit: KIT, runDir: run }).errors, []);
    const r = resolveAnchors(quantizeSpec(anchored));
    assert.deepEqual(r.errors, []);
    const values = r.spec.scenes[0].anchors.map((x) => x.at);
    assert.ok(values.length && values.every((v) => v > 0 && v <= 8), JSON.stringify(values));
    const numbers = build(values);
    assert.deepEqual(r.spec.scenes[0].props, numbers.scenes[0].props);
    assert.equal(await html(r.spec, run), await html(numbers, run));
  });
}

test('a highlight starts when timeline.json says the word does, plus the offset', { skip, timeout: 120000 }, () => {
  const run = newRun();
  const spec = { ...specOf({ id: 'demo', type: 'UIDemoScene', duration: 2, narration: NARRATION, props: { media: 'screen', highlights: [{ at: a('save', -0.2), box }] } }), voice: { voice: 'af_heart' }, assets: media(run) };
  const r = voicedRender(spec, run);
  const at = r.spec.scenes[0].props.highlights[0].at;
  assert.ok(Math.abs(at - (wordStart(run, 'demo', 'save') - 0.2)) <= 1 / FPS, String(at));
});

test('new words before the anchor, another speed or another voice move the effect, the anchor untouched', { skip, timeout: 120000 }, () => {
  const run = newRun();
  const base = { ...specOf(bullets(NARRATION, a('save'))), voice: { voice: 'af_heart' } };
  const at = (spec) => {
    const got = voicedRender(spec, run).spec.scenes[0].props.bullets[0].at;
    assert.ok(Math.abs(got - wordStart(run, 'list', 'save')) <= 1 / FPS);
    assert.deepEqual(spec.scenes[0].props.bullets[0].at, a('save'));
    return got;
  };
  const first = at(base);
  const rewritten = structuredClone(base);
  rewritten.scenes[0].narration = `Before anything else, and this takes a moment. ${NARRATION}`;
  assert.ok(at(rewritten) > first + 1);
  assert.ok(at({ ...base, voice: { voice: 'af_heart', speed: 0.5 } }) > first + 1);
  at({ ...base, voice: { voice: 'am_michael' } });
  // voices time words differently: the anchor takes whatever this one reports
  const slower = voiced(NARRATION, a('save'));
  const faster = { ...slower, voiceWords: slower.voiceWords.map((w) => ({ ...w, start: w.start / 2 })) };
  assert.equal(atOf(faster), atOf(slower) / 2);
});

for (const voice of ['pm_alex', 'piper_faber']) {
  test(`pt-BR with accents, hyphens and words the lexicon respells (${voice})`, { skip, timeout: 120000 }, () => {
    const narration = 'Você abre a configuração do e-mail. Depois o CLI do aav responde com ação.';
    const lexicon = loadLexicon(KIT, 'pt-br');
    assert.doesNotMatch(spokenText(narration, lexicon), /CLI|aav/, 'the voice is given a respelling');
    const words = ['voce', 'CONFIGURACAO', 'email', 'cli', 'aav', 'acao'];
    const spec = specOf({ id: 'pt', type: 'BulletScene', duration: 2, narration, props: { title: 'T', bullets: words.map((w) => ({ text: w, at: a(w) })) } });
    spec.meta.language = 'pt-BR';
    spec.voice = { voice };
    const run = newRun();
    const scene = voicedRender(spec, run).spec.scenes[0];
    assert.deepEqual(scene.anchors.map((x) => x.matched), ['Você', 'configuração', 'e-mail.', 'CLI', 'aav', 'ação.']);
    for (const x of scene.anchors) assert.ok(Math.abs(x.at - wordStart(run, 'pt', x.matched)) <= 1 / FPS, x.word);
  });
}

test('the scene grows with the speech, and an offset never goes past its end', { skip, timeout: 120000 }, () => {
  const run = newRun();
  const spec = { ...specOf(bullets(NARRATION, a('everything'), { duration: 1 })), voice: { voice: 'af_heart' } };
  const scene = voicedRender(spec, run).spec.scenes[0];
  assert.ok(scene.duration > 4);
  assert.equal(scene.anchors[0].clamped, false);
  spec.scenes[0].props.bullets[0].at = a('everything', 60);
  const late = voicedRender(spec, run).spec.scenes[0];
  assert.ok(late.props.bullets[0].at < late.duration);
  assert.equal(late.anchors[0].clamped, true);
});

test('a missing or repeated word stops the render before anything is made', () => {
  for (const [anchor, message] of [[a('deploy'), /"deploy" is not said in this scene/], [a('we'), /add "occurrence".*"occurrence": 1 \(sentence 1\).*"occurrence": 2/]]) {
    const run = tmpDir('aav-anchor-');
    fs.writeFileSync(path.join(run, 'video.spec.json'), JSON.stringify(specOf({ ...bullets(NARRATION, anchor), simulated: true })));
    for (const command of [['spec', 'validate'], ['render']]) {
      const r = aav([...command, run, '--json']);
      assert.equal(r.code, 1, r.out);
      const res = json(r);
      const [error] = res.schema?.errors ?? res.errors;
      assert.equal(error.path, '/scenes/0/props/bullets/0/at');
      assert.match(error.message, message);
    }
    assert.ok(!fs.existsSync(path.join(run, 'audio')) && !fs.existsSync(path.join(run, 'composition')));
  }
});

test('without a voice (--no-voice, aav compose) anchors follow the estimated word times', { skip, timeout: 120000 }, async () => {
  const run = newRun();
  const spec = { ...specOf({ ...bullets(NARRATION, a('close')), simulated: true }), voice: { voice: 'af_heart' } };
  fs.writeFileSync(path.join(run, 'video.spec.json'), JSON.stringify(spec));
  const composed = aav(['compose', run, '--json']);
  assert.equal(composed.code, 0, composed.out);
  const at = resolveAnchors(quantizeSpec(spec)).spec.scenes[0].props.bullets[0].at;
  assert.ok(at > 3 && at < 8, String(at));
  const written = fs.readFileSync(path.join(run, 'composition', 'index.html'), 'utf8');
  const numbers = structuredClone(spec);
  numbers.scenes[0].props.bullets[0].at = at;
  assert.equal(written, await html(numbers, run));
  assert.equal(renderedSpec(spec, run).spec.scenes[0].props.bullets[0].at, at);
});

test('the example specs have no anchors and are passed on untouched', () => {
  const root = path.join(ROOT, 'examples');
  const dirs = [path.join(root, 'pr-demo'), ...fs.readdirSync(path.join(root, 'specs', 'valid')).map((d) => path.join(root, 'specs', 'valid', d))];
  for (const dir of dirs) {
    const spec = JSON.parse(fs.readFileSync(path.join(dir, 'video.spec.json'), 'utf8'));
    assert.equal(resolveAnchors(spec).spec, spec, dir);
    assert.equal(estimateAnchors(spec, { voiced: true }).spec, spec, dir);
  }
});

test('incremental render after a new narration redoes only that scene, and review.md lists the anchors', { skip, timeout: 300000 }, async () => {
  const run = newRun();
  const scene = (id, narration, anchor) => ({ ...bullets(narration, anchor, { duration: 1 }), id });
  const given = {
    ...specOf(scene('one', 'Run aav now.', a('now')), scene('two', 'Then aav stops. Then aav ends.', { word: 'aav', sentence: 2, offset: -0.2 }), scene('three', 'All done here.', a('done'))),
    voice: { voice: 'af_heart' },
  };
  const first = voicedRender(given, run);
  assert.deepEqual(sceneLists(await segmentsOf(first.spec, run)).rendered, ['one', 'two', 'three']);
  assert.deepEqual(sceneLists(await segmentsOf(voicedRender(given, run).spec, run)).rendered, []);

  const changed = structuredClone(given);
  changed.scenes[1].narration = 'And then, much later, aav stops. Then aav ends.';
  const second = voicedRender(changed, run);
  const segments = await segmentsOf(second.spec, run);
  assert.deepEqual(sceneLists(segments).rendered, ['two']);
  assert.ok(second.spec.scenes[1].props.bullets[0].at > first.spec.scenes[1].props.bullets[0].at);

  // review reads the same times back from audio/timeline.json
  const { spec } = renderedSpec(changed, run);
  assert.deepEqual(spec.scenes.map((s) => s.anchors), second.spec.scenes.map((s) => s.anchors));
  const format = resolveFormat(spec.format, KIT);
  const duration = spec.scenes.reduce((n, s) => n + s.duration, 0);
  const wav = mixNarration({ timeline: second.voice.timeline, duration, runDir: run, out: path.join(run, 'audio', 'narration.wav') });
  const video = path.join(run, 'video.mp4');
  await joinSegments({ segments, out: video, wav, theme: loadTheme(KIT, 'default'), width: format.width, height: format.height, fps: FPS });
  const review = await buildReview({ spec, runDir: run, video, kit: KIT, format, scan: false });
  assert.equal(review.error, undefined);
  const md = fs.readFileSync(path.join(run, 'review', 'review.md'), 'utf8');
  const at = spec.scenes[1].anchors[0].at;
  assert.ok(md.includes(`Word anchors: \`bullets[0].at\` = +${Math.round(at * 100) / 100}s, word "aav" (sentence 2) said at`), md);
  assert.match(md, /offset -0\.2s/);
});

// needs Chrome (the full render)
test('aav render --no-voice places the anchors', { skip: skip || (process.env.AAV_SKIP_E2E === '1' && 'AAV_SKIP_E2E=1'), timeout: 600000 }, () => {
  const run = newRun();
  fs.writeFileSync(path.join(run, 'video.spec.json'), JSON.stringify({ ...specOf({ ...bullets(NARRATION, a('close')), simulated: true }), voice: { voice: 'af_heart' } }));
  const r = aav(['render', run, '--no-voice', '--quality', 'draft', '--force', '--json']);
  const res = json(r);
  assert.ok(res.video, r.out);
  assert.doesNotMatch(fs.readFileSync(path.join(run, 'composition', 'index.html'), 'utf8'), /object Object|NaN/);
});

// ---------------------------------------------------------------- "until" against a time that is only estimated

const PT = 'Primeiro você digita o seu e-mail no campo azul. Depois clica no botão verde para salvar.';
/** A run with one pt-BR UIDemoScene whose highlight goes from `at` to `until`. */
const demoRun = (at, until, voice = { voice: 'pf_dora' }) => {
  const run = newRun();
  const spec = { ...specOf({ id: 'demo', type: 'UIDemoScene', duration: 5, narration: PT, simulated: true, props: { media: 'screen', highlights: [{ at, until, box }] } }), assets: media(run), ...(voice ? { voice } : {}) };
  spec.meta.language = 'pt-BR';
  fs.writeFileSync(path.join(run, 'video.spec.json'), JSON.stringify(spec));
  return { run, spec };
};

test('an "until" that only the estimate rejects passes before the voice, and holds with the real times', { skip, timeout: 120000 }, async () => {
  const { run, spec } = demoRun(a('botão'), 5.1);
  const c = await check(run);
  assert.deepEqual(c.validation.errors, []);
  assert.deepEqual(c.direction.errors, []);
  const warning = c.validation.warnings.find((w) => w.code === 'anchor-until');
  assert.equal(warning?.path, '/scenes/0/props/highlights/0/until');
  assert.match(warning.message, /estimated/);
  const cli = aav(['spec', 'validate', run]);
  assert.equal(cli.code, 0, cli.out);
  assert.match(cli.out, /warning .*estimated/);
  // injected timings: pf_dora says "botão" at 4.93s (the test voice does not time words like it)
  const words = PT.split(' ').map((w, i) => ({ w, start: w === 'botão' ? 4.93 : i * 0.35, end: i * 0.35 + 0.3 }));
  const real = resolveAnchors(quantizeSpec({ ...spec, scenes: [{ ...spec.scenes[0], duration: 8, voiceWords: words }] }));
  assert.deepEqual(real.errors, []);
  assert.equal(real.spec.scenes[0].props.highlights[0].at, 4.93);
  assert.match(await html(real.spec, run), /<html/i);
});

test('"until" on a word said before the "at" word fails before the voice', { skip }, () => {
  for (const [at, until] of [[a('botão'), a('campo')], [a('botão'), a('botão')], [a('botão', 0.5), a('campo', 0.5)], [a('botão', 2), 2]]) {
    const { run } = demoRun(at, until);
    const r = aav(['spec', 'validate', run, '--json']);
    assert.equal(r.code, 1, r.out);
    assert.deepEqual(json(r).schema.errors.map((e) => e.code), ['anchor-until'], JSON.stringify([at, until]));
  }
});

test('an offset that may put "until" after "at" is left to the real times', { skip }, async () => {
  for (const [at, until] of [[a('botão'), a('campo', 3)], [6, a('campo')]]) {
    const { run } = demoRun(at, until);
    const c = await check(run);
    assert.deepEqual([...c.validation.errors, ...c.direction.errors], [], JSON.stringify([at, until]));
  }
});

test('without a voice the estimated times are the real ones, so "until" before "at" stays an error', { skip }, async () => {
  const withFlag = await check(demoRun(a('botão'), 1).run, { noVoice: true });
  const noVoiceSpec = await check(demoRun(a('botão'), 1, null).run);
  for (const c of [withFlag, noVoiceSpec]) assert.deepEqual(c.validation.errors.map((e) => e.code), ['anchor-until']);
});

test('"until" before "at" with the real times fails after the voice and before the render', { skip, timeout: 120000 }, () => {
  const { run } = demoRun(a('botão'), 0.5);
  const r = aav(['render', run, '--force', '--json'], { env: { AAV_VOICE_STUB: '1' } });
  assert.equal(r.code, 1, r.out);
  const res = json(r);
  assert.equal(res.message, 'a word anchor cannot be placed', r.out);
  assert.equal(res.errors[0].code, 'anchor-until');
  assert.ok(res.errors[0].message.includes(`not after "at" (${wordStart(run, 'demo', 'botão')}s)`), res.errors[0].message);
  assert.ok(!fs.existsSync(path.join(run, 'composition')) && !fs.existsSync(path.join(run, 'video.mp4')));
});
