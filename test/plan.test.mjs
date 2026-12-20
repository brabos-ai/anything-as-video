import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { FAKE_TOKEN, makePrRepo } from './fixtures/pr-repo.mjs';
import { aav, json, tmpDir, walkFiles } from './helpers/run.mjs';

function noTokenIn(dir) {
  const leaks = walkFiles(dir).filter((f) => fs.readFileSync(f).includes(FAKE_TOKEN));
  assert.deepEqual(leaks.map((f) => path.relative(dir, f)), [], 'the planted token leaked');
}

test('aav plan --pr collects the diff, masks the planted token and writes a valid draft', () => {
  const repo = tmpDir('aav-fx-');
  makePrRepo(repo);
  const out = path.join(tmpDir('aav-runs-'), 'pr');
  const r = aav(['plan', '--pr', 'main..feature/signup-validation', '--repo', repo, '--draft', '--out', out, '--json']);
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
  for (const c of analysis.claims) assert.ok(c.refs.length >= 1, `claim without a reference: ${c.id}`);
  const v = aav(['spec', 'validate', out, '--json']);
  assert.equal(v.code, 0, v.out);
  // every factual scene in the draft points to evidence
  const spec = JSON.parse(fs.readFileSync(path.join(out, 'video.spec.json'), 'utf8'));
  const ids = new Set(spec.evidence.map((e) => e.id));
  for (const s of spec.scenes.filter((x) => x.type !== 'TitleScene')) {
    assert.ok(s.evidenceIds?.length && s.evidenceIds.every((id) => ids.has(id)), `scene ${s.id} has no evidence`);
  }
});

test('input without an adapter (text and file) becomes a valid draft spec', () => {
  const dir = tmpDir('aav-gen-');
  const notes = path.join(dir, 'notes.md');
  fs.writeFileSync(notes, '# Deploy\n\nThe deploy runs tests, builds the image and publishes it.\n\n- tests\n- image\n- publishing\n');
  const out = path.join(dir, 'run');
  const r = aav(['plan', notes, 'Explain the deploy flow', '--title', 'How the deploy works', '--draft', '--out', out, '--json']);
  assert.equal(r.code, 0, r.out);
  const v = aav(['spec', 'validate', out, '--json']);
  assert.equal(v.code, 0, v.out);
});

test('plan without input fails with a clear message', () => {
  const r = aav(['plan']);
  assert.equal(r.code, 1);
  assert.match(r.out, /Say what to explain/);
});
