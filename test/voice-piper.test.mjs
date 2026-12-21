import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { validateSpec } from '../cli/src/lib/spec.mjs';
import { checkVoice, prepareNarration, readWav, voiceCatalog, voiceInfo, voiceLock, voiceStatus } from '../cli/src/lib/voice.mjs';
import { tmpDir } from './helpers/run.mjs';

// Optional Piper voice (piper_faber): catalog, lock, validation and the runner's pure parts.
// Portuguese narrations below are pt-BR test inputs on purpose.
const KIT = path.resolve('kit/.aav');
const SHA = /^[0-9a-f]{64}$/;
const noPython = spawnSync('python3', ['--version']).status !== 0 && 'python3 missing';

function spec(voice) {
  return {
    schemaVersion: 1,
    meta: { title: 'Teste', language: 'pt-BR', recipe: 'demo' },
    format: { preset: 'square', fps: 24 },
    theme: 'default',
    voice,
    assets: [],
    evidence: [],
    scenes: [{ id: 'a', type: 'TitleScene', duration: 3, narration: 'Uma cena curta, com a voz do Piper.', props: { title: 'Teste' } }],
  };
}

const codes = (r) => [...r.errors, ...r.warnings].map((e) => e.code);

test('lock: each Piper voice comes from a GitHub release with every file pinned, and says its license', () => {
  const lock = voiceLock(KIT);
  const voices = Object.entries(lock.piper.voices);
  assert.ok(voices.length >= 1);
  for (const [id, v] of voices) {
    assert.equal(v.source.kind, 'github-release', id);
    assert.match(v.source.sha256, SHA, `${id}: archive sha256`);
    assert.ok(v.source.hosts.every((h) => /github(usercontent)?\.com$/.test(h)), `${id}: GitHub hosts only`);
    for (const k of ['model', 'config', 'card']) {
      assert.match(v.files[k].sha256, SHA, `${id}: ${k} sha256`);
      assert.ok(!path.isAbsolute(v.files[k].path) && !v.files[k].path.includes('..'), `${id}: ${k} path stays inside`);
    }
    assert.ok(v.license.length > 20, `${id}: says its license`);
    assert.equal(typeof v.commercialUse, 'boolean');
  }
  assert.equal(lock.piper.voices.piper_faber.commercialUse, false);
});

test('catalog: piper_faber is an optional pt-BR Piper voice, never the default', () => {
  const pt = voiceCatalog(KIT).languages['pt-BR'];
  assert.notEqual(pt.default, 'piper_faber');
  const info = voiceInfo(KIT, 'piper_faber');
  assert.equal(info.engine, 'piper');
  assert.equal(info.language, 'pt-BR');
  assert.equal(info.g2p, 'espeak');
  assert.equal(info.commercialUse, false);
  assert.equal(voiceInfo(KIT, 'pm_alex').engine, 'kokoro');
});

test('validate: piper_faber passes with a license warning; a wrong engine or language is an error', () => {
  const runDir = tmpDir('aav-voice-piper-');
  const ok = validateSpec(spec({ engine: 'piper', voice: 'piper_faber' }), { kit: KIT, runDir });
  assert.equal(ok.errors.length, 0, JSON.stringify(ok.errors));
  assert.ok(codes(checkVoice(spec({ voice: 'piper_faber' }), KIT)).includes('voice-license'));
  assert.ok(codes(checkVoice(spec({ engine: 'kokoro', voice: 'piper_faber' }), KIT)).includes('voice-engine'));
  assert.ok(codes(checkVoice(spec({ engine: 'piper', voice: 'pm_alex' }), KIT)).includes('voice-engine'));
  const en = { ...spec({ voice: 'piper_faber' }), meta: { title: 'Test', language: 'en-US', recipe: 'demo' } };
  assert.ok(codes(checkVoice(en, KIT)).includes('voice-language'));
  assert.ok(!codes(checkVoice(spec({ engine: 'kokoro', voice: 'pm_alex' }), KIT)).includes('voice-license'));
});

test('narration: without the Piper voice installed, render stops with the setup hint', () => {
  const home = tmpDir('aav-voice-piper-home-');
  const dir = path.join(home, 'voice');
  fs.mkdirSync(path.join(dir, 'venv', 'bin'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'venv', 'Scripts'), { recursive: true });
  for (const f of ['venv/bin/python', 'venv/Scripts/python.exe', 'model.onnx', 'voices.bin']) fs.writeFileSync(path.join(dir, f), '');
  fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ model: { path: 'model.onnx', repo: 'r', revision: 'v' }, voicesFile: 'voices.bin', voices: ['pm_alex'] }));
  const runDir = tmpDir('aav-voice-piper-run-');
  fs.mkdirSync(path.join(runDir, 'logs'), { recursive: true });
  process.env.AAV_VOICE_DIR = dir;
  try {
    assert.throws(() => prepareNarration({ spec: spec({ voice: 'piper_faber' }), runDir, kit: KIT }), (e) => e.code === 'voice-missing' && /--piper/.test(e.hint));
  } finally {
    delete process.env.AAV_VOICE_DIR;
  }
});

test('narration: the test voice speaks piper_faber with word timings', () => {
  const runDir = tmpDir('aav-voice-piper-stub-');
  fs.mkdirSync(path.join(runDir, 'logs'), { recursive: true });
  process.env.AAV_VOICE_STUB = '1';
  try {
    const out = prepareNarration({ spec: spec({ engine: 'piper', voice: 'piper_faber' }), runDir, kit: KIT });
    assert.equal(out.voice, 'piper_faber');
    assert.ok(out.spec.scenes[0].voiceWords.length > 3);
  } finally {
    delete process.env.AAV_VOICE_STUB;
  }
});

test('piper_tts.py: adds the duration output to the model and builds Piper ids', { skip: noPython }, () => {
  // A hand-made ONNX ModelProto: ir_version, then a graph with a Ceil node, an initializer and one output.
  const code = `
import json, sys
sys.path.insert(0, ${JSON.stringify(path.join(KIT, 'voice'))})
import piper_tts as p
ld = p._ld
v = p._enc_varint
node = ld(1, b"x") + ld(2, b"/Ceil_output_0") + ld(3, b"/Ceil") + ld(4, b"Ceil")
other = ld(1, b"/Ceil_output_0") + ld(2, b"y") + ld(4, b"Relu")
init = ld(8, b"w") + bytes([0x08, 0x01]) + ld(9, bytes(300))  # a tensor that must be skipped intact
graph = ld(1, node) + ld(1, other) + ld(5, init) + ld(12, ld(1, b"output"))
model = bytes([0x08, 0x07]) + ld(7, graph) + ld(8, bytes([0x10, 0x0d]))
out, name = p.duration_output(model)
outs = []
for n, wt, s, e, _ in p._fields(out):
    if n == 7:
        for gn, gwt, gs, ge, _ in p._fields(out, s, e):
            if gn == 12:
                outs.append(next(bytes(out[fs:fe]).decode() for fn, _, fs, fe, _ in p._fields(out, gs, ge) if fn == 1))
tail_kept = out.endswith(ld(8, bytes([0x10, 0x0d])))
none = p.duration_output(bytes([0x08, 0x07]) + ld(7, ld(1, other)))
cfg = {"phoneme_id_map": {"^": [1], "$": [2], "_": [0], "a": [14], "b": [15], " ": [3]}, "phoneme_map": {"c": ["b"]}}
ids, owners = p.to_ids(list("ab a"), cfg)
print(json.dumps({"name": name, "outs": outs, "tail": tail_kept, "none": none[1], "ids": ids, "owners": owners}))
`;
  const r = spawnSync('python3', ['-I', '-B', '-c', code], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const got = JSON.parse(r.stdout);
  assert.equal(got.name, '/Ceil_output_0');
  assert.deepEqual(got.outs, ['output', '/Ceil_output_0']);
  assert.ok(got.tail, 'fields after the graph are kept');
  assert.equal(got.none, null, 'a model without one Ceil gets no timings');
  assert.deepEqual(got.ids, [1, 0, 14, 0, 15, 0, 3, 0, 14, 0, 2]);
  assert.deepEqual(got.owners, [null, null, 0, null, 1, null, 2, null, 3, null, null]);
});

const real = voiceStatus();
test('narration with the installed piper_faber: 24 kHz speech and word timings from the model', { skip: !(real.ready && real.piper?.includes('piper_faber')) && 'Piper voice not installed (aav setup --voice --piper)', timeout: 300000 }, () => {
  const runDir = tmpDir('aav-voice-piper-real-');
  fs.mkdirSync(path.join(runDir, 'logs'), { recursive: true });
  const out = prepareNarration({ spec: spec({ engine: 'piper', voice: 'piper_faber' }), runDir, kit: KIT });
  assert.match(out.engine, /^piper:piper_faber@/);
  const scene = out.spec.scenes[0];
  assert.equal(scene.wordTiming, 'model');
  assert.deepEqual(scene.voiceWords.map((w) => w.w), ['Uma', 'cena', 'curta,', 'com', 'a', 'voz', 'do', 'Piper.']);
  for (let i = 1; i < scene.voiceWords.length; i++) assert.ok(scene.voiceWords[i].start >= scene.voiceWords[i - 1].start);
  const wav = readWav(path.join(runDir, out.timeline[0].sentences[0].file));
  assert.equal(wav.rate, 24000);
  assert.ok(wav.samples.length / wav.rate > 1);
});
