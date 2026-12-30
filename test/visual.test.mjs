/**
 * The agent's own visual: inline theme, fonts, css/svg backgrounds, their checks, the pixel
 * contrast and the segment cache. Chromium is used to open and seek compositions; nothing here
 * renders a video.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { ROOT, aav, copySpec, hasEngine, json, sh, tmpDir } from './helpers/run.mjs';
import { backgroundContrast } from '../cli/src/lib/bg-contrast.mjs';
import { MAX_BACKGROUND_BYTES, backgroundErrors, renderBackground } from '../cli/src/lib/background.mjs';
import { compose } from '../cli/src/lib/compose.mjs';
import { scopeCss } from '../cli/src/lib/css-scope.mjs';
import { browserExecutable, loadPlaywright, resolveEngine } from '../cli/src/lib/engine.mjs';
import { fontCatalog } from '../cli/src/lib/fonts.mjs';
import { resolveFormat } from '../cli/src/lib/format.mjs';
import { qaVideo } from '../cli/src/lib/qa.mjs';
import { buildSegments, segmentKey } from '../cli/src/lib/segments.mjs';
import { validateSpec } from '../cli/src/lib/spec.mjs';
import { textFit } from '../cli/src/lib/text-fit.mjs';
import { loadTheme, parseColor } from '../cli/src/lib/theme.mjs';
import { quantizeSpec } from '../cli/src/lib/timing.mjs';

const KIT = path.join(ROOT, 'kit', '.aav');
const engine = hasEngine() ? resolveEngine() : null;
const skip = !engine && 'ffmpeg or render dependencies missing';
const skipBrowser = skip || (!browserExecutable(engine) && 'Chromium missing');

// a CI job that sets this must run every test: a missing tool fails it instead of skipping
if (process.env.AAV_REQUIRE_BROWSER === '1') test('Chromium and FFmpeg are here, so nothing is skipped', () => assert.equal(skipBrowser, false));

const title = (id, extra = {}) => ({ id, type: 'TitleScene', duration: 3, narration: `Scene ${id} speaks.`, props: { title: `Title ${id}`, subtitle: 'A line under it' }, ...extra });
const code = (id, extra = {}) => ({ id, type: 'CodeDiffScene', duration: 3, evidenceIds: ['ev'], props: { file: 'a.js', lines: [{ type: 'add', text: 'const total = price * count;' }] }, ...extra });
const baseSpec = (extra = {}) => ({
  schemaVersion: 1,
  meta: { title: 'Visual', language: 'en-US', recipe: 'demo' },
  format: { width: 640, height: 360, fps: 24 },
  evidence: [{ id: 'ev', type: 'observed', claim: 'a claim', ref: { label: 'test' } }],
  scenes: [title('one'), code('two'), title('three')],
  ...extra,
});

const check = (spec) => validateSpec(structuredClone(spec), { kit: KIT, runDir: tmpDir('aav-vis-') });
const messages = (spec) => check(spec).errors.map((e) => e.message).join('\n');

async function composed(spec, opts = {}) {
  const runDir = opts.runDir ?? tmpDir('aav-vis-');
  const c = await compose({ spec: structuredClone(spec), runDir, kit: opts.kit ?? KIT, engine: opts.engine ?? engine, only: opts.only ?? null, compDir: opts.only === undefined ? null : path.join(runDir, 'iso') });
  return { ...c, runDir, html: fs.readFileSync(path.join(c.compDir, 'index.html'), 'utf8') };
}

const fontsIn = (compDir) => fs.readdirSync(path.join(compDir, 'assets', 'fonts')).sort();

async function withPage(compDir, width, height, fn) {
  const pw = await loadPlaywright(engine);
  const browser = await pw.chromium.launch({ executablePath: browserExecutable(engine), args: ['--no-sandbox', '--disable-gpu'] });
  try {
    const page = await browser.newPage({ viewport: { width, height } });
    await page.goto(pathToFileURL(path.join(compDir, 'index.html')).href);
    await page.evaluate(() => document.fonts.ready.then(() => true));
    return await fn(page);
  } finally {
    await browser.close();
  }
}

/** Loads the HyperFrames runtime in the page, as the render does, and seeks with it. */
async function hyperframes(page) {
  await page.addScriptTag({ path: path.join(ROOT, 'node_modules', 'hyperframes', 'dist', 'hyperframe.runtime.iife.js') });
  await page.waitForFunction(() => window.__playerReady);
  return (t) => page.evaluate((x) => window.__player.renderSeek(x), t);
}

// ---------------------------------------------------------------- theme

const LIGHT = { bg: '#FBF7F0', surface: '#FFFFFF', surface2: '#F0E9DC', ink: '#1F1B16', muted: '#5A5248', accent: '#8A3B12', accent2: '#1D5C63', good: '#1F6B33', bad: '#A32020', captionBg: 'rgba(255,255,255,0.92)' };

test('inline theme: a full one and a partial one that inherits the default', () => {
  const def = loadTheme(KIT);
  const full = { colors: LIGHT, fonts: { display: 'Lora', mono: 'IBM Plex Mono' }, textPairs: [['accent2', 'bg']] };
  assert.equal(check(baseSpec({ theme: full })).ok, true, messages(baseSpec({ theme: full })));
  const t = loadTheme(KIT, full);
  assert.equal(t.colors.bg, '#FBF7F0');
  assert.deepEqual(t.fonts, full.fonts);
  assert.ok(t.textPairs.some((p) => p.join() === 'accent2,bg'), 'own pair added');
  assert.equal(t.textPairs.length, def.textPairs.length + 1, 'default pairs kept');
  assert.equal(t.codeTheme, 'github-light', 'code follows a light surface');

  const partial = loadTheme(KIT, { colors: { accent: '#FF9ECF' } });
  assert.deepEqual(partial.colors, { ...def.colors, accent: '#FF9ECF' });
  assert.deepEqual(partial.fonts, def.fonts);
  assert.deepEqual(partial.textPairs, def.textPairs);
  assert.equal(partial.codeTheme, def.codeTheme);
});

test('inline theme reaches the scenes, the code block, the captions and the progress bar', { skip }, async () => {
  const theme = { colors: { ...LIGHT, badge: '#FFD166' }, fonts: { display: 'Lora', mono: 'IBM Plex Mono' } };
  const c = await composed(baseSpec({ theme, captions: { style: 'karaoke' } }));
  for (const [k, v] of Object.entries(theme.colors)) assert.ok(c.html.includes(`--${k}:${v}`), k);
  assert.match(c.html, /font-family:'Lora',sans-serif/);
  assert.match(c.html, /\.aav-code\{[^}]*font-family:'IBM Plex Mono'/);
  assert.match(c.html, /\.aav-progress\{[^}]*var\(--accent\),var\(--accent2\)/);
  assert.match(c.html, /aav-cap-lit\{from\{color:var\(--ink\)\}to\{color:var\(--badge\)\}/);
  // github-light colors in the highlighted code
  assert.match(c.html, /color:#D73A49/i);
});

test('a named theme and themes/custom/ keep working; no theme and no background change nothing', { skip }, async () => {
  const kit = path.join(tmpDir('aav-kit-'), '.aav');
  fs.cpSync(KIT, kit, { recursive: true });
  fs.mkdirSync(path.join(kit, 'themes', 'custom'), { recursive: true });
  fs.writeFileSync(path.join(kit, 'themes', 'custom', 'brand.json'), JSON.stringify({ colors: { accent: '#FF00AA' }, fonts: { display: 'Brand Sans' } }));
  const spec = baseSpec({ theme: 'brand' });
  assert.equal(validateSpec(structuredClone(spec), { kit, runDir: tmpDir() }).ok, true);
  const c = await composed(spec, { kit });
  assert.match(c.html, /--accent:#FF00AA/);
  // a family outside the catalog keeps the bundled Inter under its name, as before
  assert.match(c.html, /@font-face\{font-family:'Brand Sans'[^}]*assets\/fonts\/inter-latin-400-normal\.woff2/);

  const plain = await composed(baseSpec());
  const named = await composed(baseSpec({ theme: 'default' }));
  assert.equal(plain.html, named.html);
  assert.doesNotMatch(plain.html, /aav-agent-bg|--ok:|data-aav-bg/);
  assert.deepEqual(fontsIn(plain.compDir).filter((f) => !/^(inter|jetbrains-mono)-/.test(f)), []);
});

test('theme errors name the field or pair and the fix', () => {
  const bad = (theme) => messages(baseSpec({ theme }));
  assert.match(bad({ colors: { accent: 'tomato' } }), /theme\.colors\.accent "tomato" is not a color; write it as #RGB/);
  assert.match(bad({ fonts: { display: 'Comic Sans MS' } }), /theme\.fonts\.display "Comic Sans MS" is not in the font catalog; use one of: Inter, .*Lora/);
  const low = bad({ colors: { ink: '#333333' } });
  assert.match(low, /text pair ink on bg has contrast [\d.]+:1 \(min 4\.5:1\); make theme\.colors\.ink \(#333333\) or theme\.colors\.bg/);
  assert.match(bad({ colors: { ink: 'rgb(999,999,999)' } }), /theme\.colors\.ink .* is not a color/);
  assert.match(bad({ textPairs: [['nope', 'bg']] }), /text pair nope on bg names a color the theme does not have/);
  // through the CLI, too
  const run = tmpDir('aav-vis-');
  fs.writeFileSync(path.join(run, 'video.spec.json'), JSON.stringify(baseSpec({ theme: { colors: { ink: '#333333' } } })));
  const r = aav(['spec', 'validate', run, '--json']);
  assert.equal(r.code, 1);
  assert.equal(json(r).schema.errors[0].path, '/theme/textPairs/ink-bg');
});

// ---------------------------------------------------------------- fonts

test('the catalog has 10+ OFL families in sans, serif, mono and display, each with its license file', () => {
  const fonts = fontCatalog(KIT);
  assert.ok(fonts.length >= 10, String(fonts.length));
  assert.deepEqual([...new Set(fonts.map((f) => f.category))].sort(), ['display', 'mono', 'sans', 'serif']);
  for (const f of fonts) {
    assert.equal(f.license, 'OFL-1.1', f.family);
    if (f.source !== 'kit') continue;
    const dir = path.join(KIT, 'fonts', f.slug);
    assert.match(fs.readFileSync(path.join(dir, 'LICENSE'), 'utf8'), /SIL Open Font License/i, f.family);
    for (const w of f.weights) for (const s of ['latin', 'latin-ext']) assert.equal(fs.readFileSync(path.join(dir, `${f.slug}-${s}-${w}-normal.woff2`)).subarray(0, 4).toString(), 'wOF2');
    const extra = fs.readdirSync(dir).filter((x) => x !== 'LICENSE' && !/-latin(-ext)?-(400|600|700|800)-normal\.woff2$/.test(x));
    assert.deepEqual(extra, [], f.family);
  }
});

test('aav fonts lists every family with category, weights and license', () => {
  const r = aav(['fonts', '--json']);
  assert.equal(r.code, 0, r.out);
  const { fonts } = json(r);
  assert.equal(fonts.length, fontCatalog(KIT).length);
  assert.deepEqual(fonts.find((f) => f.family === 'Lora'), { family: 'Lora', category: 'serif', weights: [400, 600, 700], license: 'OFL-1.1' });
  assert.match(aav(['fonts']).stdout, /IBM Plex Mono\s+mono\s+weights 400, 600, 700\s+OFL-1\.1/);
});

test('a composition gets only the files of the families it uses, and they load', { skip: skipBrowser, timeout: 120000 }, async () => {
  const c = await composed(baseSpec({ theme: { fonts: { display: 'Playfair Display', mono: 'IBM Plex Mono' } } }));
  const files = fontsIn(c.compDir);
  assert.ok(files.length > 0 && files.every((f) => /^(playfair-display|ibm-plex-mono)-/.test(f)), files.join());
  assert.doesNotMatch(c.html, /font-family:'Inter';|font-family:'JetBrains Mono';|Virgil';font-style/);
  const loaded = await withPage(c.compDir, c.width, c.height, (page) => page.evaluate(() => [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family.replace(/"/g, ''))));
  assert.ok(loaded.includes('Playfair Display') && loaded.includes('IBM Plex Mono'), loaded.join());
});

test('kit families compose without the engine\'s font packages', { skip }, async () => {
  const bare = { ...engine, fonts: { inter: path.join(tmpDir(), 'no'), mono: path.join(tmpDir(), 'no'), hand: path.join(tmpDir(), 'no') } };
  const c = await composed(baseSpec({ theme: { fonts: { display: 'Roboto', mono: 'IBM Plex Mono' } }, scenes: [title('one')] }), { engine: bare });
  assert.ok(fontsIn(c.compDir).includes('roboto-latin-800-normal.woff2'));
});

// ---------------------------------------------------------------- background

const ANIMATED = {
  css: `:root{background:var(--bg)} .orb{animation:drift 2s linear infinite alternate} @keyframes drift{to{transform:translateX(200px)}}
body::after{content:"";position:absolute;left:0;bottom:30px;width:30%;height:12px;background:var(--accent2);animation:drift 1s linear infinite}`,
  svg: '<svg viewBox="0 0 640 360"><defs><radialGradient id="glow"><stop offset="0" stop-color="var(--accent)"/><stop offset="1" stop-color="var(--bg)"/></radialGradient></defs><circle class="orb" cx="420" cy="80" r="60" fill="url(#glow)"/></svg>',
};

test('video background: every scene gets it, one with its own replaces it, and it sits behind the content', { skip }, async () => {
  const spec = baseSpec({ background: ANIMATED });
  spec.scenes[2].background = { css: ':root{background:#111122}' };
  assert.equal(check(spec).ok, true, messages(spec));
  const c = await composed(spec);
  const scenes = c.html.split('<div id="scene-').slice(1);
  assert.equal(scenes.length, 3);
  for (const s of scenes) assert.ok(s.indexOf('class="aav-agent-bg" data-aav-bg="1"') >= 0 && s.indexOf('class="aav-agent-bg"') < s.indexOf('class="aav-in"'));
  assert.ok(scenes[0].includes('<circle') && scenes[1].includes('<circle'));
  assert.ok(!scenes[2].includes('<circle'), 'override');
  // ids are per scene, so two scenes never share a gradient
  assert.ok(c.html.includes('id="s0-bg-glow"') && c.html.includes('url(#s1-bg-glow)'));
});

test('background CSS cannot reach the scene, and theme colors are variables inside it', { skip: skipBrowser, timeout: 120000 }, async () => {
  const hostile = {
    css: `h1{display:none} p,*{color:rgb(1,2,3) !important} body{font-size:3px} #root{opacity:0.5} :root{z-index:99;position:static;border-top:4px solid var(--accent)} .aav-title{display:none}
      html body .aav-in{display:none} :root:not(#a#b){position:static !important;overflow:visible !important} :root ~ .aav-in{display:none} + .aav-in{display:none} ~ div{display:none} :root + div{visibility:hidden} body > * ~ * {outline:1px solid red}
      @media (min-width:1px){.aav-subtitle{display:none}} @supports (display:block){ .aav-title{display:none} } @keyframes aav-rise{to{opacity:0}}
      i{--a:var(--ok);--b:var(--warn);--c:var(--danger);--d:var(--badgeInk)}`,
    svg: '<svg><style>.aav-title{display:none} rect{fill:var(--surface)}</style><rect width="10" height="10"/></svg>',
  };
  const theme = { colors: { accent: '#FF0000' } };
  const c = await composed(baseSpec({ theme, background: hostile, scenes: [title('one')] }));
  const seen = await withPage(c.compDir, c.width, c.height, (page) =>
    page.evaluate(() => {
      const style = (sel) => getComputedStyle(document.querySelector(sel));
      const bg = style('.aav-agent-bg');
      return {
        title: style('.aav-title').display,
        subtitle: style('.aav-subtitle').display,
        content: [style('.aav-in').display, style('.aav-in').visibility],
        color: style('.aav-title').color,
        root: style('#root').opacity,
        body: style('body').fontSize,
        layer: [bg.position, bg.zIndex, bg.pointerEvents, bg.overflow, bg.borderTopColor],
        rise: [...document.querySelectorAll('style')].some((s) => /@keyframes s0-bg-aav-rise/.test(s.textContent)),
        cap: style('.aav-cap>span').outlineStyle,
      };
    }),
  );
  assert.equal(seen.title, 'block');
  assert.equal(seen.subtitle, 'block');
  assert.deepEqual(seen.content, ['flex', 'visible']);
  assert.notEqual(seen.color, 'rgb(1, 2, 3)');
  assert.equal(seen.root, '1');
  assert.notEqual(seen.body, '3px');
  assert.deepEqual(seen.layer, ['absolute', '0', 'none', 'hidden', 'rgb(255, 0, 0)']);
  assert.ok(seen.rise, 'the background\'s keyframes are renamed');
  assert.equal(seen.cap, 'none');
  for (const name of ['--ok:var(--good)', '--warn:var(--badge)', '--danger:var(--bad)']) assert.ok(c.html.includes(name), name);
});

test('selectors are rewritten, inside @media and @supports too; keyframes are kept', () => {
  const out = scopeCss('h1, p:is(.a,.b), * {x:y} :root{x:y} body.dark .c{x:y} @media (min-width:1px){ html > .d{x:y} } @keyframes k{from{x:y}50%{x:z}}', { scope: '.s0 .bg', names: new Map([['k', 's0-k']]) });
  assert.match(out, /^\.s0 \.bg h1,\.s0 \.bg p:is\(\.a,\.b\),\.s0 \.bg \*\{x:y\}/);
  assert.match(out, /\.s0 \.bg\{x:y\}/);
  assert.match(out, /\.s0 \.bg\.dark \.c\{x:y\}/);
  assert.match(out, /@media \(min-width:1px\)\{\n\.s0 \.bg > \.d\{x:y\}/);
  assert.match(out, /@keyframes s0-k\{from\{x:y\}50%\{x:z\}\}/);
});

test('a background animation starts with its scene and two loads give the same frames', { skip: skipBrowser, timeout: 180000 }, async () => {
  const spec = baseSpec({ background: ANIMATED });
  const c = await composed(spec, { only: 1 });
  const frames = (wait) =>
    withPage(c.compDir, c.width, c.height, async (page) => {
      await page.waitForTimeout(wait);
      const seek = await hyperframes(page);
      const out = [];
      for (const t of [0, 0.5, 1.25, 2.5]) {
        await seek(t);
        const times = await page.evaluate(() => document.getAnimations().filter((a) => a.effect.target.closest('.aav-agent-bg')).map((a) => Math.round(a.currentTime)));
        // the svg element and the pseudo-element, both at the scene's time
        assert.deepEqual(times, [t * 1000, t * 1000], `t=${t}`);
        out.push(createHash('sha256').update(await page.screenshot()).digest('hex'));
      }
      return out;
    });
  const first = await frames(0);
  assert.deepEqual(await frames(700), first);
  assert.equal(new Set(first).size, 4, 'the background moves');
});

test('the background layer keeps its raster scale and is born paused', () => {
  const { css, html } = renderBackground({ css: ':root{animation:k 1s}' }, { cls: 's0', colors: {} });
  // Chromium would otherwise redraw a shrinking shape when it happens to get to it: two renders differed
  assert.match(html, /class="aav-agent-bg"[^>]*style="[^"]*will-change:transform !important/);
  assert.match(css, /^#root \.s0 \.aav-agent-bg,[^{]*\{animation-play-state:paused !important\}/);
});

// Real renders with HyperFrames: two orbs whose scale goes up and down again, the second one faster.
// Without the raster scale held, frames differed between renders once the scale came down.
const skipRender = skipBrowser || (process.env.AAV_SKIP_E2E === '1' && 'AAV_SKIP_E2E=1');
test('two real renders of an animated background give the same frames', { skip: skipRender, timeout: 900000 }, () => {
  const run = copySpec(path.join(ROOT, 'examples', 'specs', 'valid', 'tour-pt-br'));
  const file = path.join(run, 'video.spec.json');
  const spec = JSON.parse(fs.readFileSync(file, 'utf8'));
  const skill = fs.readFileSync(path.join(ROOT, 'kit', 'skills', 'aav-plan', 'SKILL.md'), 'utf8').replace(/\r\n/g, '\n');
  // the circles of the skill's "slow shapes" example
  const shapes = [...skill.matchAll(/```json\n([\s\S]*?)```/g)].map((m) => JSON.parse(`{${m[1].trim()}}`).background).find((b) => b.svg);
  const orbs = '.orb{opacity:0.12;animation:float 6s ease-in-out infinite alternate} @keyframes float{from{transform:translate(0,0) scale(1)}to{transform:translate(90px,-50px) scale(1.15)}}';
  const list = spec.scenes.find((x) => x.id === 'list');
  spec.scenes = [{ ...list, background: { css: `${orbs} .orb:nth-of-type(2){animation-duration:4s;animation-direction:alternate-reverse}`, svg: shapes.svg } }];
  fs.writeFileSync(file, JSON.stringify(spec));
  const frames = () => {
    const r = aav(['render', run, '--no-voice', '--no-cache', '--force', '--json'], { timeout: 900000 });
    const result = JSON.parse(r.stdout);
    assert.ok(result.video, r.out);
    const dir = path.join(run, 'segments', result.format.name);
    const [segment] = JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8')).scenes;
    const md5 = sh('ffmpeg', ['-v', 'error', '-nostdin', '-i', path.join(dir, segment.file), '-f', 'framemd5', '-']);
    assert.equal(md5.code, 0, md5.out);
    return md5.stdout.split(/\r?\n/).filter((l) => l && !l.startsWith('#')).map((l) => l.split(',').at(-1).trim());
  };
  const first = frames();
  const second = frames();
  assert.equal(first.length, Math.round(list.duration * spec.format.fps));
  assert.deepEqual(first.flatMap((h, i) => (h === second[i] ? [] : [i])), [], 'frames that differ between the two renders');
});

const bgErrors = (background) => backgroundErrors(background, 'scene one').join('\n');

test('background checks refuse scripts, events, embeds, SMIL, imports and anything external', () => {
  const svg = (inner) => ({ svg: `<svg>${inner}</svg>` });
  const refused = [
    [svg('<script>alert(1)</script>'), /<script> is not allowed/],
    [svg('<SCRIPT/>'), /<script> is not allowed/],
    [{ css: 'a::after{content:"</script>"}' }, /<script> is not allowed/],
    [{ svg: '<svg onload="x()"></svg>' }, /event attribute onload/],
    [svg('<rect OnClick="x()"/>'), /event attribute OnClick/],
    [svg('<rect onanimationstart="x()"/>'), /onanimationstart/],
    [{ css: 'a{content:"<img onerror=x()>"}' }, /markup inside CSS|on\*/],
    ...['foreignObject', 'iframe', 'object', 'embed', 'audio', 'video', 'link', 'meta', 'base', 'animate', 'animateTransform', 'animateMotion', 'animateColor', 'set', 'mpath'].map((t) => [svg(`<${t}/>`), new RegExp(`<${t.toLowerCase()}> is not allowed`)]),
    [svg('<image href="#a"/>'), /<image> is not allowed/],
    [{ css: '@import "x.css";' }, /@import is not allowed/],
    [{ css: '@IMPORT url(#a);' }, /@import is not allowed/],
    [{ css: '@\\69 mport "x";' }, /@import is not allowed/],
    [{ css: '@font-face{font-family:x}' }, /@font-face is not allowed/],
    [svg('<style>@font-face{font-family:x}</style>'), /@font-face is not allowed/],
    [svg('<style>@&#105;mport "x";</style>'), /@import is not allowed/],
    ...['http://a.example/i', 'https://a.example/i', '//a.example/i', 'data:image/png;base64,AA', 'javascript:x', 'file:///etc/passwd', 'img/a.svg', '../a'].flatMap((u) => [
      [{ css: `a{background:url(${u})}` }, /url\(\) may only point to an #id|script in a value/],
      [svg(`<rect fill="url('${u}')"/>`), /url\(\) may only point to an #id|script in a value/],
      [svg(`<use href="${u}"/>`), /may only point to an #id|script in a value/],
      [svg(`<use xlink:href="${u}"/>`), /may only point to an #id|script in a value/],
    ]),
    [{ css: 'a{background:\\75 rl(http://a.example)}' }, /url\(\)/],
    [{ css: 'a{background:URL( "https://a.example" )}' }, /url\(\)/],
    [{ css: 'a{background:image-set("a.png" 1x)}' }, /image-set\(\) is not allowed/],
    [{ css: 'a{width:expression(alert(1))}' }, /script in a value/],
    [svg('<use href="&#106;avascript:x"/>'), /may only point to an #id|script in a value/],
    [svg('<use href="&Tab;https://a.example"/>'), /entity &Tab; is not allowed/],
    [svg('<rect fill="u&#x72;l(https://a.example)"/>'), /url\(\)/],
    [svg('<rect style="fill:url(https://a.example)"/>'), /url\(\)/],
    [svg('<style>a{b:url(https://a.example)}</style>'), /url\(\)/],
    [svg('<rect data-start="0"/>'), /data-\* attributes/],
    [svg('<rect class="a aav-scene"/>'), /belong to the video/],
    [svg('<!--> <rect/> -->'), /malformed comment/],
    [svg('<rect width=1/>'), /name="value"/],
    [{ svg: '<div></div>' }, /<div> is not allowed/],
    [{ svg: '<svg><rect></svg>' }, /does not match|not closed/],
    [{ css: 'a{b:c}}' }, /text outside a rule|unbalanced|unexpected/],
    [{ css: 'a{color:rgb(}' }, /missing|unbalanced/],
    [{ css: 'a{ & b{c:d} }' }, /nesting is not supported/],
    [{ css: 'a\\ {x:y}' }, /backslash before a space/],
    [{ css: 'a{background:u\\72\r\nl(data:image/png;base64,AA)}' }, /url\(\) may only point to an #id/],
    [{ css: '@property --ink{syntax:"*"}' }, /@property is not allowed/],
  ];
  for (const [bg, re] of refused) {
    const got = bgErrors(bg);
    assert.match(got, re, JSON.stringify(bg));
    assert.match(got, /^scene one: background\.(css|svg): .* in "/, got);
  }
});

test('background checks allow #id references and report the size limit', () => {
  assert.equal(bgErrors({ css: 'a{fill:url(#g);filter:url("#f")} .only{content:"x"}', svg: '<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><!-- ok --><defs><linearGradient id="g"/></defs><use href="#g"/><use xlink:href="#g"/><rect fill="url(#g)"/><text>5 &lt; 6 &amp; on = off</text></svg>' }), '');
  const big = { css: `a{content:"${'é'.repeat(MAX_BACKGROUND_BYTES / 2)}"}` };
  assert.match(bgErrors(big), new RegExp(`^scene one: the background is ${Buffer.byteLength(big.css)} bytes .*64 KB \\(65536 bytes\\)$`));
  const at = (n) => ({ css: `/*${'x'.repeat(n - 4)}*/` });
  assert.equal(bgErrors(at(65536)), '');
  assert.match(bgErrors(at(65537)), /65537 bytes/);
});

test('aav spec validate names the video or the scene and shows the snippet', () => {
  const spec = baseSpec({ background: { svg: '<svg><script>x</script></svg>' } });
  spec.scenes[1].background = { css: 'a{background:url(https://a.example/x.png)}' };
  const got = messages(spec);
  assert.match(got, /^video: background\.svg: <script> is not allowed in ".*<script>x/m);
  assert.match(got, /^scene two: background\.css: url\(\) .* in ".*url\(https:\/\/a\.example/m);
});

test('the rewritten svg keeps its references and styles inside the scene', () => {
  const { css, html } = renderBackground({ css: '#dot{fill:url(#g)}', svg: '<svg><defs><linearGradient id="g"/></defs><circle id="dot" style="animation: k 1s"/><style>@keyframes k{to{opacity:0}} circle{stroke:url(#g)}</style></svg>' }, { cls: 's4', colors: {} });
  assert.match(css, /\.s4 \.aav-agent-bg #s4-bg-dot\{fill:url\(#s4-bg-g\)\}/);
  assert.match(html, /id="s4-bg-dot" style="animation: s4-bg-k 1s"/);
  assert.match(html, /@keyframes s4-bg-k\{to\{opacity:0\}\}\n\.s4 \.aav-agent-bg circle\{stroke:url\(#s4-bg-g\)\}/);
});

// ---------------------------------------------------------------- pixel contrast

async function contrastOf(spec) {
  const c = await composed(spec);
  return { ...(await backgroundContrast({ runDir: c.runDir, engine, compDir: c.compDir, fps: c.fps })), c };
}

test('pixel contrast: passes over a calm background, fails at the worst instant with scene, time and fix', { skip: skipBrowser, timeout: 240000 }, async () => {
  const calm = await contrastOf(baseSpec({ background: { css: ':root{background:linear-gradient(#0B1020,#1B2547)}' } }));
  assert.deepEqual(calm.failures, [], JSON.stringify(calm.failures));
  assert.equal(calm.scenes, 3);
  assert.ok(calm.checked > 0 && calm.instants >= 9, `${calm.checked} texts, ${calm.instants} instants`);

  // white only in the middle of scene two: the other instants are fine
  const flash = { css: ':root{animation:flash 3s linear both} @keyframes flash{0%,40%{background:#0B1020}50%{background:#FFFFFF}60%,100%{background:#0B1020}}' };
  const spec = baseSpec();
  spec.scenes[0].background = flash;
  const bad = await contrastOf(spec);
  assert.equal(bad.scenes, 1);
  assert.equal(bad.failures.length, 1);
  const [f] = bad.failures;
  assert.equal(f.scene, 'one');
  assert.ok(Math.abs(f.at - 1.5) < 0.1, `at ${f.at}`);
  assert.ok(f.ratio < 4.5, String(f.ratio));
  assert.match(f.fix, /dark scrim.*rgba\(0,0,0,0\.8\)/);

  const report = qaVideo({ spec, runDir: bad.c.runDir, video: path.join(bad.c.runDir, 'video.mp4'), kit: KIT, contrast: bad });
  const item = report.checks.find((x) => x.id === 'background-contrast');
  assert.equal(item.ok, false);
  assert.equal(item.level, 'error');
  assert.match(item.detail, /scene one at 1\.\d+s: contrast [\d.]+:1 \(needs 4\.5:1\).*scrim/);

  // the suggested scrim is enough
  const fixed = structuredClone(spec);
  fixed.scenes[0].background = { css: `${flash.css} :root::after{content:'';position:absolute;inset:0;background:rgba(0,0,0,0.8)}` };
  assert.deepEqual((await contrastOf(fixed)).failures, []);
});

test('the background cannot hide from the contrast check or leave its box', { skip: skipBrowser, timeout: 180000 }, async () => {
  for (const css of [
    ':root{background:#fff;transition:opacity 0s 1000s}',
    ":root{display:contents} :root::after{content:'';position:fixed;inset:0;z-index:999;background:#fff}",
    ':root:not(#a#b){opacity:1 !important;transition:all 99s !important;background:#fff}',
  ]) {
    const r = await contrastOf(baseSpec({ background: { css }, scenes: [title('one')] }));
    assert.equal(r.failures.length, 1, css);
    const above = await withPage(r.c.compDir, r.c.width, r.c.height, (page) => page.evaluate(() => getComputedStyle(document.querySelector('.aav-agent-bg')).display));
    assert.equal(above, 'block');
  }
});

test('pixel contrast over whiteboards: the texts on the paper pass, a bad title still fails', { skip: skipBrowser, timeout: 240000 }, async () => {
  const run = copySpec(path.join(ROOT, 'examples', 'specs', 'valid', 'whiteboard'));
  const spec = JSON.parse(fs.readFileSync(path.join(run, 'video.spec.json'), 'utf8'));
  assert.deepEqual(spec.scenes.map((s) => s.type), ['MindMapScene', 'GraphScene']);
  const contrast = async (css) => {
    const c = await composed({ ...spec, background: { css } }, { runDir: run });
    return backgroundContrast({ runDir: run, engine, compDir: c.compDir, fps: c.fps });
  };
  const good = await contrast(':root{background:var(--bg)}');
  assert.deepEqual(good.failures, [], JSON.stringify(good.failures));
  assert.equal(good.scenes, 2);
  assert.ok(good.checked > 0);
  // the light ink of the titles on white
  const bad = await contrast(':root{background:#fff}');
  assert.deepEqual(bad.failures.map((f) => f.scene), ['parts', 'flow']);
  for (const f of bad.failures) assert.ok(f.ratio < 1.5, `${f.scene}: ${f.ratio} under "${f.text}"`);
});

test('text-fit ignores the background\'s own text and still checks the scene\'s', { skip: skipBrowser, timeout: 180000 }, async () => {
  const background = { svg: '<svg viewBox="0 0 640 360"><text x="620" y="20" fill="#222">a long decorative line that leaves the frame</text></svg>' };
  const c = await composed(baseSpec({ background }));
  const fit = await textFit({ runDir: c.runDir, engine, compDir: c.compDir });
  assert.ok(fit.checked > 0);
  assert.deepEqual(fit.issues, [], JSON.stringify(fit.issues));
});

test('aav qa adds the contrast check only when the spec has an agent background', { skip: skipBrowser, timeout: 180000 }, () => {
  const qa = (spec) => {
    const run = tmpDir('aav-vis-');
    fs.writeFileSync(path.join(run, 'video.spec.json'), JSON.stringify(spec));
    assert.equal(aav(['compose', run]).code, 0);
    return json(aav(['qa', run, '--json'])).checks;
  };
  assert.equal(qa(baseSpec()).find((x) => x.id === 'background-contrast'), undefined);
  const failed = qa(baseSpec({ background: { css: ':root{background:#fff}' } })).find((x) => x.id === 'background-contrast');
  assert.equal(failed.ok, false, failed.detail);
});

// ---------------------------------------------------------------- segment cache

test('segment keys follow the effective background of each scene', { skip, timeout: 300000 }, async () => {
  const keys = async (spec) => {
    const run = tmpDir('aav-seg-');
    const q = quantizeSpec(spec);
    const segments = await buildSegments({
      spec: q, runDir: run, kit: KIT, engine, format: resolveFormat(q.format, KIT),
      renderScene: async (_c, out, want) => {
        const r = sh('ffmpeg', ['-v', 'error', '-nostdin', '-y', '-f', 'lavfi', '-i', `color=s=${want.width}x${want.height}:r=24`, '-frames:v', String(want.frames), '-c:v', 'libx264', '-preset', 'ultrafast', '-bf', '0', '-pix_fmt', 'yuv420p', out]);
        assert.equal(r.code, 0, r.out);
      },
    });
    return segments.map((s) => path.basename(s.file));
  };
  const changed = (a, b) => a.map((k, i) => k !== b[i]);
  const spec = baseSpec({ background: ANIMATED });
  const first = await keys(spec);
  const edit = (fn) => {
    const s = structuredClone(spec);
    fn(s);
    return s;
  };
  assert.deepEqual(changed(first, await keys(spec)), [false, false, false]);
  assert.deepEqual(changed(first, await keys(edit((s) => (s.scenes[1].background = { css: ':root{background:#000}' })))), [false, true, false], 'one scene');
  assert.deepEqual(changed(first, await keys(edit((s) => (s.background = { css: ':root{background:#000}' })))), [true, true, true], 'video background');
  assert.deepEqual(changed(first, await keys(edit((s) => (s.theme = { colors: { accent: '#FFAA00' } })))), [true, true, true], 'theme');
  assert.deepEqual(changed(first, await keys(edit((s) => (s.scenes[0].duration = 4)))), [true, false, false], 'duration');
});

test('the segment key covers the files of the composition', () => {
  const dir = tmpDir();
  fs.writeFileSync(path.join(dir, 'index.html'), 'a');
  const before = segmentKey(dir, {});
  fs.writeFileSync(path.join(dir, 'index.html'), 'b');
  assert.notEqual(segmentKey(dir, {}), before);
});

// ---------------------------------------------------------------- skill

test('aav-plan guides the look and documents the contract', () => {
  // a Windows checkout has CRLF line breaks
  const skill = fs.readFileSync(path.join(ROOT, 'kit', 'skills', 'aav-plan', 'SKILL.md'), 'utf8').replace(/\r\n/g, '\n');
  for (const re of [/subject and the people who will watch/, /`colors`/, /`fonts`/, /`textPairs`/, /aav fonts/, /scene\.background/, /var\(--accent\)/, /var\(--badgeInk\)/, /@keyframes/, /starts when its scene starts/, /no selector reaches/, /64 KB \(65536 bytes\)/, /4\.5:1/, /starting points, not a list to choose from/]) assert.match(skill, re);
  // the examples are valid as written
  const blocks = [...skill.matchAll(/```json\n([\s\S]*?)```/g)].map((m) => JSON.parse(`{${m[1].trim()}}`));
  assert.ok(blocks.length >= 3);
  for (const b of blocks) {
    const spec = baseSpec(b);
    assert.equal(check(spec).ok, true, messages(spec));
    for (const name of Object.values(b.theme.colors)) assert.ok(parseColor(name));
  }
});
