import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { exists } from './util.mjs';
import { browserExecutable, loadPlaywright } from './engine.mjs';

/**
 * Text-fit check: opens composition/index.html in the engine's Chromium, with animations
 * switched off (every element at rest, where the video shows it), and checks that each
 * piece of text stays inside the box that holds it (a node, a card, a caption, a badge)
 * with a small gap to the border, and inside the frame.
 *
 * The "box" of a text is the nearest ancestor with a visible border, a background or
 * overflow other than visible. A text inside an absolutely positioned element with no box
 * of its own (a chart label, an arrow label) is only checked against the frame.
 * A layer that moves along a timeline (a camera that pans and zooms) has no single resting
 * place, so its texts are checked only against a box on that same layer.
 *
 * Returns { checked, issues: [{ scene, text, level, over, box }] } or { skipped }.
 */
export async function textFit({ runDir, engine, minGap = 6 }) {
  const index = path.join(runDir, 'composition', 'index.html');
  if (!exists(index)) return { skipped: 'no composition/index.html in the run' };
  if (!engine) return { skipped: 'render engine not found (run "eav setup")' };
  const exe = browserExecutable(engine);
  if (!exe) return { skipped: 'Chromium not found (run "eav setup")' };
  let pw;
  try {
    pw = await loadPlaywright(engine);
  } catch (err) {
    return { skipped: err.message };
  }
  let browser;
  try {
    browser = await pw.chromium.launch({ executablePath: exe, args: ['--no-sandbox', '--disable-gpu'] });
    const page = await browser.newPage();
    // The composition is self-contained: anything outside the run folder is a mistake, so block it.
    await page.route('**/*', (route) => (route.request().url().startsWith('file:') ? route.continue() : route.abort()));
    const root = await page.goto(pathToFileURL(index).href).then(() => page.evaluate(() => {
      const r = document.getElementById('root');
      return r ? { w: Number(r.dataset.width), h: Number(r.dataset.height) } : null;
    }));
    if (root?.w && root?.h) await page.setViewportSize({ width: root.w, height: root.h });
    // A layer that moves along a timeline (a camera that pans and zooms, a slow zoom) has no single
    // resting place: its texts are checked against their own boxes only, not against the frame.
    await page.evaluate(() => {
      for (const a of document.getAnimations()) {
        const frames = a.effect?.getKeyframes?.() ?? [];
        if (frames.length > 2 && frames.some((f) => f.transform && f.transform !== 'none')) a.effect.target?.setAttribute('data-eav-moving', '');
      }
    });
    await page.addStyleTag({ content: '*,*::before,*::after{animation:none!important;transition:none!important}' });
    await page.evaluate(() => document.fonts.ready);
    return await page.evaluate(measure, { minGap });
  } catch (err) {
    return { skipped: `could not open the composition in Chromium: ${err.message.split('\n')[0]}` };
  } finally {
    await browser?.close();
  }
}

/** Runs inside the page. */
function measure({ minGap }) {
  const root = document.getElementById('root');
  const W = Number(root.dataset.width);
  const H = Number(root.dataset.height);
  const unit = Math.min(W, H) / 1080;
  const gap = minGap * unit;
  const px = (v) => parseFloat(v) || 0;
  const visibleColor = (c) => c && c !== 'transparent' && !/rgba\([^)]*,\s*0\)$/.test(c);
  const isBox = (el) => {
    const cs = getComputedStyle(el);
    const border = ['Top', 'Right', 'Bottom', 'Left'].some((s) => px(cs[`border${s}Width`]) > 0 && cs[`border${s}Style`] !== 'none' && visibleColor(cs[`border${s}Color`]));
    const bg = visibleColor(cs.backgroundColor) || cs.backgroundImage !== 'none';
    const clip = cs.overflowX !== 'visible' || cs.overflowY !== 'visible';
    return border || bg || clip;
  };
  const hidden = (el) => {
    for (let e = el; e && e !== root; e = e.parentElement) {
      const cs = getComputedStyle(e);
      if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return true;
    }
    return false;
  };
  const issues = [];
  let checked = 0;
  let skippedMoving = 0;
  for (const el of root.querySelectorAll('*')) {
    const texts = [...el.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE && n.textContent.trim());
    if (!texts.length || hidden(el)) continue;
    const rects = [];
    for (const n of texts) {
      const range = document.createRange();
      range.selectNodeContents(n);
      for (const r of range.getClientRects()) if (r.width > 0.5 && r.height > 0.5) rects.push(r);
    }
    if (!rects.length) continue;
    const t = {
      left: Math.min(...rects.map((r) => r.left)),
      top: Math.min(...rects.map((r) => r.top)),
      right: Math.max(...rects.map((r) => r.right)),
      bottom: Math.max(...rects.map((r) => r.bottom)),
    };
    const scene = el.closest('.eav-scene')?.id?.replace(/^scene-/, '') ?? (el.closest('.eav-cap') ? 'captions' : null);
    // A text on a moving layer is checked against a box on the same layer only (not the frame).
    const moving = Boolean(el.closest('[data-eav-moving]'));
    let box = null;
    let detached = false;
    for (let e = el; e && e !== root; e = e.parentElement) {
      if (e.classList.contains('eav-scene') || e.classList.contains('eav-in')) break;
      if (isBox(e) && e.tagName !== 'svg') {
        box = e;
        break;
      }
      if (e.hasAttribute('data-eav-moving')) break;
      const pos = getComputedStyle(e).position;
      if (pos === 'absolute' || pos === 'fixed') {
        detached = true;
        break;
      }
    }
    if (moving && (!box || detached)) {
      skippedMoving++;
      continue;
    }
    const label = el.textContent.trim().replace(/\s+/g, ' ').slice(0, 60);
    const ellipsis = (e) => e && getComputedStyle(e).textOverflow === 'ellipsis';
    const report = (limits, where) => {
      const over = {
        left: limits.left - t.left,
        right: t.right - limits.right,
        top: limits.top - t.top,
        bottom: t.bottom - limits.bottom,
      };
      const out = Object.fromEntries(Object.entries(over).filter(([, v]) => v > 0.5).map(([k, v]) => [k, Math.round(v)]));
      if (!Object.keys(out).length) return false;
      issues.push({ scene, text: label, where, over: out, level: ellipsis(el) || ellipsis(box) ? 'warning' : 'error' });
      return true;
    };
    checked++;
    // Chromium lays out a text cut with an ellipsis only up to the ellipsis, so ask the element itself.
    const cut = [el, box].find((e) => e && ellipsis(e) && e.scrollWidth > e.clientWidth + 1);
    if (cut) {
      issues.push({ scene, text: label, where: 'ellipsis', over: { right: cut.scrollWidth - cut.clientWidth }, level: 'warning' });
      continue;
    }
    if (!moving && report({ left: 0, top: 0, right: W, bottom: H }, 'frame')) continue;
    if (!box || detached) continue;
    const cs = getComputedStyle(box);
    const b = box.getBoundingClientRect();
    const side = (s) => px(cs[`border${s}Width`]) + Math.min(px(cs[`padding${s}`]), gap);
    // Horizontal: keep the gap to the border. Vertical: the line box of a font can reach a little past
    // a tight line-height, so the top and bottom only need to stay inside the border.
    report({
      left: b.left + side('Left'),
      right: b.right - side('Right'),
      top: b.top + px(cs.borderTopWidth) - 1,
      bottom: b.bottom - px(cs.borderBottomWidth) + 1,
    }, box.className && typeof box.className === 'string' ? `.${box.className.trim().split(/\s+/)[0]}` : box.tagName.toLowerCase());
  }
  return { checked, moving: skippedMoving, issues };
}

/** Text for the QA report. */
export function describeTextFit(r) {
  if (r.skipped) return `not checked: ${r.skipped}`;
  const errors = r.issues.filter((i) => i.level === 'error');
  const warnings = r.issues.filter((i) => i.level === 'warning');
  const moving = r.moving ? `; ${r.moving} text(s) on a moving camera layer not checked against the frame` : '';
  if (!r.issues.length) return `${r.checked} texts fit their boxes and the frame${moving}`;
  const fmt = (i) => `scene ${i.scene ?? '?'}: "${i.text}" past ${i.where} (${Object.entries(i.over).map(([k, v]) => `${k} ${v}px`).join(', ')})`;
  return [
    errors.length ? `${errors.length} text(s) overflow their box: ${errors.slice(0, 8).map(fmt).join('; ')}${errors.length > 8 ? '; ...' : ''}` : '',
    warnings.length ? `${warnings.length} text(s) cut with an ellipsis: ${warnings.slice(0, 5).map(fmt).join('; ')}` : '',
  ].filter(Boolean).join(' | ');
}
