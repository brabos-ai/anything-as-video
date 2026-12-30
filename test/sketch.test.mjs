import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { ROOT, copySpec, aav, hasEngine, json, tmpDir } from './helpers/run.mjs';
import {
  boardRect,
  checkLayout,
  edgeTimes,
  frameLayout,
  layoutMindmap,
  parseMindmap,
  planSketch,
  stepTimes,
  wrapText,
  handWidths,
} from '../cli/src/lib/sketch.mjs';

const KIT = path.join(ROOT, 'kit', '.aav');
const MAP = 'mindmap\n  root((Topic))\n    a[Alpha]\n      Child one\n      Child two\n    b(Beta)\n      ))Bang((\n    c{{Gamma}}\n';

test('parseMindmap reads shapes, explicit ids and ids from labels', () => {
  const root = parseMindmap(MAP);
  assert.equal(root.id, 'root');
  assert.equal(root.shape, 'circle');
  assert.deepEqual(root.children.map((c) => [c.id, c.shape]), [['a', 'rect'], ['b', 'round'], ['c', 'hexagon']]);
  assert.deepEqual(root.children[0].children.map((c) => c.id), ['child-one', 'child-two']);
  assert.equal(root.children[1].children[0].shape, 'bang');
});

test('parseMindmap rejects a second root and text that is not a mind map', () => {
  assert.throws(() => parseMindmap('mindmap\n  a\n  b\n'), /more than one root/);
  assert.throws(() => parseMindmap('flowchart LR\n  a --> b\n'), /must start with "mindmap"/);
});

test('parseMindmap keeps repeated labels apart', () => {
  const root = parseMindmap('mindmap\n  r\n    Same\n    Same\n');
  assert.deepEqual(root.children.map((c) => c.id), ['same', 'same-2']);
});

test('layoutMindmap puts branches on both sides without overlapping nodes', () => {
  const layout = layoutMindmap(parseMindmap(MAP), { kit: KIT });
  assert.deepEqual(checkLayout(layout), []);
  assert.equal(layout.kind, 'mindmap');
  const root = layout.nodes.find((n) => n.id === 'root');
  const sides = new Set(layout.nodes.filter((n) => n.depth === 1).map((n) => Math.sign(n.x - root.x)));
  assert.deepEqual([...sides].sort(), [-1, 1]);
  for (const [i, a] of layout.nodes.entries()) {
    for (const b of layout.nodes.slice(i + 1)) {
      const apart = Math.abs(a.x - b.x) * 2 >= a.w + b.w || Math.abs(a.y - b.y) * 2 >= a.h + b.h;
      assert.ok(apart, `${a.id} overlaps ${b.id}`);
    }
  }
  // every edge goes from a parent to its child
  for (const e of layout.edges) assert.equal(layout.nodes.find((n) => n.id === e.to).parent, e.from);
});

test('checkLayout names what is wrong in a layout file', () => {
  assert.ok(checkLayout({ kind: 'tree', version: 1, nodes: [], edges: [] }).length >= 2);
  assert.deepEqual(checkLayout(null), ['not a JSON object']);
});

test('wrapText breaks long labels by measured width', () => {
  const lines = wrapText('a label that is far too long for one line', 20, 160, handWidths(KIT));
  assert.ok(lines.length > 1);
  assert.equal(lines.join(' '), 'a label that is far too long for one line');
});

test('steps follow the narration sentences, and the camera zooms on the focused nodes', () => {
  const scene = {
    type: 'MindMapScene',
    duration: 12,
    narration: 'Here is a topic. Alpha comes first. Beta comes next.',
    props: { mermaid: MAP, steps: [{ focus: 'a', sentence: 2 }, { focus: 'b', sentence: 3 }, { focus: 'all', at: 10 }] },
  };
  const times = stepTimes(scene);
  assert.equal(times.length, 3);
  assert.ok(times[0] > 1 && times[0] < times[1] && times[2] === 10, String(times));
  const layout = layoutMindmap(parseMindmap(MAP), { kit: KIT });
  const frame = frameLayout('landscape');
  const plan = planSketch(scene, layout, boardRect(frame, false), frame.unit);
  // opening on the root, then one state per step
  assert.equal(plan.states.length, 4);
  assert.ok(plan.states[1].cam.s > plan.states[3].cam.s, 'zoomed in on a branch more than on the whole map');
  assert.ok(plan.states[1].focus.has('child-one'), 'opening a node shows its children');
  assert.equal(plan.states[3].overview, true);
  // a mind map hides what no step opened yet: Gamma appears only at the last step
  assert.ok(plan.reveal.get('c') >= 10);
  // edges appear once both ends are drawn
  const et = edgeTimes(layout, plan.reveal);
  assert.ok(et.get(layout.edges.find((e) => e.to === 'a').id) <= plan.reveal.get('a'));
});

test('an unknown node in a step is a direction error that names the nodes', () => {
  const dir = path.join(ROOT, 'examples', 'specs', 'bad-direction', 'whiteboard-unknown-node');
  const r = aav(['qa', dir, '--spec-only', '--json']);
  assert.equal(r.code, 1, r.out);
  const hit = json(r).direction.errors.find((e) => e.rule === 'diagram-steps');
  assert.match(hit.message, /"deploy".*nodes: input, plan/);
});

test('the whiteboard example passes the direction lint with no warnings', () => {
  const dir = path.join(ROOT, 'examples', 'specs', 'valid', 'whiteboard');
  const r = aav(['qa', dir, '--spec-only', '--json']);
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(json(r).direction.warnings, []);
  const layout = JSON.parse(fs.readFileSync(path.join(dir, 'assets', 'pipeline.sketch.json'), 'utf8'));
  assert.deepEqual(checkLayout(layout), []);
});

test('compose: whiteboard scenes become a hand-drawn SVG with the local Virgil font and no network address', { skip: !hasEngine() && 'render dependencies missing' }, () => {
  const run = copySpec(path.join(ROOT, 'examples', 'specs', 'valid', 'whiteboard'));
  const r = aav(['compose', run]);
  assert.equal(r.code, 0, r.out);
  const html = fs.readFileSync(path.join(run, 'composition', 'index.html'), 'utf8');
  for (const cls of ['sk-board', 'sk-cam', 'sk-draw']) assert.ok(html.includes(cls), `missing ${cls}`);
  assert.match(html, /font-family:'Virgil'/);
  assert.ok(fs.readdirSync(path.join(run, 'composition', 'assets', 'fonts')).some((f) => f.startsWith('virgil')));
  const urls = (html.match(/https?:\/\/[^"' )<]+/g) ?? []).filter((u) => !u.startsWith('http://www.w3.org/'));
  assert.deepEqual(urls, []);
});

test('aav diagram --sketch lays out a Mermaid flowchart for GraphScene', { skip: process.env.AAV_SKIP_E2E === '1' ? 'AAV_SKIP_E2E=1' : !hasEngine() && 'render dependencies missing', timeout: 120000 }, () => {
  const dir = tmpDir();
  const out = path.join(dir, 'flow.sketch.json');
  const r = aav(['diagram', path.join(ROOT, 'examples', 'specs', 'valid', 'whiteboard', 'pipeline.mmd'), '--sketch', '--out', out, '--json']);
  assert.equal(r.code, 0, r.out);
  const layout = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.deepEqual(checkLayout(layout), []);
  assert.equal(layout.kind, 'graph');
  assert.deepEqual(layout.nodes.map((n) => n.id).sort(), ['fix', 'input', 'lint', 'plan', 'qa', 'render', 'spec']);
  assert.equal(layout.nodes.find((n) => n.id === 'lint').shape, 'diamond');
  assert.ok(layout.edges.some((e) => e.label === 'errors' && e.stroke === 'dotted'));
  const bad = aav(['diagram', path.join(ROOT, 'examples', 'specs', 'valid', 'whiteboard', 'pipeline.mmd'), '--sketch', '--out', path.join(dir, 'x.svg')]);
  assert.equal(bad.code, 1);
});

test('text-fit: whiteboard node texts stay inside their shapes and on the board at every camera step', { skip: !hasEngine() && 'render dependencies missing', timeout: 180000 }, async () => {
  const { textFit } = await import('../cli/src/lib/text-fit.mjs');
  const { resolveEngine } = await import('../cli/src/lib/engine.mjs');
  const engine = resolveEngine();
  const run = copySpec(path.join(ROOT, 'examples', 'specs', 'valid', 'whiteboard'));
  assert.equal(aav(['compose', run]).code, 0);
  const clean = await textFit({ runDir: run, engine });
  assert.ok(!clean.skipped, clean.skipped);
  assert.deepEqual(clean.issues, []);
  assert.ok(clean.checked >= 25, `only ${clean.checked} texts checked`);

  // a node narrower than its label: the text runs past the node's own border
  const file = path.join(run, 'assets', 'pipeline.sketch.json');
  const layout = JSON.parse(fs.readFileSync(file, 'utf8'));
  layout.nodes.find((n) => n.id === 'plan').w = 60;
  fs.writeFileSync(file, JSON.stringify(layout, null, 2));
  assert.equal(aav(['compose', run]).code, 0);
  const narrow = await textFit({ runDir: run, engine });
  const box = narrow.issues.filter((i) => i.level === 'error' && i.where === 'rect node');
  assert.ok(box.some((i) => i.scene === 'flow' && i.text === 'aav plan'), JSON.stringify(narrow.issues));
  assert.ok(box.every((i) => i.text === 'aav plan'), JSON.stringify(narrow.issues));

  // a camera step that leaves a node in focus half off the board
  layout.nodes.find((n) => n.id === 'plan').w = 192;
  fs.writeFileSync(file, JSON.stringify(layout, null, 2));
  assert.equal(aav(['compose', run]).code, 0);
  const index = path.join(run, 'composition', 'index.html');
  const html = fs.readFileSync(index, 'utf8');
  const shifted = html.replace(/data-sk-states="([^"]*)"/g, (m, raw) => {
    const states = JSON.parse(raw.replace(/&quot;/g, '"'));
    const st = states.find((s) => s.focus?.length);
    if (!st) return m;
    st.cx += st.bw / st.s / 2;
    return `data-sk-states="${JSON.stringify(states).replace(/"/g, '&quot;')}"`;
  });
  assert.notEqual(shifted, html);
  fs.writeFileSync(index, shifted);
  const cropped = await textFit({ runDir: run, engine });
  assert.ok(cropped.issues.some((i) => i.level === 'error' && /^board at step \d+$/.test(i.where)), JSON.stringify(cropped.issues));
});
