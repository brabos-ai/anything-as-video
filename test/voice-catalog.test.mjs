import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { run } from '../cli/src/lib/util.mjs';
import { validateSpec } from '../cli/src/lib/spec.mjs';
import { checkVoice, defaultVoice, foreignWords, loadLexicon, spokenText, voiceCatalog, voiceInfo, voiceLock, voiceStatus } from '../cli/src/lib/voice.mjs';
import { tmpDir } from './helpers/run.mjs';

// Voice catalog by language: the voice must speak the video language.
// Portuguese narrations below are pt-BR test inputs on purpose.
const KIT = path.resolve('kit/.eav');

function spec(language, voice, narration = language === 'pt-BR' ? 'Uma cena curta.' : 'A short scene.') {
  const v = { engine: 'kokoro' };
  if (voice !== undefined) v.voice = voice;
  return {
    schemaVersion: 1,
    meta: { title: 'Test', language, recipe: 'demo' },
    format: { preset: 'square', fps: 24 },
    theme: 'default',
    voice: v,
    assets: [],
    evidence: [],
    scenes: [{ id: 'a', type: 'TitleScene', duration: 3, narration, props: { title: 'Test' } }],
  };
}

const codes = (r) => [...r.errors, ...r.warnings].map((e) => e.code);

test('catalog: every voice is in the lock, the default is recommended and no voice is in two languages', () => {
  const cat = voiceCatalog(KIT);
  const lock = voiceLock(KIT);
  const seen = new Set();
  for (const [language, entry] of Object.entries(cat.languages)) {
    const def = entry.voices.find((v) => v.id === entry.default);
    assert.ok(def, `${language}: the default voice ${entry.default} is in the list`);
    assert.equal(def.use, 'recommended');
    for (const v of entry.voices) {
      assert.equal(lock.model.voices[v.id]?.language, language, `${v.id} is in voice.lock.json as ${language}`);
      assert.ok(!seen.has(v.id), `${v.id} appears in only one language`);
      seen.add(v.id);
      assert.ok(['recommended', 'alternative', 'avoid'].includes(v.use));
      assert.ok(v.why.length > 10, `${v.id} says why`);
    }
  }
  assert.equal(defaultVoice(KIT, 'pt-BR'), 'pm_alex');
  assert.equal(defaultVoice(KIT, 'en-US'), 'af_heart');
  assert.equal(voiceInfo(KIT, 'pf_dora').language, 'pt-BR');
  assert.equal(voiceInfo(KIT, 'pf_dora').kokoroLang, 'pt-br');
  assert.equal(voiceInfo(KIT, 'af_heart').language, 'en-US');
  assert.equal(voiceInfo(KIT, 'xx_none'), null);
  // every language the schema accepts has voices in the catalog
  const schema = JSON.parse(fs.readFileSync(path.join(KIT, 'schemas', 'video.spec.schema.json'), 'utf8'));
  for (const lang of schema.properties.meta.properties.language.enum) assert.ok(cat.languages[lang], `catalog has ${lang}`);
});

test('validate: a voice from another language is an error, a character voice is a warning, no voice uses the default', () => {
  const runDir = tmpDir('eav-voice-cat-');
  const v = (s) => validateSpec(s, { kit: KIT, runDir });
  let r = v(spec('pt-BR', 'af_heart'));
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => e.code === 'voice-language' && /af_heart.*en-US.*pt-BR/.test(e.message)), JSON.stringify(r.errors));
  r = v(spec('en-US', 'pf_dora', 'A short scene.'));
  assert.ok(r.errors.some((e) => e.code === 'voice-language'));
  r = v(spec('pt-BR', 'zz_nobody'));
  assert.ok(r.errors.some((e) => e.code === 'voice-unknown'));
  r = v(spec('pt-BR', 'pm_santa'));
  assert.equal(r.ok, true);
  assert.ok(r.warnings.some((e) => e.code === 'voice-avoid'));
  for (const [lang, voice] of [['pt-BR', 'pm_alex'], ['pt-BR', 'pf_dora'], ['pt-BR', undefined], ['pt-BR', null], ['en-US', 'af_heart'], ['en-US', 'am_michael']]) {
    r = v(spec(lang, voice, lang === 'pt-BR' ? 'Uma cena curta.' : 'A short scene.'));
    assert.equal(r.ok, true, `${lang} ${voice}: ${JSON.stringify(r.errors)}`);
    assert.deepEqual(codes(r), []);
  }
});

test('pt-BR: a foreign word missing from the lexicon is a warning; the video lexicon fixes it', () => {
  const lex = loadLexicon(KIT, 'pt-br');
  assert.deepEqual(foreignWords('O deploy do Kubernetes saiu no GitHub com um novo Dockerfile.', lex), ['Kubernetes', 'Dockerfile']);
  assert.deepEqual(foreignWords('Café com pão, papel e vídeo em 2026.', lex), []);
  assert.deepEqual(foreignWords('O SLA do time caiu.', lex), ['SLA']);
  const s = spec('pt-BR', 'pm_alex', 'Rodamos tudo no Kubernetes.');
  let r = checkVoice(s, KIT);
  assert.ok(r.warnings.some((w) => w.code === 'voice-foreign-word' && /Kubernetes/.test(w.message)));
  s.voice.lexicon = [{ match: 'Kubernetes', say: 'cubernétis' }];
  r = checkVoice(s, KIT);
  assert.deepEqual(codes(r), []);
  // in English there is no foreign-word warning
  assert.deepEqual(codes(checkVoice(spec('en-US', 'af_heart', 'We ship Kubernetes on GitHub.'), KIT)), []);
});

test('the video lexicon overrides the kit and the longest term wins', () => {
  const kitOnly = loadLexicon(KIT, 'pt-br');
  assert.equal(spokenText('O Claude Code e o Claude abriram o PR.', kitOnly), 'O clóud côud e o clóud abriram o pê érre.');
  const lex = loadLexicon(KIT, 'pt-br', [{ match: 'PR', say: 'pull request' }, { match: 'Kubernetes', say: 'cubernétis' }]);
  assert.equal(spokenText('O PR sobe o Kubernetes.', lex), 'O pull request sobe o cubernétis.');
  const ci = loadLexicon(KIT, 'pt-br', [{ match: 'docker', say: 'dóquer', ignoreCase: true }]);
  assert.equal(spokenText('Docker e docker.', ci), 'dóquer e dóquer.');
  assert.equal(spokenText('Run eav.', loadLexicon(KIT, 'en-us')), 'Run E A V.');
});

const st = voiceStatus();
const noVoice = st.ready ? false : `voice not installed (${st.detail})`;
test('pt-BR phonemes come out as in Kokoro training (dʒ becomes ʤ, tʃ becomes ʧ)', { skip: noVoice }, () => {
  const ph = (g2p) => {
    const r = run(st.python, ['-I', path.join(KIT, 'voice', 'kokoro_tts.py'), 'phonemes', 'pt-br', 'Claude Code: dia de teste', g2p]);
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout).phonemes;
  };
  const misaki = ph('misaki');
  assert.match(misaki, /ʤ/);
  assert.match(misaki, /ʧ/);
  assert.doesNotMatch(misaki, /dʒ|tʃ|\^/);
  assert.match(ph('espeak'), /dʒ/);
});
