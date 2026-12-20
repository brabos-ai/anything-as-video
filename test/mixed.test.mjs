import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { ROOT, copySpec, aav, hasEngine, json, sh, tmpDir } from './helpers/run.mjs';
import { CARRIED, boardRoot, frameLayout, layoutFor, planBoardScene, sketchFlow } from '../cli/src/lib/sketch.mjs';
import { boxZoom, mediaRect } from '../cli/src/scenes/media.mjs';
import { validateSpec } from '../cli/src/lib/spec.mjs';
import { lintDirection } from '../cli/src/lib/direction.mjs';
import { folderInputs, readInputList } from '../cli/src/lib/ingest.mjs';

const KIT = path.join(ROOT, 'kit', '.aav');
const MIXED = path.join(ROOT, 'examples', 'specs', 'valid', 'mixed');
const hasFfmpeg = sh('ffmpeg', ['-version']).code === 0;
const skipE2E = process.env.AAV_SKIP_E2E === '1' ? 'AAV_SKIP_E2E=1' : !hasEngine() ? 'no render dependencies' : false;

const mixed = () => JSON.parse(fs.readFileSync(path.join(MIXED, 'video.spec.json'), 'utf8'));
const at = (spec, id) => spec.scenes.findIndex((s) => s.id === id);
const lint = (spec, runDir = MIXED) => lintDirection(spec, { kit: KIT, theme: null, runDir });
const rules = (spec, runDir) => {
  const r = lint(spec, runDir);
  return [...r.errors, ...r.warnings].map((x) => x.rule);
};

test('a board scene flies into the node its next scene details, and the board that continues comes back out of it', () => {
  const spec = mixed();
  const flow = (id) => sketchFlow(spec, at(spec, id), { kit: KIT });
  assert.equal(flow('map').exit, 'brand');
  assert.equal(flow('map').enter, null);
  assert.deepEqual(flow('brand-logo').detailIn, { board: 'map', node: 'brand' });
  assert.equal(flow('brand-logo').detailOut, null);
  // the second detail of the same node goes back to the board
  assert.equal(flow('brand-why').detailIn, null);
  assert.deepEqual(flow('brand-why').detailOut, { board: 'map', node: 'brand' });
  assert.equal(flow('map-back').enter, 'brand');
  assert.equal(flow('map-back').exit, 'app');
  // a detail of a continued board belongs to the board it continues
  assert.equal(boardRoot(spec.scenes[at(spec, 'map-back')], spec).id, 'map');
  assert.deepEqual(flow('app-pause').detailIn, { board: 'map', node: 'app' });
  assert.deepEqual(flow('app-pause').detailOut, { board: 'map', node: 'app' });
  assert.equal(flow('map-end').enter, 'app');
  // nothing links a title or a closing scene to a board
  assert.deepEqual(flow('opening'), { carried: null, enter: null, exit: null, detailIn: null, detailOut: null });
});

test('the camera plan opens inside the node, pulls back to the board already drawn, and ends inside the next node', () => {
  const spec = mixed();
  const back = planBoardScene(spec, at(spec, 'map-back'), { kit: KIT });
  const first = back.states[0];
  assert.equal(first.at, 0);
  assert.ok(first.portal, 'starts inside the node');
  assert.ok(first.focus.has('brand'));
  assert.ok(!back.states[1].portal, 'then shows the node on the board');
  // every node the first map drew is on the board from the first frame
  const map = planBoardScene(spec, at(spec, 'map'), { kit: KIT });
  for (const id of map.reveal.keys()) assert.equal(back.reveal.get(id), CARRIED, `${id} is drawn again`);
  // the last state flies into the node the next detail is about, before the scene ends
  const last = back.states.at(-1);
  assert.ok(last.portal);
  assert.ok(last.focus.has('app'));
  assert.ok(last.at < spec.scenes[at(spec, 'map-back')].duration);
  // the first map ends inside "brand"
  assert.ok(map.states.at(-1).portal && map.states.at(-1).focus.has('brand'));
  // the portal zoom fills the board with the node
  const layout = layoutFor(spec.scenes[at(spec, 'map')], spec, { kit: KIT });
  const brand = layout.nodes.find((n) => n.id === 'brand');
  const frame = frameLayout(spec.format, KIT);
  const dive = map.states.at(-1).cam.s;
  assert.ok(brand.w * dive >= frame.W * 0.5 || brand.h * dive >= frame.H * 0.5);
  // coming back, the first step waits for the pull-back to the node
  assert.ok(back.states[2].at > back.states[1].at);
});

test('a media scene fits the picture and zooms a box into the view', () => {
  const r = mediaRect(800, 450, 1600, 900, 'contain');
  assert.deepEqual([r.x, r.y, r.w, r.h], [0, 0, 800, 450]);
  const tall = mediaRect(800, 450, 300, 600, 'contain');
  assert.ok(Math.abs(tall.h - 450) < 0.01 && tall.x > 0, 'a portrait picture is centred, full height');
  const cover = mediaRect(800, 450, 300, 600, 'cover');
  assert.ok(Math.abs(cover.w - 800) < 0.01 && cover.y < 0, 'cover crops top and bottom');
  const z = boxZoom({ x: 0, y: 0, w: 200, h: 112 }, r, 800, 450, 2);
  assert.equal(z.s, 2);
  // the zoomed box stays inside the view
  assert.ok(z.tx <= 0 && z.ty <= 0 && z.tx >= -800 && z.ty >= -450);
  // a scale too big for a wide box is lowered, so the whole line stays in view
  const wide = boxZoom({ x: 80, y: 200, w: 1400, h: 90 }, r, 800, 450, 1.6);
  assert.ok(wide.s < 1.6 && wide.s >= 1, `scale ${wide.s}`);
  assert.ok(700 * wide.s <= 800, 'the zoomed box fits the view width');
});

test('the mixed example validates and passes the direction lint', () => {
  const spec = mixed();
  const v = validateSpec(spec, { kit: KIT, runDir: MIXED });
  assert.equal(v.ok, true, JSON.stringify(v.errors));
  const l = lint(spec);
  assert.deepEqual(l.errors, []);
  assert.ok(!l.warnings.some((w) => ['material-unused', 'board-detail', 'background-dim', 'recipe-known'].includes(w.rule)), JSON.stringify(l.warnings));
});

test('spec checks for details, continued boards and media scenes', () => {
  const codes = (spec) => validateSpec(spec, { kit: KIT, runDir: MIXED }).errors.map((e) => e.code);
  // detailOf must point to a board scene
  const notBoard = mixed();
  notBoard.scenes[at(notBoard, 'brand-logo')].detailOf.scene = 'opening';
  assert.ok(codes(notBoard).includes('detail-of'));
  // continues must name an earlier board of the same type
  const forward = mixed();
  forward.scenes[at(forward, 'map-back')].props.continues = 'map-end';
  assert.ok(codes(forward).includes('sketch-continues'));
  // a board takes one source
  const two = mixed();
  two.scenes[at(two, 'map-back')].props.mermaid = 'mindmap\n  root((x))';
  assert.ok(codes(two).includes('sketch-source'));
  // a media scene shows a picture or a video, and pauses inside the scene
  const audio = mixed();
  audio.assets.push({ id: 'jingle', path: 'assets/logo.png', provenance: 'user', role: 'material', hasAudio: true, duration: 3, source: { origin: 'file', sha256: 'a'.repeat(64) } });
  audio.assets.at(-1).path = 'assets/jingle.m4a';
  audio.scenes[at(audio, 'app-pause')].props.media = 'jingle';
  assert.ok(codes(audio).length > 0);
  // the logo and the background must be pictures of this video
  const logo = mixed();
  logo.scenes[0].props.logo = 'nope';
  assert.ok(codes(logo).length > 0);
  const bg = mixed();
  bg.scenes[0].background.media = 'nope';
  assert.ok(codes(bg).length > 0);
});

test('direction rules for mixed videos: unknown node, dark background, unused material, material provenance', () => {
  const node = mixed();
  node.scenes[at(node, 'brand-logo')].detailOf.node = 'nope';
  const nodeLint = lint(node);
  assert.ok(nodeLint.errors.some((e) => e.rule === 'board-detail'), JSON.stringify(nodeLint.errors));

  const dim = mixed();
  dim.scenes[0].background.dim = 0.2;
  assert.ok(rules(dim).includes('background-dim'));

  const unused = mixed();
  unused.assets.push({ ...unused.assets[1], id: 'shop-2' });
  assert.ok(rules(unused).includes('material-unused'));

  const noSha = mixed();
  noSha.assets[0].source = { origin: 'file', name: 'logo.png' };
  assert.ok(lint(noSha).errors.some((e) => e.rule === 'media-provenance'));

  // a step outside the picture is caught
  const outside = mixed();
  outside.scenes[at(outside, 'brand-logo')].props.steps[0].box = { x: 400, y: 200, w: 300, h: 300 };
  assert.ok(rules(outside).some((r) => r === 'step-inside-scene'));

  // a detail far from its board is only a warning
  const far = mixed();
  const [why] = far.scenes.splice(at(far, 'brand-why'), 1);
  far.scenes.splice(1, 0, why);
  assert.ok(lint(far).warnings.some((w) => w.rule === 'board-detail'));

  // mixed and per scene recipes are known; an unknown one is not
  const recipe = mixed();
  recipe.scenes[at(recipe, 'app-pause')].recipe = 'nope';
  assert.ok(rules(recipe).includes('recipe-known'));
});

test('a print the user handed over can be the screen of a UIDemoScene without a capture', () => {
  const run = tmpDir('aav-mix-');
  fs.mkdirSync(path.join(run, 'assets'), { recursive: true });
  fs.writeFileSync(path.join(run, 'assets', 'print.png'), 'x');
  const spec = {
    schemaVersion: 1,
    meta: { title: 't', language: 'en-US', recipe: 'demo' },
    format: { preset: 'landscape' },
    assets: [{ id: 'print', path: 'assets/print.png', provenance: 'user', role: 'material', width: 960, height: 540, source: { origin: 'file', sha256: 'b'.repeat(64) } }],
    evidence: [{ id: 'e', type: 'observed', claim: 'The sign-in screen has two fields.', ref: { material: 'print' } }],
    scenes: [{ id: 's', type: 'UIDemoScene', duration: 5, evidenceIds: ['e'], props: { media: 'print' } }],
  };
  assert.ok(!lint(spec, run).errors.some((e) => e.rule === 'capture-provenance'));
  spec.assets[0].provenance = 'generated';
  delete spec.assets[0].source;
  assert.ok(lint(spec, run).errors.some((e) => e.rule === 'capture-provenance'));
});

test('a list of files to ingest: text with descriptions, or JSON with roles', () => {
  const dir = tmpDir('aav-list-');
  fs.mkdirSync(path.join(dir, 'photos'));
  const txt = path.join(dir, 'assets.txt');
  fs.writeFileSync(txt, '# my material\nphotos/logo.png  # the company logo\n\n/abs/shop.jpg\n');
  assert.deepEqual(readInputList(txt), [
    { input: path.join(dir, 'photos', 'logo.png'), description: 'the company logo' },
    { input: '/abs/shop.jpg', description: undefined },
  ]);
  const js = path.join(dir, 'assets.json');
  fs.writeFileSync(js, JSON.stringify({ items: [{ file: 'photos/a.png', role: 'material', description: 'team', name: 'team' }, 'b.mp4'] }));
  const items = readInputList(js);
  assert.equal(items[0].role, 'material');
  assert.equal(items[0].name, 'team');
  assert.equal(items[1].input, path.join(dir, 'b.mp4'));
  fs.writeFileSync(js, JSON.stringify([{ file: 'a.png', role: 'decor' }]));
  assert.throws(() => readInputList(js), /role "decor"/);
  // a folder gives its media, sorted, and skips the rest
  for (const f of ['b.png', 'a.mp4', 'notes.txt']) fs.writeFileSync(path.join(dir, 'photos', f), 'x');
  assert.deepEqual(folderInputs(path.join(dir, 'photos')).map((f) => path.basename(f)), ['a.mp4', 'b.png']);
});

test('aav ingest --role material: a folder of pictures and a video, with keyframes to pause on', { skip: !hasFfmpeg && 'no ffmpeg' }, () => {
  const src = tmpDir('aav-mat-');
  const r1 = sh('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x336699:s=640x360:d=1', '-frames:v', '1', path.join(src, 'logo.png')]);
  assert.equal(r1.code, 0, r1.out);
  const r2 = sh('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=black:s=320x180:d=3', '-f', 'lavfi', '-i', 'color=c=white:s=320x180:d=3',
    '-filter_complex', '[0:v][1:v]concat=n=2:v=1:a=0[v]', '-map', '[v]', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', path.join(src, 'app.mp4')]);
  assert.equal(r2.code, 0, r2.out);
  const run = tmpDir('aav-matrun-');
  assert.equal(aav(['plan', 'a brand video', '--title', 'Material test', '--draft', '--out', run]).code, 0);
  const env = { AAV_TRANSCRIBE_STUB: '1', AAV_TRANSCRIBE_DIR: '' };
  const r = aav(['ingest', src, '--run', run, '--role', 'material', '--description', 'brand kit', '--no-transcribe', '--add-to-spec', '--json'], { env });
  assert.equal(r.code, 0, r.out);
  const res = json(r);
  assert.equal(res.items.length, 2);
  const [video, image] = res.items;
  assert.equal(video.kind, 'video');
  assert.equal(image.kind, 'image');
  for (const m of res.items) {
    assert.equal(m.role, 'material');
    assert.equal(m.suggested.assets[0].role, 'material');
    assert.equal(m.suggested.assets[0].description, 'brand kit');
    assert.deepEqual(m.suggested.evidence, []);
    assert.ok(m.suggested.scenes.every((s) => s.type === 'MediaScene'));
  }
  // one pause per keyframe, inside the shot
  assert.ok(video.suggested.scenes.length >= 1);
  for (const s of video.suggested.scenes) assert.ok(s.props.pauseAt > 0 && s.props.pauseAt < s.duration);
  const spec = JSON.parse(fs.readFileSync(path.join(run, 'video.spec.json'), 'utf8'));
  assert.ok(spec.assets.filter((a) => a.role === 'material').length >= 2);
  const materials = JSON.parse(fs.readFileSync(path.join(run, 'materials.json'), 'utf8'));
  assert.ok(materials.filter((m) => m.role === 'material').length >= 2);
  // --name only goes with one file
  const named = aav(['ingest', src, '--run', run, '--name', 'x', '--no-transcribe'], { env });
  assert.equal(named.code, 1);
  assert.match(named.out, /--name works with one file/);
  const role = aav(['ingest', src, '--run', run, '--role', 'decor'], { env });
  assert.equal(role.code, 1);
  assert.match(role.out, /--role decor/);
});

test('compose of the mixed example: portals between board and details, background, logo, paused video', { skip: !hasEngine() && 'render dependencies missing' }, () => {
  const run = copySpec(MIXED);
  const r = aav(['compose', run, '--json']);
  assert.equal(r.code, 0, r.out);
  const html = fs.readFileSync(path.join(run, 'composition', 'index.html'), 'utf8');
  // map -> detail, detail -> map-back, map-back -> detail, detail -> map-end: two covers each
  assert.equal((html.match(/class="aav-portal"/g) ?? []).length, 8);
  assert.match(html, /aav-portal-in/);
  assert.match(html, /aav-portal-out/);
  assert.equal((html.match(/class="aav-bg"/g) ?? []).length, 2);
  assert.match(html, /class="aav-logo"/);
  assert.match(html, /class="aav-ms-pause"/);
  assert.match(html, /class="aav-ms-label"/);
  // nothing from the network
  const urls = (html.match(/https?:\/\/[^"' )]+/g) ?? []).filter((u) => !u.startsWith('http://www.w3.org/'));
  assert.deepEqual(urls, []);
});

test('render of the mixed example passes QA', { skip: skipE2E || (!hasFfmpeg && 'no ffmpeg'), timeout: 900000 }, () => {
  const run = copySpec(MIXED);
  // cut the network where the system allows it (GitHub's runners do not)
  const offline = sh('unshare', ['-r', '-n', 'true']).code === 0 || sh('unshare', ['-n', 'true']).code === 0;
  const r = aav(['render', run, '--quality', 'draft', '--json', ...(offline ? ['--offline'] : [])], { timeout: 900000 });
  assert.equal(r.code, 0, r.out);
  const res = json(r);
  assert.equal(res.status, 'done', r.out);
  assert.ok(fs.existsSync(path.join(run, 'video.mp4')));
});
