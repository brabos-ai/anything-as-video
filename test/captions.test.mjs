import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { ROOT, aav, copySpec, hasEngine, json, tmpDir } from './helpers/run.mjs';
import { captionCues, estimateWords, sceneWords, wordCaptionCues } from '../cli/src/lib/timing.mjs';
import { CAPTION_STYLES, captionStyle } from '../cli/src/captions/index.mjs';
import { prepareNarration } from '../cli/src/lib/voice.mjs';

const KIT = path.resolve('kit/.aav');
const bullet = (narration, extra = {}) => ({ id: 'b', type: 'BulletScene', duration: 8, narration, props: { title: 'T', bullets: ['x'] }, ...extra });

test('each caption style follows the contract', () => {
  assert.deepEqual(Object.keys(CAPTION_STYLES).sort(), ['block', 'highlight', 'karaoke', 'pop']);
  for (const s of Object.values(CAPTION_STYLES)) {
    assert.equal(typeof s.summary, 'string');
    assert.equal(typeof s.words, 'boolean');
    assert.equal(typeof s.css({}), 'string');
    assert.equal(typeof s.html({ start: 0, end: 1, text: 'a b', words: [{ w: 'a', start: 0.1, end: 0.4 }, { w: 'b', start: 0.5, end: 0.9 }] }, {}), 'string');
  }
  assert.equal(captionStyle({}).style.id, 'block');
  assert.equal(captionStyle({ captions: { style: 'karaoke' } }).opts.maxWords, 6);
  assert.equal(captionStyle({ captions: { style: 'karaoke', maxWords: 3 } }).opts.maxWords, 3);
});

test('words without a voice share their caption block by letters', () => {
  const w = estimateWords('a longer word', 1, 3);
  assert.equal(w.length, 3);
  assert.equal(w[0].start, 1);
  assert.ok(w[2].end <= 3 && w[2].end > 2.8);
  assert.ok(w[1].end - w[1].start > w[0].end - w[0].start);
  const words = sceneWords(bullet('One two three. Four five.'));
  assert.deepEqual(words.map((x) => x.w), ['One', 'two', 'three.', 'Four', 'five.']);
  // the words fill the same span as the block captions
  const blocks = captionCues(bullet('One two three. Four five.'));
  assert.equal(words[0].start, blocks[0].start);
});

test('word cues: short, even, never across a sentence, timed by the voice when there is one', () => {
  const scene = bullet('Each word lights up as it is spoken. Like karaoke, but for explainers.');
  const cues = wordCaptionCues(scene, { maxWords: 4 });
  assert.deepEqual(cues.map((c) => c.text), ['Each word lights up', 'as it is spoken.', 'Like karaoke,', 'but for explainers.']);
  assert.deepEqual(wordCaptionCues(bullet('Agora a legenda acompanha a fala, palavra por palavra.'), { maxWords: 6 }).map((c) => c.text), ['Agora a legenda acompanha a fala,', 'palavra por palavra.']);
  for (const [i, c] of cues.entries()) {
    assert.ok(c.end > c.start);
    assert.ok(c.start <= c.words[0].start);
    if (cues[i + 1]) assert.ok(c.end <= cues[i + 1].start + 1e-9);
  }
  // with voiceWords, the voice's times are used as they are
  const voiced = { ...scene, voiceWords: [{ w: 'Hello', start: 0.4, end: 0.8, sentence: 0 }, { w: 'there.', start: 0.85, end: 1.3, sentence: 0 }, { w: 'Bye.', start: 2.5, end: 2.9, sentence: 1 }] };
  const vc = wordCaptionCues(voiced, { maxWords: 6 });
  assert.deepEqual(vc.map((c) => c.text), ['Hello there.', 'Bye.']);
  assert.equal(vc[0].words[1].start, 0.85);
  assert.equal(vc[1].words[0].start, 2.5);
});

test('word styles draw one span per word with an animation at the moment it is spoken', () => {
  const cue = { start: 1, end: 3, text: 'one two', words: [{ w: 'one', start: 1.2, end: 1.6 }, { w: 'two', start: 1.8, end: 2.4 }] };
  const k = CAPTION_STYLES.karaoke.html(cue, {});
  assert.equal((k.match(/class="w"/g) ?? []).length, 2);
  assert.match(k, /aav-cap-lit 0\.4s linear 0\.17s both/);
  assert.match(k, /aav-cap-lit 0\.6s linear 0\.77s both/);
  const h = CAPTION_STYLES.highlight.html(cue, {});
  assert.match(h, /aav-cap-box 0\.600s linear 0\.17s both/);
  assert.match(h, /aav-cap-box-last 1\.230s linear 0\.77s both/);
  assert.match(CAPTION_STYLES.pop.html(cue, {}), /aav-cap-pop/);
  const kc = CAPTION_STYLES.karaoke.css({ highlight: '#39e75f', uppercase: true });
  assert.match(kc, /text-transform:uppercase/);
  assert.match(kc, /to\{color:#39e75f\}/);
  assert.match(CAPTION_STYLES.karaoke.html({ ...cue, words: [{ w: '<b>', start: 1.2, end: 1.5 }] }, {}), /&lt;b&gt;/);
  assert.equal(CAPTION_STYLES.block.html({ text: 'a & b' }), '<span>a &amp; b</span>');
});

test('the voice times every caption word, the lexicon only changes what is said', () => {
  const run = tmpDir('aav-capvoice-');
  fs.mkdirSync(path.join(run, 'logs'), { recursive: true });
  process.env.AAV_VOICE_STUB = '1';
  try {
    const spec = {
      schemaVersion: 1,
      meta: { title: 'Captions', language: 'en-US', recipe: 'demo' },
      format: { preset: 'square', fps: 24 },
      voice: { engine: 'kokoro', voice: 'af_heart', lexicon: [{ match: 'aav', say: 'A A V' }] },
      captions: { style: 'karaoke' },
      evidence: [],
      scenes: [{ id: 'a', type: 'TitleScene', duration: 2, narration: 'With aav each word lights up. It follows the voice.', props: { title: 'T' } }],
    };
    const v = prepareNarration({ spec, runDir: run, kit: KIT });
    const s = v.spec.scenes[0];
    assert.deepEqual(s.voiceWords.map((w) => w.w), ['With', 'aav', 'each', 'word', 'lights', 'up.', 'It', 'follows', 'the', 'voice.']);
    assert.equal(s.wordTiming, 'stub');
    for (let i = 1; i < s.voiceWords.length; i++) assert.ok(s.voiceWords[i].start >= s.voiceWords[i - 1].start);
    // the second sentence starts after the first one ends
    assert.ok(s.voiceWords[6].start > s.voiceWords[5].end);
    const job = fs.readdirSync(path.join(run, 'audio')).filter((f) => f.endsWith('.words.json'));
    assert.equal(job.length, 2);
    const tl = JSON.parse(fs.readFileSync(path.join(run, 'audio', 'timeline.json'), 'utf8'));
    assert.equal(tl.scenes[0].words.length, 10);
    // a words file that does not match the caption words is ignored: letters instead
    for (const f of job) fs.writeFileSync(path.join(run, 'audio', f), JSON.stringify({ source: 'model', words: [{ w: 'x', start: 0, end: 1 }] }));
    const again = prepareNarration({ spec, runDir: run, kit: KIT });
    assert.equal(again.spec.scenes[0].wordTiming, 'estimated');
    assert.equal(again.spec.scenes[0].voiceWords.length, 10);
  } finally {
    delete process.env.AAV_VOICE_STUB;
  }
});

test('kokoro_tts.py pairs the phonemes with the caption words', { skip: spawnSync('python3', ['--version']).status !== 0 && 'python3 missing' }, () => {
  // as it is -> one phoneme word; 2026 -> four; "é" alone would be spelled out by espeak
  const code = `
import json, sys
sys.path.insert(0, ${JSON.stringify(path.join(KIT, 'voice'))})
import kokoro_tts as k
def timed(ps):
    out, t = [], 0.0
    for c in ps:
        out.append((c, t, t + 0.05)); t += 0.05
    return out
a = k.align_words(timed("ˈiʧ ˌæzɪtˌɪz tˈu θˈWzənd twˈɛnti sˈɪks."), ["Each", "as", "it", "is", "2026."], [2, 2, 2, 2, 18])
b = k.align_words(timed("kwˈɐ̃ŋdw ɛ fˌalˈadæ,"), ["quando", "é", "falada,"], [6, 3, 7])
print(json.dumps([a, b]))
`;
  const r = spawnSync('python3', ['-I', '-B', '-c', code], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const [a, b] = JSON.parse(r.stdout);
  assert.deepEqual(a.map((x) => x.w), ['Each', 'as', 'it', 'is', '2026.']);
  assert.ok(a[1].start < a[2].start && a[2].start < a[3].start, 'the joined phoneme word is shared');
  assert.ok(a[4].end - a[4].start > a[0].end - a[0].start, 'the number takes its four phoneme words');
  assert.ok(Math.abs(b[1].end - b[1].start - 0.05) < 1e-6);
  assert.ok(b[2].start > b[1].end - 1e-9);
});

test('a spec with a caption style composes word by word; a wrong style does not validate', { skip: !hasEngine() && 'render dependencies missing' }, () => {
  const run = copySpec(path.join(ROOT, 'examples', 'specs', 'valid', 'tour'));
  const file = path.join(run, 'video.spec.json');
  const spec = JSON.parse(fs.readFileSync(file, 'utf8'));
  fs.writeFileSync(file, JSON.stringify({ ...spec, captions: { style: 'highlight', highlight: '#FBBF24' } }));
  const r = aav(['compose', run, '--json']);
  assert.equal(r.code, 0, r.out);
  const html = fs.readFileSync(path.join(run, 'composition', 'index.html'), 'utf8');
  assert.match(html, /class="clip aav-cap aav-cap-highlight"/);
  assert.match(html, /@keyframes aav-cap-box\{/);
  assert.ok((html.match(/<span class="w" style="animation:aav-cap-box/g) ?? []).length > 20);
  fs.writeFileSync(file, JSON.stringify({ ...spec, captions: { style: 'neon' } }));
  const bad = json(aav(['spec', 'validate', run, '--json']));
  assert.notEqual(bad.status, 'ok');
  assert.match(JSON.stringify(bad), /captions/);
});
