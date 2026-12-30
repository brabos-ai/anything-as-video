/**
 * Pixel contrast over agent backgrounds. Opens the composition in the engine's Chromium and, for each
 * scene with such a background, at several instants of it: puts the background's animations at that
 * instant (everything else at rest, as in text-fit), hides the glyphs and reads the pixels under each
 * text. A second picture without the background tells which texts it shows through: the others sit on
 * an opaque card, whose colors the theme's text pairs already check. So do the texts of a whiteboard,
 * which are left out.
 *
 * Returns { scenes, checked, instants, failures: [{ scene, at, ratio, text, fix }] } or { skipped }.
 */
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { exists } from './util.mjs';
import { browserExecutable, loadPlaywright } from './engine.mjs';

export const MIN_CONTRAST = 4.5;
const FRACTIONS = [0.02, 0.2, 0.35, 0.5, 0.65, 0.85];
const MAX_INSTANTS = 24;

const AT_REST = `*:not(.aav-agent-bg, .aav-agent-bg *),*:not(.aav-agent-bg, .aav-agent-bg *)::before,*:not(.aav-agent-bg, .aav-agent-bg *)::after{animation:none!important}
*,*::before,*::after{transition:none!important}`;
// -webkit-text-fill-color hides glyphs and leaves currentColor borders and fills as they are
const NO_GLYPHS = `#root :not(.aav-agent-bg, .aav-agent-bg *){-webkit-text-fill-color:transparent!important;-webkit-text-stroke-color:transparent!important;text-shadow:none!important;text-decoration-color:transparent!important}
#root :not(.aav-agent-bg, .aav-agent-bg *):is(text, tspan, textPath){fill:transparent!important;stroke:transparent!important}`;

export async function backgroundContrast({ runDir, engine, compDir = null, fps = 30, min = MIN_CONTRAST }) {
  const index = path.join(compDir ?? path.join(runDir, 'composition'), 'index.html');
  if (!exists(index)) return { skipped: `no ${path.relative(runDir, index)} in the run` };
  if (!engine) return { skipped: 'render engine not found (run "aav setup")' };
  const exe = browserExecutable(engine);
  if (!exe) return { skipped: 'Chromium not found (run "aav setup")' };
  let browser;
  try {
    const pw = await loadPlaywright(engine);
    browser = await pw.chromium.launch({ executablePath: exe, args: ['--no-sandbox', '--disable-gpu'] });
    const page = await browser.newPage();
    const reader = await browser.newPage();
    await page.route('**/*', (route) => (route.request().url().startsWith('file:') ? route.continue() : route.abort()));
    await page.goto(pathToFileURL(index).href);
    const root = await page.evaluate(() => {
      const r = document.getElementById('root');
      return { w: Number(r.dataset.width), h: Number(r.dataset.height) };
    });
    await page.setViewportSize({ width: root.w, height: root.h });
    await page.addStyleTag({ content: AT_REST });
    await page.evaluate(() => document.fonts.ready);
    const scenes = await page.evaluate(() =>
      [...document.querySelectorAll('.aav-scene')]
        .filter((s) => s.querySelector('.aav-agent-bg'))
        .map((s) => ({ id: s.id.replace(/^scene-/, ''), el: s.id, start: Number(s.dataset.start), duration: Number(s.dataset.duration) })),
    );
    const report = { scenes: scenes.length, checked: 0, instants: 0, failures: [] };
    for (const scene of scenes) {
      await page.evaluate(showScene, scene);
      const instants = await page.evaluate(instantsOf, { ...scene, fractions: FRACTIONS, last: Math.max(0, scene.duration - 1 / fps), max: MAX_INSTANTS });
      const texts = new Set();
      let worst = null;
      let failing = 0;
      for (const t of instants) {
        const items = await page.evaluate(seek, { ...scene, t });
        const glyphs = await page.addStyleTag({ content: NO_GLYPHS });
        const shot = await page.screenshot();
        await page.evaluate(showBackground, false);
        const bare = await page.screenshot();
        await page.evaluate(showBackground, true);
        await glyphs.evaluate((el) => el.remove());
        const found = await reader.evaluate(measure, { shot: shot.toString('base64'), bare: bare.toString('base64'), items });
        report.instants++;
        for (const f of found) {
          texts.add(f.text);
          if (f.ratio >= min) continue;
          failing++;
          if (!worst || f.ratio < worst.ratio) worst = { ...f, at: t };
        }
      }
      report.checked += texts.size;
      if (worst) {
        const [tone, color] = worst.light ? ['dark', '0,0,0'] : ['light', '255,255,255'];
        report.failures.push({
          scene: scene.id,
          at: Math.round(worst.at * 100) / 100,
          ratio: Math.floor(worst.ratio * 100) / 100,
          text: worst.text,
          count: failing,
          fix: `add a ${tone} scrim to the background (css ":root::after{content:'';position:absolute;inset:0;background:rgba(${color},0.8)}"), or make the background ${tone === 'dark' ? 'darker' : 'lighter'} or the text color ${tone === 'dark' ? 'lighter' : 'darker'}`,
        });
      }
    }
    return report;
  } catch (err) {
    return { skipped: `could not check the composition in Chromium: ${err.message.split('\n')[0]}` };
  } finally {
    await browser?.close();
  }
}

/** Runs inside the page: inline and important, so the background's own CSS cannot keep itself visible. */
function showBackground(shown) {
  for (const layer of document.querySelectorAll('.aav-scene > .aav-agent-bg, .aav-bg-tr > .aav-agent-bg')) {
    // a transition of the background would hold the old opacity in the picture
    layer.style.setProperty('transition', 'none', 'important');
    if (shown) layer.style.removeProperty('opacity');
    else layer.style.setProperty('opacity', '0', 'important');
  }
}

/** Runs inside the page: only this scene and its captions. */
function showScene({ el, start, duration }) {
  for (const s of document.querySelectorAll('.aav-scene')) s.style.display = s.id === el ? '' : 'none';
  for (const c of document.querySelectorAll('.aav-cap')) {
    const at = Number(c.dataset.start);
    c.toggleAttribute('data-aav-cue', at >= start - 1e-3 && at < start + duration - 1e-3);
  }
}

/** Runs inside the page: fixed fractions of the scene, plus where the background's keyframes fall. */
function instantsOf({ el, duration, fractions, last, max }) {
  const fixed = [...fractions.map((f) => f * duration), last];
  const keys = [];
  for (const a of document.getAnimations()) {
    const target = a.effect?.target;
    if (!target?.closest('.aav-agent-bg') || !document.getElementById(el).contains(target)) continue;
    const { delay, duration: ms } = a.effect.getTiming();
    const { iterations } = a.effect.getComputedTiming();
    if (!Number(ms)) continue;
    for (let i = 0; i < Math.min(2, Math.ceil(iterations)); i++) {
      for (const k of a.effect.getKeyframes()) {
        const t = (delay + (i + k.computedOffset) * ms - (k.computedOffset === 1 ? 1 : 0)) / 1000;
        if (t >= 0 && t <= last) keys.push(t);
      }
    }
  }
  const distinct = (list, have) => list.sort((a, b) => a - b).filter((t, i, all) => (!i || t - all[i - 1] > 0.04) && !have.some((h) => Math.abs(h - t) <= 0.04));
  const extra = distinct(keys, fixed);
  const room = max - fixed.length;
  const some = extra.length <= room ? extra : Array.from({ length: room }, (_, i) => extra[Math.floor((i * extra.length) / room)]);
  return [...fixed, ...some].sort((a, b) => a - b);
}

/** Runs inside the page: the background at `t`, and the texts of the frame with their colors and line boxes. */
function seek({ el, start, t }) {
  const root = document.getElementById('root');
  const cues = [...document.querySelectorAll('.aav-cap[data-aav-cue]')];
  const active = cues.find((c) => Number(c.dataset.start) <= start + t && start + t < Number(c.dataset.start) + Number(c.dataset.duration));
  const shown = active ?? cues.sort((a, b) => b.textContent.length - a.textContent.length)[0];
  for (const c of document.querySelectorAll('.aav-cap')) c.style.display = c === shown ? '' : 'none';
  for (const a of document.getAnimations()) {
    if (!a.effect?.target?.closest('.aav-agent-bg')) continue;
    a.pause();
    a.currentTime = t * 1000;
  }
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const g = canvas.getContext('2d', { willReadFrequently: true });
  const rgba = (color) => {
    g.clearRect(0, 0, 1, 1);
    g.fillStyle = color;
    g.fillRect(0, 0, 1, 1);
    return [...g.getImageData(0, 0, 1, 1).data];
  };
  const opacity = (e) => {
    let o = 1;
    for (; e && e !== root; e = e.parentElement) {
      const cs = getComputedStyle(e);
      if (cs.display === 'none' || cs.visibility === 'hidden') return 0;
      o *= Number(cs.opacity);
    }
    return o;
  };
  const items = [];
  for (const node of [document.getElementById(el), ...(shown ? [shown] : [])]) {
    for (const e of node.querySelectorAll('*')) {
      const texts = [...e.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE && /[\p{L}\p{N}]/u.test(n.textContent));
      // a whiteboard's texts sit on its own opaque paper, which the background never shows through (and at rest the
      // camera is nowhere it would be in the video, so what is under them here means nothing)
      if (!texts.length || e.closest('.aav-agent-bg, .sk-board, style') || opacity(e) < 0.05) continue;
      const rects = [];
      for (const n of texts) {
        const range = document.createRange();
        range.selectNodeContents(n);
        for (const r of range.getClientRects()) {
          let box = { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
          for (let p = e; p && p !== root; p = p.parentElement) {
            const cs = getComputedStyle(p);
            if (cs.overflowX === 'visible' && cs.overflowY === 'visible') continue;
            const b = p.getBoundingClientRect();
            box = { left: Math.max(box.left, b.left), top: Math.max(box.top, b.top), right: Math.min(box.right, b.right), bottom: Math.min(box.bottom, b.bottom) };
          }
          if (box.right - box.left > 1 && box.bottom - box.top > 1) rects.push(box);
        }
      }
      if (!rects.length) continue;
      const cs = getComputedStyle(e);
      const color = rgba(e instanceof SVGElement ? cs.fill : cs.color);
      items.push({ text: e.textContent.trim().replace(/\s+/g, ' ').slice(0, 60), color, rects });
    }
  }
  return items;
}

/** Runs inside a blank page: the worst contrast of each text the background shows through. */
async function measure({ shot, bare, items }) {
  const pixels = async (data) => {
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    const img = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const canvas = new OffscreenCanvas(img.width, img.height);
    const g = canvas.getContext('2d', { willReadFrequently: true });
    g.drawImage(img, 0, 0);
    return { w: img.width, h: img.height, g };
  };
  const a = await pixels(shot);
  const b = await pixels(bare);
  const lum = (r, g, bl) => {
    const ch = (v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
    return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(bl);
  };
  const out = [];
  for (const item of items) {
    let ratio = Infinity;
    let through = false;
    const [r, g, bl, alpha] = item.color;
    const k = alpha / 255;
    for (const box of item.rects) {
      const x = Math.max(0, Math.floor(box.left));
      const y = Math.max(0, Math.floor(box.top));
      const w = Math.min(a.w, Math.ceil(box.right)) - x;
      const h = Math.min(a.h, Math.ceil(box.bottom)) - y;
      if (w <= 0 || h <= 0) continue;
      const p = a.g.getImageData(x, y, w, h).data;
      const q = b.g.getImageData(x, y, w, h).data;
      for (let i = 0; i < p.length; i += 4) {
        if (Math.abs(p[i] - q[i]) + Math.abs(p[i + 1] - q[i + 1]) + Math.abs(p[i + 2] - q[i + 2]) > 3) through = true;
        const l1 = lum(r * k + p[i] * (1 - k), g * k + p[i + 1] * (1 - k), bl * k + p[i + 2] * (1 - k));
        const l2 = lum(p[i], p[i + 1], p[i + 2]);
        const c = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
        if (c < ratio) ratio = c;
      }
    }
    if (through && ratio !== Infinity) out.push({ text: item.text, ratio, light: lum(r, g, bl) > 0.18 });
  }
  return out;
}

/** Text for the QA report. */
export function describeContrast(r, min = MIN_CONTRAST) {
  if (r.skipped) return `not checked: ${r.skipped}`;
  if (!r.failures.length) return `${r.checked} texts over the background of ${r.scenes} scene(s) keep ${min}:1 at ${r.instants} instants`;
  return r.failures.map((f) => `scene ${f.scene} at ${f.at}s: contrast ${f.ratio}:1 (needs ${min}:1) under "${f.text}"; ${f.fix}`).join(' | ');
}
