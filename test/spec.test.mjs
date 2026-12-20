import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { ROOT, copySpec, aav, json } from './helpers/run.mjs';

const SPECS = path.join(ROOT, 'examples', 'specs');
const dirs = (kind) => fs.readdirSync(path.join(SPECS, kind)).map((d) => path.join(SPECS, kind, d));

for (const dir of dirs('valid')) {
  test(`valid spec passes: ${path.basename(dir)}`, () => {
    const r = aav(['spec', 'validate', dir, '--json']);
    assert.equal(r.code, 0, r.out);
    const res = json(r);
    assert.equal(res.status, 'done');
  });
}

for (const dir of dirs('invalid')) {
  test(`invalid spec is rejected: ${path.basename(dir)}`, () => {
    const expect = JSON.parse(fs.readFileSync(path.join(dir, 'expect.json'), 'utf8'));
    const r = aav(['spec', 'validate', dir]);
    assert.equal(r.code, 1, r.out);
    assert.ok(r.out.includes(expect.match), `expected "${expect.match}" in:\n${r.out}`);
  });
}

for (const dir of dirs('bad-direction')) {
  test(`aav qa fails specs that break the guides: ${path.basename(dir)}`, () => {
    const expect = JSON.parse(fs.readFileSync(path.join(dir, 'expect.json'), 'utf8'));
    const r = aav(['qa', dir, '--spec-only', '--json']);
    assert.equal(r.code, 1, r.out);
    const res = json(r);
    const hit = res.direction.errors.find((e) => e.rule === expect.rule);
    assert.ok(hit, `rule ${expect.rule} did not show up: ${JSON.stringify(res.direction.errors)}`);
    assert.equal(hit.guide, expect.guide);
    // the human-readable text also names the rule and the guide
    const t = aav(['qa', dir, '--spec-only']);
    assert.match(t.out, new RegExp(`\\[${expect.rule}\\]`));
    assert.ok(t.out.includes(expect.guide));
  });
}

test('render rejects a spec that breaks direction without --force', () => {
  const dir = copySpec(path.join(SPECS, 'bad-direction', 'too-much-text'));
  const r = aav(['render', dir, '--json']);
  assert.equal(r.code, 1, r.out);
  assert.equal(json(r).status, 'failed');
  assert.ok(!fs.existsSync(path.join(dir, 'video.mp4')));
});

test('the example PR spec lasts 60 to 120 s and every claim has evidence', () => {
  const file = path.join(ROOT, 'examples', 'pr-demo', 'video.spec.json');
  const spec = JSON.parse(fs.readFileSync(file, 'utf8'));
  const total = spec.scenes.reduce((a, s) => a + s.duration, 0);
  assert.ok(total >= 60 && total <= 120, `duration ${total}s`);
  const ids = new Set(spec.evidence.map((e) => e.id));
  for (const s of spec.scenes) {
    if (s.type === 'TitleScene') continue;
    assert.ok(s.evidenceIds?.length, `scene ${s.id} has no evidence`);
    for (const id of s.evidenceIds) assert.ok(ids.has(id), `scene ${s.id}: evidence ${id} does not exist`);
  }
  for (const e of spec.evidence) assert.ok(e.ref && Object.keys(e.ref).length, `evidence ${e.id} has no reference`);
});
