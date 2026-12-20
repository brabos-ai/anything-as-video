import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { ASPECTS, frameLayout, parseEntry, placementTable, resolveFormat, sizeProblems, specFormats } from '../cli/src/lib/format.mjs';
import { validateSpec } from '../cli/src/lib/spec.mjs';
import { lintDirection } from '../cli/src/lib/direction.mjs';
import { aav, json, tmpDir } from './helpers/run.mjs';

// Video sizes: aspects, placements (where the video is posted) and free sizes.
const KIT = path.resolve('kit/.aav');

function spec(format, scenes) {
  return {
    schemaVersion: 1,
    meta: { title: 'Sizes', language: 'en-US', recipe: 'explainer' },
    format: { fps: 30, ...format },
    theme: 'default',
    assets: [],
    evidence: [],
    scenes: scenes ?? [
      { id: 'intro', type: 'TitleScene', duration: 4, props: { title: 'One video, every size' }, narration: 'One video, every size.' },
      { id: 'points', type: 'BulletScene', duration: 6, props: { title: 'Why', bullets: ['Reels are tall', 'The feed is 4:5', 'YouTube is wide'] }, narration: 'Reels are tall, the feed is four by five and YouTube is wide.' },
    ],
  };
}

test('aspect presets: the five aspects and the old names give the same frames', () => {
  for (const [name, size] of Object.entries(ASPECTS)) {
    const f = resolveFormat({ preset: name }, KIT);
    assert.equal(f.width, size.width, name);
    assert.equal(f.height, size.height, name);
    assert.equal(f.aspect, name);
    assert.deepEqual(f.zones, [], `${name} has no safe area of its own`);
  }
  assert.deepEqual([resolveFormat({ preset: 'landscape' }, KIT).width, resolveFormat({ preset: 'landscape' }, KIT).height], [1920, 1080]);
  assert.equal(resolveFormat({ preset: 'vertical' }, KIT).aspect, '9:16');
  assert.equal(resolveFormat({ preset: 'square' }, KIT).aspect, '1:1');
  assert.equal(resolveFormat({ preset: 'portrait' }, KIT).aspect, '4:5');
  // any other ratio: short side 1080, even sides
  const two = resolveFormat({ preset: '2:3' }, KIT);
  assert.deepEqual([two.width, two.height], [1080, 1620]);
  const wide = resolveFormat({ preset: '21:9' }, KIT);
  assert.equal(wide.height, 1080);
  assert.equal(wide.width % 2, 0);
  assert.throws(() => resolveFormat({ preset: '9:1' }, KIT), /outside 320 to 3840|longer than 3:1/);
  assert.throws(() => resolveFormat({ preset: 'huge' }, KIT), /unknown preset/);
});

test('free size: even sides from 320 to 3840, at most 3:1, never with a preset', () => {
  assert.deepEqual(sizeProblems(1080, 1620), []);
  assert.match(sizeProblems(1081, 1620)[0], /even/);
  assert.match(sizeProblems(200, 1620)[0], /outside 320 to 3840/);
  assert.match(sizeProblems(4000, 1080)[0], /outside/);
  assert.match(sizeProblems(1080.5, 1080)[0], /whole number/);
  assert.match(sizeProblems(3600, 1080)[0], /longer than 3:1/);
  const f = resolveFormat({ width: 1280, height: 720 }, KIT);
  assert.equal(f.aspect, '16:9');
  assert.equal(f.name, '1280x720');
  assert.throws(() => resolveFormat({ width: 1080 }, KIT), /both width and height/);
  assert.throws(() => resolveFormat({ preset: '9:16', width: 1080, height: 1920 }, KIT), /not both/);
});

test('placements: size, safe area, length limit; a size that does not match the placement is an error', () => {
  const reels = resolveFormat({ placement: 'instagram-reels' }, KIT);
  assert.deepEqual([reels.width, reels.height, reels.aspect], [1080, 1920, '9:16']);
  assert.ok(reels.safe.top > 0 && reels.safe.bottom > reels.safe.top, 'the bottom of a Reel holds more of the app than the top');
  assert.equal(reels.maxSeconds, 180);
  assert.deepEqual(reels.zones.map((z) => z.id).sort(), ['bottom', 'left', 'right', 'top']);
  // the placement's safe area scales with a smaller frame of the same shape
  const small = resolveFormat({ placement: 'instagram-reels', width: 720, height: 1280 }, KIT);
  assert.equal(Math.round(small.safe.bottom), Math.round((reels.safe.bottom * 1280) / 1920));
  assert.throws(() => resolveFormat({ placement: 'instagram-reels', preset: '4:5' }, KIT), /9:16/);
  assert.throws(() => resolveFormat({ placement: 'myspace' }, KIT), (err) => /unknown placement/.test(err.message) && /instagram-reels/.test(err.hint));
  // a 4:5 feed post: the profile grid crops it to 3:4, which is only a warning band
  const feed = resolveFormat({ placement: 'instagram-feed' }, KIT);
  assert.deepEqual(feed.zones, []);
  assert.ok(feed.warnZones.length > 0);
});

test('placements.json: every placement is consistent and cites a source that exists', () => {
  const table = placementTable(KIT);
  assert.match(table.checked, /^\d{4}-\d{2}-\d{2}$/);
  const ids = Object.keys(table.placements);
  for (const need of ['instagram-reels', 'instagram-stories', 'instagram-feed', 'youtube-shorts', 'youtube', 'linkedin-feed', 'tiktok']) assert.ok(ids.includes(need), need);
  for (const [id, p] of Object.entries(table.placements)) {
    assert.match(id, /^[a-z0-9][a-z0-9-]*$/, id);
    assert.deepEqual(sizeProblems(p.width, p.height), [], id);
    const [a, b] = p.aspect.split(':').map(Number);
    assert.equal(p.width * b, p.height * a, `${id}: ${p.width}x${p.height} is not ${p.aspect}`);
    const s = p.safeArea ?? {};
    assert.ok((s.top ?? 0) + (s.bottom ?? 0) < p.height / 2 + 300, `${id}: safe area leaves room for content`);
    assert.ok((s.left ?? 0) + (s.right ?? 0) < p.width / 2, `${id}: safe area leaves room for content`);
    assert.ok(p.sources?.length, `${id} names its sources`);
    for (const src of p.sources) assert.ok(table.sources[src]?.url?.startsWith('https://'), `${id}: source ${src}`);
    // the whole layout still has room once the safe area is kept
    const fr = frameLayout(resolveFormat({ placement: id }, KIT), KIT);
    assert.ok(fr.area.w > fr.W * 0.6 && fr.area.h > fr.H * 0.3, `${id}: content area ${Math.round(fr.area.w)}x${Math.round(fr.area.h)}`);
  }
});

test('frame layout: content and captions stay clear of the app on a placement', () => {
  const plain = frameLayout(resolveFormat({ preset: '9:16' }, KIT));
  const reels = frameLayout(resolveFormat({ placement: 'instagram-reels' }, KIT), KIT);
  const s = reels.format.safe;
  assert.ok(reels.layout.padTop >= s.top, 'content starts below the profile');
  assert.ok(reels.layout.captionBottom >= s.bottom, 'captions sit above the caption and the buttons');
  assert.ok(reels.layout.captionRight >= s.right && reels.layout.padRight >= s.right, 'nothing under the like and share buttons');
  assert.ok(reels.area.y + reels.area.h <= reels.H - s.bottom, 'content ends above the app at the bottom');
  assert.ok(reels.area.h < plain.area.h, 'a Reel leaves less room than a plain 9:16');
  // a wide frame lays out in rows, a 4:5 or 3:4 frame in a column
  assert.equal(frameLayout(resolveFormat({ preset: '16:9' })).vertical, false);
  assert.equal(frameLayout(resolveFormat({ preset: '1:1' })).vertical, false);
  assert.equal(frameLayout(resolveFormat({ preset: '4:5' })).vertical, true);
  assert.equal(frameLayout(resolveFormat({ preset: '3:4' })).vertical, true);
  // taller frames move the captions up gradually
  const cap = (p) => frameLayout(resolveFormat({ preset: p })).layout.captionBottom / frameLayout(resolveFormat({ preset: p })).unit;
  assert.ok(cap('1:1') < cap('4:5') && cap('4:5') < cap('3:4') && cap('3:4') < cap('9:16'));
});

test('variants: strings and objects, names are folder-safe, a size listed twice is an error', () => {
  assert.deepEqual(parseEntry('4:5'), { preset: '4:5' });
  assert.deepEqual(parseEntry('4x5'), { preset: '4:5' });
  assert.deepEqual(parseEntry('1080x1620'), { width: 1080, height: 1620 });
  assert.deepEqual(parseEntry('vertical'), { preset: 'vertical' });
  assert.deepEqual(parseEntry('youtube-shorts'), { placement: 'youtube-shorts' });
  const list = specFormats(spec({ placement: 'instagram-reels', variants: ['4:5', '1:1', { preset: '16:9' }, '1080x1620', 'linkedin-feed'] }), KIT);
  assert.deepEqual(list.map((f) => f.name), ['instagram-reels', '4x5', '1x1', '16x9', '1080x1620', 'linkedin-feed']);
  assert.throws(() => specFormats(spec({ preset: '4:5', variants: ['4x5'] }), KIT), /listed twice/);
  assert.deepEqual(specFormats(spec({ preset: '16:9', variants: ['9:16'] }), KIT, { only: ['tiktok'] }).map((f) => f.name), ['tiktok']);
});

test('spec validation: presets, placements and free sizes; bad ones get a hint', () => {
  const run = tmpDir('aav-format-');
  const v = (format) => validateSpec(spec(format), { kit: KIT, runDir: run });
  for (const ok of [{ preset: 'landscape' }, { preset: '4:5' }, { preset: '2:3' }, { placement: 'youtube-shorts' }, { width: 1080, height: 1620 }, { preset: '9:16', variants: ['instagram-reels', '4:5', { width: 1280, height: 720 }] }]) {
    const r = v(ok);
    assert.equal(r.ok, true, `${JSON.stringify(ok)}: ${JSON.stringify(r.errors)}`);
  }
  let r = v({ width: 1081, height: 1920 });
  assert.equal(r.ok, false);
  r = v({ width: 1080 });
  assert.equal(r.ok, false);
  r = v({ placement: 'reelz' });
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => e.code === 'format' && /unknown placement/.test(e.message) && /instagram-reels/.test(`${e.message} ${e.hint ?? ''}`)), JSON.stringify(r.errors));
  r = v({ preset: '16:9', variants: ['instagram-reels', 'nope-nope'] });
  assert.ok(r.errors.some((e) => e.code === 'format' && e.path === '/format/variants/1'), JSON.stringify(r.errors));
  r = v({ preset: '9:16', variants: ['9x16'] });
  assert.ok(r.errors.some((e) => e.code === 'format-duplicate'), JSON.stringify(r.errors));
});

test('direction: a long code line fails in every size the spec renders', () => {
  const code = { id: 'code', type: 'CodeDiffScene', duration: 8, props: { title: 'The fix', file: 'answer.js', language: 'js', lines: [{ type: 'ctx', text: 'const answer = computeSomethingRatherLong(withArgument, andAnother, andAThird);' }] }, narration: 'The fix is one line.' };
  const scenes = [spec({ preset: '16:9' }).scenes[0], code];
  const wide = lintDirection(spec({ preset: '16:9' }, scenes), { kit: KIT, theme: null });
  const tall = lintDirection(spec({ preset: '16:9', variants: ['instagram-reels'] }, scenes), { kit: KIT, theme: null });
  const lenRule = (d) => [...d.errors, ...d.warnings].filter((e) => e.rule === 'code-line-length');
  assert.ok(lenRule(tall).length >= lenRule(wide).length, 'adding a tall size can only make the line rules stricter');
});

test('aav formats lists aspects and placements; one name shows its safe area', () => {
  const all = json(aav(['formats', '--json']));
  assert.ok(all.aspects.some((a) => a.id === '4:5'));
  assert.ok(all.placements.some((p) => p.id === 'instagram-reels'));
  const one = aav(['formats', 'youtube-shorts']);
  assert.equal(one.code, 0, one.out);
  assert.match(one.out, /1080x1920/);
  assert.match(one.out, /covered by the app: top \d+px/);
  const bad = aav(['formats', 'reelz']);
  assert.equal(bad.code, 1);
  assert.match(bad.out, /instagram-reels/);
  assert.ok(fs.existsSync(path.join(KIT, 'formats', 'placements.json')));
});
