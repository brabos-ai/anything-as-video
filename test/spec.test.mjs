import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { ROOT, copySpec, eav, json } from './helpers/run.mjs';

const SPECS = path.join(ROOT, 'examples', 'specs');
const dirs = (kind) => fs.readdirSync(path.join(SPECS, kind)).map((d) => path.join(SPECS, kind, d));

for (const dir of dirs('valid')) {
  test(`spec válido passa: ${path.basename(dir)}`, () => {
    const r = eav(['spec', 'validate', dir, '--json']);
    assert.equal(r.code, 0, r.out);
    const res = json(r);
    assert.equal(res.status, 'done');
  });
}

for (const dir of dirs('invalid')) {
  test(`spec inválido é recusado: ${path.basename(dir)}`, () => {
    const expect = JSON.parse(fs.readFileSync(path.join(dir, 'expect.json'), 'utf8'));
    const r = eav(['spec', 'validate', dir]);
    assert.equal(r.code, 1, r.out);
    assert.ok(r.out.includes(expect.match), `esperava "${expect.match}" em:\n${r.out}`);
  });
}

for (const dir of dirs('bad-direction')) {
  test(`eav qa reprova quem quebra os guias: ${path.basename(dir)}`, () => {
    const expect = JSON.parse(fs.readFileSync(path.join(dir, 'expect.json'), 'utf8'));
    const r = eav(['qa', dir, '--spec-only', '--json']);
    assert.equal(r.code, 1, r.out);
    const res = json(r);
    const hit = res.direction.errors.find((e) => e.rule === expect.rule);
    assert.ok(hit, `regra ${expect.rule} não apareceu: ${JSON.stringify(res.direction.errors)}`);
    assert.equal(hit.guide, expect.guide);
    // o texto para humanos também nomeia a regra e o guia
    const t = eav(['qa', dir, '--spec-only']);
    assert.match(t.out, new RegExp(`\\[${expect.rule}\\]`));
    assert.ok(t.out.includes(expect.guide));
  });
}

test('render recusa spec que quebra a direção sem --force', () => {
  const dir = copySpec(path.join(SPECS, 'bad-direction', 'too-much-text'));
  const r = eav(['render', dir, '--json']);
  assert.equal(r.code, 1, r.out);
  assert.equal(json(r).status, 'failed');
  assert.ok(!fs.existsSync(path.join(dir, 'video.mp4')));
});

test('spec do PR de exemplo dura de 60 a 120 s e toda afirmação tem evidência', () => {
  const file = path.join(ROOT, 'examples', 'pr-demo', 'video.spec.json');
  const spec = JSON.parse(fs.readFileSync(file, 'utf8'));
  const total = spec.scenes.reduce((a, s) => a + s.duration, 0);
  assert.ok(total >= 60 && total <= 120, `duração ${total}s`);
  const ids = new Set(spec.evidence.map((e) => e.id));
  for (const s of spec.scenes) {
    if (s.type === 'TitleScene') continue;
    assert.ok(s.evidenceIds?.length, `cena ${s.id} sem evidência`);
    for (const id of s.evidenceIds) assert.ok(ids.has(id), `cena ${s.id}: evidência ${id} não existe`);
  }
  for (const e of spec.evidence) assert.ok(e.ref && Object.keys(e.ref).length, `evidência ${e.id} sem referência`);
});
