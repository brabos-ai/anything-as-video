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
 * With a placement (Reels, Shorts, TikTok...), `zones` are the bands the app's own interface covers
 * (profile, caption, buttons): a text inside one of them fails ("safe area"). `warnZones` are bands
 * that only some views crop (the 3:4 profile grid on a 4:5 post): a text there is a warning.
 *
 * Returns { checked, issues: [{ scene, text, level, over, box }] } or { skipped }.
 */
export async function textFit({ runDir, engine, compDir = null, zones = [], warnZones = [], minGap = 6 }) {
  const index = path.join(compDir ?? path.join(runDir, 'composition'), 'index.html');
  if (!exists(index)) return { skipped: `no ${path.relative(runDir, index)} in the run` };
  if (!engine) return { skipped: 'render engine not found (run "aav setup")' };
  const exe = browserExecutable(engine);
  if (!exe) return { skipped: 'Chromium not found (run "aav setup")' };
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
        if (frames.length > 2 && frames.some((f) => f.transform && f.transform !== 'none')) a.effect.target?.setAttribute('data-aav-moving', '');
      }
    });
    await page.addStyleTag({ content: '*,*::before,*::after{animation:none!important;transition:none!important}' });
    await page.evaluate(() => document.fonts.ready);
    await page.addScriptTag({ content: measureSketch.toString() });
    return await page.evaluate(measure, { minGap, zones, warnZones });
  } catch (err) {
    return { skipped: `could not open the composition in Chromium: ${err.message.split('\n')[0]}` };
  } finally {
    await browser?.close();
  }
}

/** Runs inside the page. */
function measure({ minGap, zones = [], warnZones = [] }) {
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
  // Bands the platform's interface covers: a text that reaches into one is hidden under the app.
  const inZones = (scene, text, t) => {
    for (const [list, level] of [[zones, 'error'], [warnZones, 'warning']]) {
      for (const z of list) {
        const w = Math.min(t.right, z.x + z.w) - Math.max(t.left, z.x);
        const h = Math.min(t.bottom, z.y + z.h) - Math.max(t.top, z.y);
        if (w <= 0.5 || h <= 0.5) continue;
        issues.push({ scene, text, where: `safe area (${z.why ?? z.id})`, safe: true, over: { [z.id]: Math.round(Math.min(w, h)) }, level });
        return true;
      }
    }
    return false;
  };
  window.__aavInZones = inZones;
  // Texts at rest, to check that a chip (source, badge) does not sit on top of another text.
  const placed = [];
  for (const el of root.querySelectorAll('*')) {
    const texts = [...el.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE && n.textContent.trim());
    // the agent's background is decoration behind the scene: its own text is not checked
    if (!texts.length || el.closest('.sk-board, .aav-agent-bg') || hidden(el)) continue;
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
    const scene = el.closest('.aav-scene')?.id?.replace(/^scene-/, '') ?? (el.closest('.aav-cap') ? 'captions' : null);
    // A text on a moving layer is checked against a box on the same layer only (not the frame).
    const moving = Boolean(el.closest('[data-aav-moving]'));
    let box = null;
    let detached = false;
    for (let e = el; e && e !== root; e = e.parentElement) {
      if (e.classList.contains('aav-scene') || e.classList.contains('aav-in')) break;
      if (isBox(e) && e.tagName !== 'svg') {
        box = e;
        break;
      }
      if (e.hasAttribute('data-aav-moving')) break;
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
    if (!moving) placed.push({ scene, t, label, chip: Boolean(el.closest('.aav-ev, .aav-badge')) });
    // Chromium lays out a text cut with an ellipsis only up to the ellipsis, so ask the element itself.
    const cut = [el, box].find((e) => e && ellipsis(e) && e.scrollWidth > e.clientWidth + 1);
    if (cut) {
      issues.push({ scene, text: label, where: 'ellipsis', over: { right: cut.scrollWidth - cut.clientWidth }, level: 'warning' });
      continue;
    }
    if (!moving && report({ left: 0, top: 0, right: W, bottom: H }, 'frame')) continue;
    if (!moving && inZones(scene, label, t)) continue;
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
  for (const c of placed.filter((p) => p.chip)) {
    for (const o of placed) {
      if (o.chip || o.scene !== c.scene || o.scene === 'captions') continue;
      const w = Math.min(c.t.right, o.t.right) - Math.max(c.t.left, o.t.left);
      const h = Math.min(c.t.bottom, o.t.bottom) - Math.max(c.t.top, o.t.top);
      if (w > 2 && h > 2) issues.push({ scene: c.scene, text: c.label, where: `"${o.label.slice(0, 30)}"`, over: { overlap: Math.round(Math.min(w, h)) }, level: 'error' });
    }
  }
  const sketch = measureSketch({ root, unit, issues });
  return { checked: checked + sketch, moving: skippedMoving, zones: zones.length + warnZones.length, issues };
}

/**
 * Runs inside the page. Whiteboard scenes (MindMapScene, GraphScene): each node's text has to stay
 * inside the node's own shape (a rectangle, an ellipse, a diamond...), each edge label inside its
 * patch, each group label inside its group. Then the camera is put at every step where it rests,
 * and every text the narration is on at that step (the nodes in focus and the labels between them,
 * or everything drawn so far when the whole board shows) has to be inside the board.
 * Returns the number of texts checked.
 */
function measureSketch({ root, unit, issues }) {
  let checked = 0;
  const gap = 6 * unit;
  for (const board of root.querySelectorAll('.sk-board')) {
    const cam = board.querySelector('.sk-cam[data-sk-states]');
    if (!cam || board.closest('.aav-agent-bg')) continue;
    const scene = board.closest('.aav-scene')?.id?.replace(/^scene-/, '') ?? null;
    const states = JSON.parse(cam.getAttribute('data-sk-states'));
    const label = (t) => t.textContent.trim().replace(/\s+/g, ' ').slice(0, 60);
    const items = [];
    for (const g of cam.querySelectorAll('[data-sk-box]')) {
      const text = g.querySelector('text');
      if (!text || !text.textContent.trim()) continue;
      const [cx, cy, w, h] = g.getAttribute('data-sk-box').split(',').map(Number);
      const shape = g.getAttribute('data-sk-shape');
      items.push({ g, text, cx, cy, w, h, shape, id: g.getAttribute('data-n'), at: Number(g.getAttribute('data-sk-at') ?? 0) });
    }
    for (const g of cam.querySelectorAll('[data-e][data-sk-from]')) {
      const text = g.querySelector('text');
      if (text?.textContent.trim()) items.push({ g, text, shape: 'edge', from: g.getAttribute('data-sk-from'), to: g.getAttribute('data-sk-to'), at: Number(g.getAttribute('data-sk-at')) });
    }
    // 1. Inside its own shape (layout coordinates: the camera does not change this).
    for (const it of items) {
      checked++;
      if (it.shape === 'edge') continue; // the patch behind an edge label is sized from the same text
      const b = it.text.getBBox();
      // The glyph box of a line is taller than the letters; use the font size for the height.
      const size = parseFloat(it.text.getAttribute('font-size')) || 20;
      const rows = it.text.querySelectorAll('tspan').length || 1;
      const inkH = Math.min(b.height, rows * size * 1.25);
      const t = { left: b.x, right: b.x + b.width, top: b.y + (b.height - inkH) / 2, bottom: b.y + (b.height + inkH) / 2 };
      const where = it.shape === 'group' ? 'group' : `${it.shape} node`;
      const a = it.w / 2;
      const c = it.h / 2;
      let over = null;
      if (['ellipse', 'circle', 'doublecircle', 'bang', 'cloud', 'diamond'].includes(it.shape)) {
        const xs = [t.left - it.cx, t.right - it.cx].map(Math.abs);
        const ys = [t.top - it.cy, t.bottom - it.cy].map(Math.abs);
        const dx = Math.max(...xs);
        const dy = Math.max(...ys);
        const v = it.shape === 'diamond' ? dx / a + dy / c : Math.hypot(dx / a, dy / c);
        if (v > 1.02) over = { outside: Math.round((v - 1) * Math.min(a, c)) };
      } else {
        const inset = it.shape === 'hexagon' ? Math.min(it.w * 0.2, c) / 2 : it.shape === 'group' ? 2 : 4;
        const lim = { left: it.cx - a + inset, right: it.cx + a - inset, top: it.cy - c - 1, bottom: it.cy + c + 1 };
        const o = { left: lim.left - t.left, right: t.right - lim.right, top: lim.top - t.top, bottom: t.bottom - lim.bottom };
        const out = Object.fromEntries(Object.entries(o).filter(([, v]) => v > 0.5).map(([k, v]) => [k, Math.round(v)]));
        if (Object.keys(out).length) over = out;
      }
      if (over) issues.push({ scene, text: label(it.text), where, over, level: 'error' });
    }
    // 2. Inside the board, with the camera at each step.
    const B = board.getBoundingClientRect();
    const lim = { left: B.left + gap, right: B.right - gap, top: B.top + gap, bottom: B.bottom - gap };
    const before = cam.style.transform;
    const seen = new Set();
    states.forEach((st, i) => {
      cam.style.transform = `translate(${st.bw / 2}px,${st.bh / 2}px) scale(${st.s}) translate(${-st.cx}px,${-st.cy}px)`;
      const until = states[i + 1]?.at ?? Infinity;
      const focus = st.focus ? new Set(st.focus) : null;
      for (const it of items) {
        if (!(it.at < until) || seen.has(it)) continue;
        if (it.shape === 'group') {
          if (focus) continue; // a group's label is only read when the whole board shows
        } else if (it.shape === 'edge') {
          if (focus && !(focus.has(it.from) && focus.has(it.to))) continue;
        } else if (focus && !focus.has(it.id)) continue;
        const r = it.text.getBoundingClientRect();
        const o = { left: lim.left - r.left, right: r.right - lim.right, top: lim.top - r.top, bottom: r.bottom - lim.bottom };
        const out = Object.fromEntries(Object.entries(o).filter(([, v]) => v > 0.5).map(([k, v]) => [k, Math.round(v)]));
        if (!Object.keys(out).length) {
          // inside the board, but maybe under the app's interface at this camera step
          if (window.__aavInZones?.(scene, label(it.text), r)) {
            seen.add(it);
            const last = issues[issues.length - 1];
            last.where += ` at step ${i + 1}`;
          }
          continue;
        }
        seen.add(it);
        issues.push({ scene, text: label(it.text), where: `board at step ${i + 1}`, over: out, level: 'error' });
      }
    });
    cam.style.transform = before;
  }
  return checked;
}

/** Text for the QA report. */
export function describeTextFit(r) {
  if (r.skipped) return `not checked: ${r.skipped}`;
  const errors = r.issues.filter((i) => i.level === 'error');
  const warnings = r.issues.filter((i) => i.level === 'warning');
  const moving = r.moving ? `; ${r.moving} text(s) on a moving camera layer not checked against the frame` : '';
  if (!r.issues.length) return `${r.checked} texts fit their boxes and the frame${r.zones ? ', clear of the app\'s interface' : ''}${moving}`;
  const fmt = (i) => `scene ${i.scene ?? '?'}: "${i.text}" ${i.safe ? 'in' : i.over.overlap ? 'on top of' : 'past'} ${i.where} (${Object.entries(i.over).map(([k, v]) => `${k} ${v}px`).join(', ')})`;
  const safeErr = errors.filter((i) => i.safe);
  const boxErr = errors.filter((i) => !i.safe);
  const safeWarn = warnings.filter((i) => i.safe);
  const cut = warnings.filter((i) => !i.safe);
  return [
    boxErr.length ? `${boxErr.length} text(s) overflow their box: ${boxErr.slice(0, 8).map(fmt).join('; ')}${boxErr.length > 8 ? '; ...' : ''}` : '',
    safeErr.length ? `${safeErr.length} text(s) under the app's interface: ${safeErr.slice(0, 8).map(fmt).join('; ')}${safeErr.length > 8 ? '; ...' : ''}` : '',
    safeWarn.length ? `${safeWarn.length} text(s) in a band some views crop: ${safeWarn.slice(0, 5).map(fmt).join('; ')}` : '',
    cut.length ? `${cut.length} text(s) cut with an ellipsis: ${cut.slice(0, 5).map(fmt).join('; ')}` : '',
  ].filter(Boolean).join(' | ');
}
