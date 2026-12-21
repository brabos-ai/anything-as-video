import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { aav, fakeHome, hasEngine, json, sh, tmpDir } from './helpers/run.mjs';
import { narrationSentences } from '../cli/src/lib/timing.mjs';
import { loadLexicon, mixNarration, modelSources, prepareNarration, pythonAtLeast, pythonFits, pythonWanted, readWav, spokenText, voiceLanguage, voiceLock, writeWav } from '../cli/src/lib/voice.mjs';

// The real voice (Kokoro) needs the model, downloaded by "aav setup --voice".
// These tests use AAV_VOICE_STUB=1: one tone per word, just to check timing, captions and mixing.
const KIT = path.resolve('kit/.aav');

function voiceSpec() {
  return {
    schemaVersion: 1,
    meta: { title: 'Voice test', language: 'en-US', recipe: 'demo' },
    format: { preset: 'square', fps: 24 },
    theme: 'default',
    voice: { engine: 'kokoro', voice: 'af_heart' },
    assets: [],
    evidence: [{ id: 'ev', type: 'observed', claim: 'test', ref: { label: 'test' } }],
    scenes: [
      { id: 'a', type: 'TitleScene', duration: 2, narration: 'A short scene with a narration much longer than the scene itself, which needs to stretch the scene.', props: { kicker: 'voice', title: 'Voice test' } },
      { id: 'b', type: 'BulletScene', duration: 6, evidenceIds: ['ev'], narration: 'Two points. First and second.', props: { title: 'Points', bullets: ['First', 'Second'] } },
      { id: 'c', type: 'TitleScene', duration: 2, props: { title: 'No narration' } },
    ],
  };
}

test('sentences and caption blocks', () => {
  const s = narrationSentences('First short sentence. Second sentence with many more than twelve words to force a split into two blocks.');
  assert.equal(s.length, 2);
  assert.deepEqual(s[0].chunks, ['First short sentence.']);
  assert.equal(s[1].chunks.length, 2);
  assert.equal(s[1].chunks.join(' '), s[1].text);
  assert.equal(voiceLanguage('pf_dora'), 'pt-br');
  assert.equal(voiceLanguage('af_heart'), 'en-us');
});

test('without setup, the voice shows as not installed and render fails at the voice step', () => {
  const { env } = fakeHome();
  const run = tmpDir('aav-voice-');
  fs.writeFileSync(path.join(run, 'video.spec.json'), JSON.stringify(voiceSpec()));
  const r = aav(['render', run, '--json'], { env: { ...env, AAV_VOICE_STUB: '', AAV_VOICE_DIR: path.join(run, 'no-voice') } });
  const res = json(r);
  if (res.step === 'voice') {
    assert.equal(res.status, 'failed');
    assert.match(res.message, /voice is not installed/);
    assert.match(res.next, /aav setup --voice/);
  } else assert.match(res.message, /dependencies|engine/i);
});

test('narration stretches the scene, times the captions and mixes the track', () => {
  const run = tmpDir('aav-voice-');
  fs.mkdirSync(path.join(run, 'logs'), { recursive: true });
  process.env.AAV_VOICE_STUB = '1';
  try {
    const v = prepareNarration({ spec: voiceSpec(), runDir: run, kit: KIT });
    const [a, b, c] = v.spec.scenes;
    assert.ok(a.duration > 2, `scene a should grow, got ${a.duration}`);
    assert.equal(b.duration, 6, 'a scene with room to spare keeps its duration');
    assert.equal(c.duration, 2);
    assert.deepEqual(c.voiceCues, []);
    // captions inside the scene, in order, with no gap inside a sentence
    for (const s of [a, b]) {
      let prev = 0;
      for (const cue of s.voiceCues) {
        assert.ok(cue.start >= prev - 1e-9 && cue.end > cue.start && cue.end <= s.duration, JSON.stringify(cue));
        prev = cue.end;
      }
    }
    assert.equal(a.voiceCues.length, 2, 'a long sentence becomes two caption blocks');
    assert.equal(a.voiceCues[0].end, a.voiceCues[1].start);
    // timeline: scene b starts where a ends
    assert.equal(v.timeline.find((x) => x.scene === 'b').start, a.duration);
    const total = a.duration + b.duration + c.duration;
    const wav = mixNarration({ timeline: v.timeline, duration: total, runDir: run, out: path.join(run, 'audio', 'mix.wav') });
    const w = readWav(wav);
    assert.equal(w.samples.length, Math.ceil(total * 24000));
    const at = (sec) => Math.abs(w.samples[Math.round(sec * 24000)]);
    const firstB = v.timeline.find((x) => x.scene === 'b');
    const mid = firstB.start + (firstB.sentences[0].start + firstB.sentences[0].end) / 2;
    assert.ok([0, 1, 2, 3, 4, 5].some((k) => at(mid + k / 24000) > 0), 'there is sound in the middle of the speech');
    assert.equal(at(0.1), 0, 'silence before the first line');
    // reuses the WAVs when the text does not change
    const before = fs.readdirSync(path.join(run, 'audio')).filter((f) => f.endsWith('.wav')).length;
    prepareNarration({ spec: voiceSpec(), runDir: run, kit: KIT });
    assert.equal(fs.readdirSync(path.join(run, 'audio')).filter((f) => f.endsWith('.wav')).length, before);
  } finally {
    delete process.env.AAV_VOICE_STUB;
  }
});

test('wav: writes and reads back', () => {
  const f = path.join(tmpDir('aav-wav-'), 'x.wav');
  writeWav(f, Int16Array.from([0, 1000, -1000, 32767]));
  assert.deepEqual([...readWav(f).samples], [0, 1000, -1000, 32767]);
});

const skip = process.env.AAV_SKIP_E2E === '1' ? 'AAV_SKIP_E2E=1' : !hasEngine() ? 'no render dependencies' : false;
test('render with voice: MP4 with AAC, captions on the speech and QA passed', { skip, timeout: 600000 }, () => {
  const run = tmpDir('aav-voice-e2e-');
  fs.writeFileSync(path.join(run, 'video.spec.json'), JSON.stringify(voiceSpec()));
  const r = aav(['render', run, '--quality', 'draft', '--json'], { env: { AAV_VOICE_STUB: '1' }, timeout: 600000 });
  const res = json(r);
  assert.equal(res.status, 'done', r.out);
  assert.equal(res.voice.test, true);
  const probe = JSON.parse(sh('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', res.video]).stdout);
  const a = probe.streams.find((s) => s.codec_type === 'audio');
  assert.equal(a.codec_name, 'aac');
  assert.ok(Math.abs(Number(a.duration) - Number(probe.format.duration)) <= 0.3);
  const qa = JSON.parse(fs.readFileSync(res.qaReport, 'utf8'));
  assert.equal(qa.status, 'passed');
  assert.ok(qa.checks.find((c) => c.id === 'voice-engine' && !c.ok), 'QA warns that the voice is a test voice');
  assert.ok(qa.checks.find((c) => c.id === 'voice-language' && c.ok), 'QA checks that the voice matches the video language');
  const srt = fs.readFileSync(path.join(run, 'captions.srt'), 'utf8');
  const tl = JSON.parse(fs.readFileSync(path.join(run, 'audio', 'timeline.json'), 'utf8'));
  assert.match(srt, new RegExp(`00:00:00,${String(Math.round(tl.scenes[0].cues[0].start * 1000)).padStart(3, '0')} -->`));
});

// The inputs below are pt-BR on purpose: they test the pt-BR lexicon.
test('lexicon: acronyms that espeak misreads become letters, only in the audio', () => {
  const lex = loadLexicon(KIT, 'pt-br');
  assert.equal(spokenText('O CI verde e o QA confere o JSON.', lex), 'O cê i verde e o quê a confere o djêison.');
  assert.equal(spokenText('Um comando, o aav, e a CLI.', lex), 'Um comando, o á á vê, e a cê éle i.');
  assert.equal(spokenText('Este PR tira o anything-as-video do papel.', lex), 'Este pê érre tira o énitin éz vídeo do papel.');
  // whole word: nothing changes inside another word
  assert.equal(spokenText('CIDADE, aavx, x-aav e CLI-tool.', lex), 'CIDADE, aavx, x-aav e CLI-tool.');
  assert.deepEqual(loadLexicon(KIT, 'xx-yy'), []);
});

test('model sources: GitHub first, with pinned hashes; AAV_VOICE_SOURCE picks one', () => {
  const lock = voiceLock(KIT);
  const all = modelSources(lock);
  assert.deepEqual(all.map((s) => s.name), ['github', 'huggingface']);
  const gh = all[0];
  assert.equal(gh.repo, 'thewh1teagle/kokoro-onnx');
  assert.match(gh.files.model.sha256, /^[0-9a-f]{64}$/);
  assert.match(gh.files.voices.sha256, /^[0-9a-f]{64}$/);
  process.env.AAV_VOICE_SOURCE = 'huggingface';
  try {
    assert.deepEqual(modelSources(lock).map((s) => s.name), ['huggingface']);
    process.env.AAV_VOICE_SOURCE = 'nothing';
    assert.throws(() => modelSources(lock), /is not in the lock/);
  } finally {
    delete process.env.AAV_VOICE_SOURCE;
  }
  // old lock (v1, no sources) still works as Hugging Face
  const v1 = { model: { source: 'https://huggingface.co', repo: 'onnx-community/Kokoro-82M-v1.0-ONNX', revision: null, files: { model: { path: 'onnx/model.onnx', sha256: null } }, voices: {} } };
  assert.equal(modelSources(v1)[0].kind, 'huggingface');
});

test('python range: the voice stops at 3.13 (kokoro-onnx), documents accept 3.14, 3.14 sorts above 3.9', () => {
  const voice = JSON.parse(fs.readFileSync(path.join(KIT, 'voice', 'voice.lock.json'), 'utf8'));
  const docs = JSON.parse(fs.readFileSync(path.join(KIT, 'docs', 'docs.lock.json'), 'utf8'));
  assert.equal(pythonFits('3.13', voice), true);
  assert.equal(pythonFits('3.14', voice), false);
  assert.equal(pythonFits('3.14', docs), true);
  assert.equal(pythonFits('3.9', docs), false);
  assert.equal(pythonAtLeast('3.14', '3.9'), true);
  assert.equal(pythonWanted(voice), '3.12 or 3.13');
  assert.equal(pythonWanted(docs), '3.12, 3.13 or 3.14');
});
