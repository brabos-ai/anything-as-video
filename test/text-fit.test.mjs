import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { ROOT, copySpec, eav, hasEngine } from './helpers/run.mjs';
import { fitNodeText, segments } from '../cli/src/scenes/data-flow.mjs';
import { qaVideo } from '../cli/src/lib/qa.mjs';
import { resolveEngine } from '../cli/src/lib/engine.mjs';
import { textFit } from '../cli/src/lib/text-fit.mjs';

const skip = !hasEngine() && 'render dependencies missing';

/** The tour with one DataFlowScene whose nodes are the ones given. */
function flowRun(nodes) {
  const run = copySpec(path.join(ROOT, 'examples', 'specs', 'valid', 'tour'));
  const file = path.join(run, 'video.spec.json');
  const spec = JSON.parse(fs.readFileSync(file, 'utf8'));
  const flow = spec.scenes.find((s) => s.type === 'DataFlowScene');
  flow.id = 'how';
  flow.props = { title: 'How it works', nodes, edges: nodes.slice(1).map((n, i) => ({ from: nodes[i].id, to: n.id })) };
  spec.scenes = [flow];
  fs.writeFileSync(file, JSON.stringify(spec, null, 2));
  const r = eav(['compose', run, '--json']);
  assert.equal(r.code, 0, r.out);
  return run;
}

test('file names break only at a dot, a slash, a hyphen or an underscore', () => {
  assert.deepEqual(segments('video.spec.json'), ['video', '.spec', '.json']);
  assert.deepEqual(segments('src/lib/compose.mjs'), ['src/', 'lib/', 'compose', '.mjs']);
  assert.deepEqual(segments('/eav-explain'), ['/eav-', 'explain']);
  assert.deepEqual(segments('.env'), ['.env']);
  assert.deepEqual(segments('Evidence'), ['Evidence']);
});

test('data flow: one label size and one sub size for the scene, small enough for the longest word', () => {
  const nodes = [{ label: 'Request', sub: '/eav-explain' }, { label: 'Evidence', sub: 'analysis.json' }, { label: 'Spec', sub: 'video.spec.json' }];
  const fit = fitNodeText(nodes, 200, 1);
  const inner = 200 - 52;
  assert.ok(fit.label <= 38 && fit.label * 0.58 * 'Evidence'.length <= inner, `label ${fit.label}`);
  // a file name that does not fit whole breaks at its dots; the longest piece ("analysis") still fits,
  // and "/eav-explain" fits whole at no less than 20 px
  assert.ok(fit.sub * 0.6 * 'analysis'.length <= inner + 0.01, `sub ${fit.sub}`);
  assert.ok(fit.sub >= 20 && fit.sub * 0.6 * '/eav-explain'.length <= inner + 0.01, `sub ${fit.sub}`);
  const wide = fitNodeText([{ label: 'Plan', sub: 'notes' }], 400, 1);
  assert.deepEqual(wide, { label: 38, sub: 24 });
});

test('QA fails when a text-fit error is reported, and warns on an ellipsis', () => {
  const run = copySpec(path.join(ROOT, 'examples', 'specs', 'valid', 'tour'));
  const spec = JSON.parse(fs.readFileSync(path.join(run, 'video.spec.json'), 'utf8'));
  const issue = { scene: 'how', text: 'video.spec.json', where: '.eav-node', over: { left: 23, right: 23 }, level: 'error' };
  const failed = qaVideo({ spec, runDir: run, video: path.join(run, 'none.mp4'), direction: null, textFit: { checked: 3, issues: [issue] } });
  const check = failed.checks.find((c) => c.id === 'text-fit');
  assert.equal(check.ok, false);
  assert.equal(check.level, 'error');
  assert.match(check.detail, /scene how: "video\.spec\.json" past \.eav-node \(left 23px, right 23px\)/);
  const warned = qaVideo({ spec, runDir: run, video: path.join(run, 'none.mp4'), direction: null, textFit: { checked: 3, issues: [{ ...issue, level: 'warning' }] } });
  assert.equal(warned.checks.find((c) => c.id === 'text-fit').level, 'warning');
  const clean = qaVideo({ spec, runDir: run, video: path.join(run, 'none.mp4'), direction: null, textFit: { checked: 3, issues: [] } });
  assert.equal(clean.checks.find((c) => c.id === 'text-fit').ok, true);
});

test('text-fit catches a word that cannot fit its box and names the scene', { skip, timeout: 120000 }, async () => {
  const run = flowRun([
    { id: 'a', label: 'Input', sub: 'x'.repeat(48) },
    { id: 'b', label: 'Pneumonoultramicroscopicsilicovolcanoconiosis'.repeat(2), sub: 'ok' },
    { id: 'c', label: 'Video', sub: 'video.mp4' },
  ]);
  const r = await textFit({ runDir: run, engine: resolveEngine() });
  assert.ok(!r.skipped, r.skipped);
  const errors = r.issues.filter((i) => i.level === 'error');
  assert.ok(errors.some((i) => i.scene === 'how' && i.text === 'x'.repeat(48) && i.where === '.eav-node'), JSON.stringify(r.issues));
  assert.ok(errors.some((i) => i.text.startsWith('Pneumono')), JSON.stringify(r.issues));
  assert.ok(!errors.some((i) => i.text === 'video.mp4'), 'a text that fits is not reported');
});

test('text-fit: the README demo flow fits its six boxes (regression)', { skip, timeout: 120000 }, async () => {
  const run = flowRun([
    { id: 'req', label: 'Request', sub: '/eav-explain' },
    { id: 'ev', label: 'Evidence', sub: 'analysis.json' },
    { id: 'plan', label: 'Plan', sub: 'format and scenes' },
    { id: 'spec', label: 'Spec', sub: 'video.spec.json', tone: 'accent' },
    { id: 'render', label: 'Render', sub: 'MP4, offline' },
    { id: 'qa', label: 'QA', sub: 'report and contact sheet', tone: 'good' },
  ]);
  const r = await textFit({ runDir: run, engine: resolveEngine() });
  assert.ok(!r.skipped, r.skipped);
  assert.deepEqual(r.issues, []);
  assert.ok(r.checked >= 12);
  // the file name is broken at a dot, never inside a word
  const html = fs.readFileSync(path.join(run, 'composition', 'index.html'), 'utf8');
  assert.match(html, /<span class="eav-nb">video<\/span><wbr><span class="eav-nb">\.spec<\/span><wbr><span class="eav-nb">\.json<\/span>/);
});

test('text-fit: every valid example fits', { skip, timeout: 300000 }, async () => {
  for (const name of ['tour', 'tour-pt-br', 'ui-mock', 'media-clip', 'adapters']) {
    const run = copySpec(path.join(ROOT, 'examples', 'specs', 'valid', name));
    const c = eav(['compose', run, '--json']);
    assert.equal(c.code, 0, c.out);
    const r = await textFit({ runDir: run, engine: resolveEngine() });
    assert.ok(!r.skipped, `${name}: ${r.skipped}`);
    assert.deepEqual(r.issues.filter((i) => i.level === 'error'), [], name);
  }
});

test('text-fit on any scene: a box, an ellipsis, the frame, and a camera layer that moves', { skip, timeout: 120000 }, async () => {
  const run = copySpec(path.join(ROOT, 'examples', 'specs', 'valid', 'ui-mock'));
  fs.mkdirSync(path.join(run, 'composition'), { recursive: true });
  const box = 'position:absolute;width:200px;height:120px;border:4px solid #fff;padding:18px;font:700 38px sans-serif';
  fs.writeFileSync(path.join(run, 'composition', 'index.html'), `<!doctype html><html><head><style>
@keyframes cam{0%{transform:scale(1)}50%{transform:translateX(-900px) scale(2)}100%{transform:translateX(-1800px) scale(2)}}
</style></head><body><div id="root" data-width="1920" data-height="1080" style="position:relative;width:1920px;height:1080px">
<div id="scene-s" class="eav-scene" style="position:absolute;inset:0">
  <div style="${box};left:100px;top:100px">Unbreakablewordthatspills</div>
  <div style="${box};left:100px;top:400px">Fits</div>
  <div style="${box};left:100px;top:700px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">a long line cut on purpose</div>
  <div style="position:absolute;left:1700px;top:100px;font:700 60px sans-serif;white-space:nowrap">Out of the frame</div>
  <div style="position:absolute;left:600px;top:400px;animation:cam 10s linear both"><div style="position:absolute;left:1500px;font:40px sans-serif">Far right on the board</div></div>
</div></div></body></html>`);
  const r = await textFit({ runDir: run, engine: resolveEngine() });
  assert.ok(!r.skipped, r.skipped);
  const by = (text) => r.issues.find((i) => i.text === text);
  assert.equal(by('Unbreakablewordthatspills')?.level, 'error');
  assert.equal(by('Fits'), undefined);
  assert.equal(by('a long line cut on purpose')?.level, 'warning');
  assert.equal(by('Out of the frame')?.where, 'frame');
  assert.equal(by('Far right on the board'), undefined, 'a camera layer has no resting place to judge');
  assert.equal(r.moving, 1);
});

test('text-fit: a branch name as the title fits a square frame (the e2e PR video)', { skip, timeout: 120000 }, async () => {
  const run = copySpec(path.join(ROOT, 'examples', 'specs', 'valid', 'tour'));
  const file = path.join(run, 'video.spec.json');
  const spec = JSON.parse(fs.readFileSync(file, 'utf8'));
  const title = spec.scenes.find((s) => s.type === 'TitleScene');
  title.id = 'opening';
  title.props = { ...title.props, title: 'feature/signup-validation-with-a-much-longer-name' };
  spec.scenes = [title];
  spec.format = { preset: 'square', fps: 24 };
  fs.writeFileSync(file, JSON.stringify(spec, null, 2));
  const c = eav(['compose', run, '--json']);
  assert.equal(c.code, 0, c.out);
  const r = await textFit({ runDir: run, engine: resolveEngine() });
  assert.ok(!r.skipped, r.skipped);
  assert.deepEqual(r.issues, []);
});
