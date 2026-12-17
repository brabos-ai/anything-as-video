import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { FAKE_TOKEN, makePrRepo } from './fixtures/pr-repo.mjs';
import { eav, json, tmpDir, walkFiles } from './helpers/run.mjs';

function noTokenIn(dir) {
  const leaks = walkFiles(dir).filter((f) => fs.readFileSync(f).includes(FAKE_TOKEN));
  assert.deepEqual(leaks.map((f) => path.relative(dir, f)), [], 'o token plantado vazou');
}

test('eav plan --pr coleta o diff, mascara o token plantado e gera rascunho válido', () => {
  const repo = tmpDir('eav-fx-');
  makePrRepo(repo);
  const out = path.join(tmpDir('eav-runs-'), 'pr');
  const r = eav(['plan', '--pr', 'main..feature/signup-validation', '--repo', repo, '--draft', '--out', out, '--json']);
  assert.equal(r.code, 0, r.out);
  const res = json(r);
  assert.equal(res.status, 'done');
  for (const f of ['materials.json', 'analysis.json', 'plan.md', 'video.spec.json', 'inputs/pr/diff.patch']) {
    assert.ok(fs.existsSync(path.join(out, f)), f);
  }
  const diff = fs.readFileSync(path.join(out, 'inputs/pr/diff.patch'), 'utf8');
  assert.match(diff, /\[REDACTED\]/);
  noTokenIn(out);
  const analysis = JSON.parse(fs.readFileSync(path.join(out, 'analysis.json'), 'utf8'));
  assert.ok(analysis.claims.length >= 2);
  for (const c of analysis.claims) assert.ok(c.refs.length >= 1, `afirmação sem referência: ${c.id}`);
  const v = eav(['spec', 'validate', out, '--json']);
  assert.equal(v.code, 0, v.out);
  // toda cena factual do rascunho aponta para evidência
  const spec = JSON.parse(fs.readFileSync(path.join(out, 'video.spec.json'), 'utf8'));
  const ids = new Set(spec.evidence.map((e) => e.id));
  for (const s of spec.scenes.filter((x) => x.type !== 'TitleScene')) {
    assert.ok(s.evidenceIds?.length && s.evidenceIds.every((id) => ids.has(id)), `cena ${s.id} sem evidência`);
  }
});

test('entrada sem adaptador (texto e arquivo) vira spec rascunho válido', () => {
  const dir = tmpDir('eav-gen-');
  const notes = path.join(dir, 'notas.md');
  fs.writeFileSync(notes, '# Deploy\n\nO deploy roda testes, gera a imagem e publica.\n\n- testes\n- imagem\n- publicação\n');
  const out = path.join(dir, 'run');
  const r = eav(['plan', notes, 'Explique o fluxo de deploy', '--title', 'Como o deploy funciona', '--draft', '--out', out, '--json']);
  assert.equal(r.code, 0, r.out);
  const v = eav(['spec', 'validate', out, '--json']);
  assert.equal(v.code, 0, v.out);
});

test('plan sem entrada falha com mensagem clara', () => {
  const r = eav(['plan']);
  assert.equal(r.code, 1);
  assert.match(r.out, /Diga o que explicar/);
});
