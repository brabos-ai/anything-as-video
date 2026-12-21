import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { exists } from './util.mjs';
import { browserExecutable, loadPlaywright } from './engine.mjs';

/**
 * When each element of the video comes in, moves and goes away, read from the composition itself:
 * opens composition/index.html in the engine's Chromium and reads every animation (Web Animations
 * API) with its clip's start, delay, duration and keyframes. Each stretch where an element's opacity
 * rises is an entrance, where it falls an exit, and where its transform or size changes a move.
 * Captions are left out (the review follows the speech separately) and so are slow drifts (a
 * progress bar, a Ken Burns pan over a whole scene).
 *
 * Returns { segments: [{ scene, name, kind: 'enter'|'exit'|'move', from, to }] } (video seconds) or { skipped }.
 */
export async function elementMilestones({ compDir, engine, maxSegment = 4 }) {
  const index = path.join(compDir, 'index.html');
  if (!exists(index)) return { skipped: `no composition at ${index}` };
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
    await page.route('**/*', (route) => (route.request().url().startsWith('file:') ? route.continue() : route.abort()));
    await page.goto(pathToFileURL(index).href);
    const segments = await page.evaluate(readAnimations, { maxSegment });
    return { segments };
  } catch (err) {
    return { skipped: `could not read the composition: ${err.message.split('\n')[0]}` };
  } finally {
    await browser?.close().catch(() => {});
  }
}

/* Runs in the page. */
function readAnimations({ maxSegment }) {
  const r3 = (x) => Math.round(x * 1000) / 1000;
  const name = (el) => {
    const text = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
    if (text) return text.length > 48 ? `${text.slice(0, 45)}...` : text;
    const all = [...el.classList].join(' ');
    if (/(^|-)(zoom|cam)\b/.test(all)) return 'camera';
    if (/(^|-)(hl|mark)\b/.test(all)) return 'highlight box';
    if (/cursor/.test(all)) return 'cursor';
    if (el.tagName === 'IMG' || el.querySelector?.('img,video')) return 'picture';
    const cls = [...el.classList].filter((c) => !/^s\d+-|^aav-scene$|^clip$/.test(c)).map((c) => c.replace(/^aav-/, ''));
    return cls.length ? cls.join(' ') : el.tagName.toLowerCase();
  };
  const num = (v, fallback) => {
    const n = parseFloat(v);
    return Number.isFinite(n) ? n : fallback;
  };
  const out = [];
  for (const a of document.getAnimations()) {
    const el = a.effect?.target;
    const clip = el?.closest?.('.clip');
    if (!el || !clip || clip.classList.contains('aav-cap') || el.closest('.aav-cap')) continue;
    const sceneClass = [...(clip.closest('.aav-scene') ?? clip).classList].find((c) => /^s\d+$/.test(c));
    const scene = sceneClass ? Number(sceneClass.slice(1)) : null;
    const base = num(clip.dataset.start, 0);
    const timing = a.effect.getComputedTiming();
    const delay = (timing.delay ?? 0) / 1000;
    const dur = num(timing.duration, 0) / 1000;
    if (!dur) continue;
    const frames = a.effect.getKeyframes();
    if (frames.length < 2) continue;
    // carry each property forward so a keyframe that omits it keeps the previous value
    const keys = ['transform', 'clipPath', 'width', 'height', 'left', 'top', 'filter', 'strokeDashoffset'];
    let opacity = 1;
    const last = {};
    const states = frames.map((f, i) => {
      if (f.opacity !== undefined) opacity = num(f.opacity, opacity);
      else if (i === 0) opacity = num(getComputedStyle(el).opacity, 1);
      for (const k of keys) if (f[k] !== undefined) last[k] = String(f[k]);
      return { at: base + delay + (f.computedOffset ?? f.offset ?? i / (frames.length - 1)) * dur, opacity, look: keys.map((k) => last[k] ?? '').join('|') };
    });
    const label = name(el);
    for (let i = 0; i + 1 < states.length; i++) {
      const p = states[i];
      const q = states[i + 1];
      const span = q.at - p.at;
      if (span <= 0 || span > maxSegment) continue;
      let kind = null;
      if (q.opacity - p.opacity > 0.25) kind = 'enter';
      else if (p.opacity - q.opacity > 0.25) kind = 'exit';
      else if (p.look !== q.look && Math.max(p.opacity, q.opacity) > 0.05) kind = 'move';
      if (kind) out.push({ scene, name: label, kind, from: r3(p.at), to: r3(q.at) });
    }
  }
  // the same element can carry two animations on the same stretch (a pop that also fades): keep one
  const seen = new Set();
  return out
    .sort((x, y) => x.from - y.from)
    .filter((s) => {
      const k = `${s.scene}|${s.name}|${s.kind}|${Math.round(s.from * 10)}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
}
