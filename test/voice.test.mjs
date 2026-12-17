import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { eav, fakeHome, hasEngine, json, sh, tmpDir } from './helpers/run.mjs';
import { narrationSentences } from '../cli/src/lib/timing.mjs';
import { loadLexicon, mixNarration, modelSources, prepareNarration, readWav, spokenText, voiceLanguage, voiceLock, writeWav } from '../cli/src/lib/voice.mjs';

// A voz de verdade (Kokoro) precisa do modelo, baixado pelo "eav setup --voice".
// Estes testes usam EAV_VOICE_STUB=1: um tom por palavra, só para conferir tempo, legenda e mixagem.
const KIT = path.resolve('kit/.eav');

function voiceSpec() {
  return {
    schemaVersion: 1,
    meta: { title: 'Teste de voz', language: 'pt-BR', recipe: 'demonstracao' },
    format: { preset: 'square', fps: 24 },
    theme: 'default',
    voice: { engine: 'kokoro', voice: 'pf_dora' },
    assets: [],
    evidence: [{ id: 'ev', type: 'observed', claim: 'teste', ref: { label: 'teste' } }],
    scenes: [
      { id: 'a', type: 'TitleScene', duration: 2, narration: 'Uma cena curta com uma narração bem mais longa do que ela, que precisa alongar a cena.', props: { kicker: 'voz', title: 'Teste de voz' } },
      { id: 'b', type: 'BulletScene', duration: 6, evidenceIds: ['ev'], narration: 'Dois pontos. Primeiro e segundo.', props: { title: 'Pontos', bullets: ['Primeiro', 'Segundo'] } },
      { id: 'c', type: 'TitleScene', duration: 2, props: { title: 'Sem narração' } },
    ],
  };
}

test('frases e blocos de legenda', () => {
  const s = narrationSentences('Primeira frase curta. Segunda frase com bem mais do que doze palavras para obrigar a quebra em dois blocos.');
  assert.equal(s.length, 2);
  assert.deepEqual(s[0].chunks, ['Primeira frase curta.']);
  assert.equal(s[1].chunks.length, 2);
  assert.equal(s[1].chunks.join(' '), s[1].text);
  assert.equal(voiceLanguage('pf_dora'), 'pt-br');
  assert.equal(voiceLanguage('af_heart'), 'en-us');
});

test('sem setup, a voz aparece como não instalada e o render falha na etapa voice', () => {
  const { env } = fakeHome();
  const run = tmpDir('eav-voice-');
  fs.writeFileSync(path.join(run, 'video.spec.json'), JSON.stringify(voiceSpec()));
  const r = eav(['render', run, '--json'], { env: { ...env, EAV_VOICE_STUB: '', EAV_VOICE_DIR: path.join(run, 'sem-voz') } });
  const res = json(r);
  if (res.step === 'voice') {
    assert.equal(res.status, 'failed');
    assert.match(res.message, /voz não está instalada/);
    assert.match(res.next, /eav setup --voice/);
  } else assert.match(res.message, /dependências|engine/i);
});

test('narração alonga a cena, cronometra legendas e mixa a trilha', () => {
  const run = tmpDir('eav-voice-');
  fs.mkdirSync(path.join(run, 'logs'), { recursive: true });
  process.env.EAV_VOICE_STUB = '1';
  try {
    const v = prepareNarration({ spec: voiceSpec(), runDir: run, kit: KIT });
    const [a, b, c] = v.spec.scenes;
    assert.ok(a.duration > 2, `cena a deveria crescer, ficou ${a.duration}`);
    assert.equal(b.duration, 6, 'cena com folga mantém a duração');
    assert.equal(c.duration, 2);
    assert.deepEqual(c.voiceCues, []);
    // legendas dentro da cena, em ordem, sem buraco dentro da frase
    for (const s of [a, b]) {
      let prev = 0;
      for (const cue of s.voiceCues) {
        assert.ok(cue.start >= prev - 1e-9 && cue.end > cue.start && cue.end <= s.duration, JSON.stringify(cue));
        prev = cue.end;
      }
    }
    assert.equal(a.voiceCues.length, 2, 'frase longa vira dois blocos de legenda');
    assert.equal(a.voiceCues[0].end, a.voiceCues[1].start);
    // linha do tempo: cena b começa onde a termina
    assert.equal(v.timeline.find((x) => x.scene === 'b').start, a.duration);
    const total = a.duration + b.duration + c.duration;
    const wav = mixNarration({ timeline: v.timeline, duration: total, runDir: run, out: path.join(run, 'audio', 'mix.wav') });
    const w = readWav(wav);
    assert.equal(w.samples.length, Math.ceil(total * 24000));
    const at = (sec) => Math.abs(w.samples[Math.round(sec * 24000)]);
    const firstB = v.timeline.find((x) => x.scene === 'b');
    const mid = firstB.start + (firstB.sentences[0].start + firstB.sentences[0].end) / 2;
    assert.ok([0, 1, 2, 3, 4, 5].some((k) => at(mid + k / 24000) > 0), 'há som no meio da fala');
    assert.equal(at(0.1), 0, 'silêncio antes da primeira fala');
    // reaproveita os WAV quando o texto não muda
    const before = fs.readdirSync(path.join(run, 'audio')).filter((f) => f.endsWith('.wav')).length;
    prepareNarration({ spec: voiceSpec(), runDir: run, kit: KIT });
    assert.equal(fs.readdirSync(path.join(run, 'audio')).filter((f) => f.endsWith('.wav')).length, before);
  } finally {
    delete process.env.EAV_VOICE_STUB;
  }
});

test('wav: escreve e lê de volta', () => {
  const f = path.join(tmpDir('eav-wav-'), 'x.wav');
  writeWav(f, Int16Array.from([0, 1000, -1000, 32767]));
  assert.deepEqual([...readWav(f).samples], [0, 1000, -1000, 32767]);
});

const skip = process.env.EAV_SKIP_E2E === '1' ? 'EAV_SKIP_E2E=1' : !hasEngine() ? 'sem dependências de render' : false;
test('render com voz: MP4 com AAC, legendas na fala e QA aprovado', { skip, timeout: 600000 }, () => {
  const run = tmpDir('eav-voice-e2e-');
  fs.writeFileSync(path.join(run, 'video.spec.json'), JSON.stringify(voiceSpec()));
  const r = eav(['render', run, '--quality', 'draft', '--json'], { env: { EAV_VOICE_STUB: '1' }, timeout: 600000 });
  const res = json(r);
  assert.equal(res.status, 'done', r.out);
  assert.equal(res.voice.test, true);
  const probe = JSON.parse(sh('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', res.video]).stdout);
  const a = probe.streams.find((s) => s.codec_type === 'audio');
  assert.equal(a.codec_name, 'aac');
  assert.ok(Math.abs(Number(a.duration) - Number(probe.format.duration)) <= 0.3);
  const qa = JSON.parse(fs.readFileSync(res.qaReport, 'utf8'));
  assert.equal(qa.status, 'passed');
  assert.ok(qa.checks.find((c) => c.id === 'voice-engine' && !c.ok), 'QA avisa que a voz é de teste');
  assert.ok(qa.checks.find((c) => c.id === 'voice-language' && c.ok), 'QA confere que a voz é do idioma do vídeo');
  const srt = fs.readFileSync(path.join(run, 'captions.srt'), 'utf8');
  const tl = JSON.parse(fs.readFileSync(path.join(run, 'audio', 'timeline.json'), 'utf8'));
  assert.match(srt, new RegExp(`00:00:00,${String(Math.round(tl.scenes[0].cues[0].start * 1000)).padStart(3, '0')} -->`));
});

test('léxico: siglas que o espeak lê errado viram letras, só no áudio', () => {
  const lex = loadLexicon(KIT, 'pt-br');
  assert.equal(spokenText('O CI verde e o QA confere o JSON.', lex), 'O cê i verde e o quê a confere o djêison.');
  assert.equal(spokenText('Um comando, o eav, e a CLI.', lex), 'Um comando, o é a vê, e a cê éle i.');
  assert.equal(spokenText('Este PR tira o everything-as-video do papel.', lex), 'Este pê érre tira o évritin éz vídeo do papel.');
  // palavra inteira: nada muda dentro de outra palavra
  assert.equal(spokenText('CIDADE, eavx, x-eav e CLI-tool.', lex), 'CIDADE, eavx, x-eav e CLI-tool.');
  assert.deepEqual(loadLexicon(KIT, 'xx-yy'), []);
});

test('fontes do modelo: GitHub primeiro, com hashes fixos; EAV_VOICE_SOURCE escolhe uma', () => {
  const lock = voiceLock(KIT);
  const all = modelSources(lock);
  assert.deepEqual(all.map((s) => s.name), ['github', 'huggingface']);
  const gh = all[0];
  assert.equal(gh.repo, 'thewh1teagle/kokoro-onnx');
  assert.match(gh.files.model.sha256, /^[0-9a-f]{64}$/);
  assert.match(gh.files.voices.sha256, /^[0-9a-f]{64}$/);
  process.env.EAV_VOICE_SOURCE = 'huggingface';
  try {
    assert.deepEqual(modelSources(lock).map((s) => s.name), ['huggingface']);
    process.env.EAV_VOICE_SOURCE = 'nada';
    assert.throws(() => modelSources(lock), /não existe no lock/);
  } finally {
    delete process.env.EAV_VOICE_SOURCE;
  }
  // lock antigo (v1, sem sources) ainda funciona como Hugging Face
  const v1 = { model: { source: 'https://huggingface.co', repo: 'onnx-community/Kokoro-82M-v1.0-ONNX', revision: null, files: { model: { path: 'onnx/model.onnx', sha256: null } }, voices: {} } };
  assert.equal(modelSources(v1)[0].kind, 'huggingface');
});
