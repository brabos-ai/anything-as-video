import fs from 'node:fs';
import path from 'node:path';
import { exists, readJson, run } from './util.mjs';
import { stepTimes } from './sketch.mjs';
import { highlightWindow, zoomWindows } from '../scenes/ui-demo.mjs';
import { keywords } from './review-words.mjs';

/**
 * Where each pointing effect lands, against what it should point at.
 *
 * Effects with a box in pixels of the media: UIDemoScene highlights (click and box; the cursor
 * moves to each click highlight) and zooms, MediaScene and MediaClipScene steps. When the media
 * came from aav capture, the capture recorded the box of every element the script touched
 * (capture/<name>/capture.json): each effect is compared with those boxes. Either way, a target
 * map is drawn: the source media with every effect box (orange, numbered) and every captured
 * element (green, with its label), so the agent sees at a glance whether a box sits on its target.
 */

const r2 = (x) => Math.round(x * 100) / 100;

function iou(a, b) {
  const x0 = Math.max(a.x, b.x);
  const y0 = Math.max(a.y, b.y);
  const x1 = Math.min(a.x + a.w, b.x + b.w);
  const y1 = Math.min(a.y + a.h, b.y + b.h);
  const inter = Math.max(0, x1 - x0) * Math.max(0, y1 - y0);
  const union = a.w * a.h + b.w * b.h - inter;
  return { iou: union > 0 ? inter / union : 0, inA: a.w * a.h ? inter / (a.w * a.h) : 0, inB: b.w * b.h ? inter / (b.w * b.h) : 0 };
}

/** The capture that produced a media asset, if any: { kind: 'shot'|'recording', t, elements }. */
export function capturedMedia(spec, runDir, mediaId) {
  const asset = (spec.assets ?? []).find((a) => a.id === mediaId);
  const capDir = path.join(runDir, 'capture');
  if (!asset || !exists(capDir)) return null;
  for (const name of fs.readdirSync(capDir)) {
    const cap = readJson(path.join(capDir, name, 'capture.json'));
    if (!cap) continue;
    const elements = [];
    for (const st of cap.steps ?? []) if (st.box) elements.push({ label: st.label ?? st.selector ?? st.action, box: st.box, t: st.t, waited: st.action === 'waitFor' });
    const shot = (cap.screenshots ?? []).find((s) => s.path === asset.path || s.asset === asset.id);
    if (shot) {
      for (const h of shot.highlights ?? []) elements.push({ label: h.selector, box: h.box, t: shot.t });
      // on a screenshot, an element the script waited for only after the shot was not there yet
      return { kind: 'shot', t: shot.t, elements: elements.filter((x) => !(x.waited && x.t > shot.t + 0.1)) };
    }
    if (cap.recording && (cap.recording.path === asset.path || cap.recording.asset === asset.id)) return { kind: 'recording', t: 0, elements };
  }
  return null;
}

/** For each label, the element recorded closest in time to t (a layout can shift between steps). */
function elementsAt(elements, t) {
  const best = new Map();
  for (const e of elements) {
    const cur = best.get(e.label);
    if (!cur || Math.abs(e.t - t) < Math.abs(cur.t - t)) best.set(e.label, e);
  }
  return [...best.values()];
}

/** The captured element whose label shares the most words with `label` (exact words count more than shared stems). */
function bestByLabel(label, elements) {
  const want = keywords(label);
  if (!want.length) return null;
  let best = null;
  let bestScore = 0;
  for (const x of elements) {
    const have = keywords(x.label);
    let score = 0;
    for (const k of want) {
      if (have.includes(k)) score += 1;
      else if (k.length > 4 && have.some((j) => j.length > 4 && j.slice(0, 5) === k.slice(0, 5))) score += 0.5;
    }
    score /= Math.max(want.length, have.length);
    if (score > bestScore) {
      best = x;
      bestScore = score;
    }
  }
  return bestScore >= 0.5 ? best : null;
}

/** The pointing effects of a scene, each with its box in media pixels and its time in the scene. */
export function pointingEffects(scene) {
  const p = scene.props ?? {};
  const D = scene.duration;
  const out = [];
  if (scene.type === 'UIDemoScene') {
    (p.highlights ?? []).forEach((h, i) => {
      const w = highlightWindow(h, D);
      out.push({ kind: (h.kind ?? 'click') === 'click' ? 'click highlight (cursor)' : 'highlight', ref: `highlights[${i}]`, box: h.box, label: h.label ?? null, at: w.at, until: w.until, points: true });
    });
    zoomWindows(p.zoom, D).forEach(({ z, at, until }) => out.push({ kind: 'zoom', ref: `zoom[${(p.zoom ?? []).indexOf(z)}]`, box: z.box, label: null, at, until, points: true }));
  }
  if ((scene.type === 'MediaScene' || scene.type === 'MediaClipScene') && p.steps?.length) {
    const times = stepTimes(scene);
    p.steps.forEach((st, k) => {
      if (!st.box) return;
      out.push({ kind: 'media step', ref: `steps[${k}]`, box: st.box, label: st.label ?? null, at: times[k], until: Math.min(D, times[k + 1] ?? D), points: true });
    });
  }
  return out;
}

/**
 * Compares each effect with the captured elements. Returns the effects with `match` and `issue`.
 */
export function checkTargets(scene, spec, runDir) {
  const effects = pointingEffects(scene);
  if (!effects.length) return { effects, captured: null };
  const cap = capturedMedia(spec, runDir, scene.props.media);
  if (!cap) return { effects: effects.map((e) => ({ ...e, match: null, issue: null })), captured: null };
  const mediaStart = scene.props.mediaStart ?? 0;
  const t0 = cap.kind === 'shot' ? cap.t : mediaStart + effects[0].at;
  const mapElements = elementsAt(cap.elements, t0).filter((x) => cap.kind === 'shot' || Math.abs(x.t - t0) < 6);
  const checked = effects.map((e) => {
    const t = cap.kind === 'shot' ? cap.t : mediaStart + e.at;
    const els = elementsAt(cap.elements, t).filter((x) => cap.kind === 'shot' || Math.abs(x.t - t) < 6);
    const scored = els.map((x) => ({ ...x, ...iou(e.box, x.box) })).sort((a, b) => b.iou - a.iou);
    const best = scored[0] ?? null;
    const named = e.label ? bestByLabel(e.label, scored) : null;
    let issue = null;
    const where = (b) => `${b.x},${b.y} ${b.w}x${b.h}`;
    if (named && named.iou < 0.5) {
      issue = `${e.kind} "${e.label}" (${e.ref}) is at ${where(e.box)}, but the captured element "${named.label}" is at ${where(named.box)} (${Math.round(named.iou * 100)}% overlap)`;
    } else if (!named && e.kind !== 'zoom' && best && best.iou < 0.3 && best.inA < 0.6) {
      issue = `${e.kind}${e.label ? ` "${e.label}"` : ''} (${e.ref}) at ${where(e.box)} sits on no captured element; the closest is "${best.label}" at ${where(best.box)} (${Math.round(best.iou * 100)}% overlap)`;
    } else if (e.kind === 'zoom' && best && best.inB < 0.5 && best.inA < 0.5) {
      issue = `zoom (${e.ref}) frames ${where(e.box)}, where no captured element is; the closest is "${best.label}" at ${where(best.box)}`;
    }
    const m = named ?? best;
    return { ...e, match: m ? { label: m.label, box: m.box, overlap: r2(m.iou) } : null, issue };
  });
  return { effects: checked, captured: { kind: cap.kind, elements: cap.elements.length }, mapElements };
}

const safe = (s) => String(s ?? '').replace(/[^\p{L}\p{N} .,#()+/-]/gu, ' ').slice(0, 48);

/**
 * Draws the target map of a scene: the media (or the recording's frame at the first effect) with the
 * effect boxes in orange, numbered "#n +time", and the captured elements in green with their labels.
 */
export function drawTargetMap({ file, isVideo, at, effects, elements, out, width = 960 }) {
  const parts = [];
  // one green box per place, with every label found there
  const byBox = new Map();
  for (const e of elements) {
    const k = `${e.box.x},${e.box.y},${e.box.w},${e.box.h}`;
    if (byBox.has(k)) byBox.get(k).label += ` / ${e.label}`;
    else byBox.set(k, { ...e });
  }
  for (const e of byBox.values()) {
    const b = e.box;
    parts.push(`drawbox=x=${b.x}:y=${b.y}:w=${b.w}:h=${b.h}:color=0x22c55e@0.9:t=4`);
    parts.push(`drawtext=text='${safe(e.label)}':x=${b.x + 4}:y=${Math.max(0, b.y - 34)}:fontsize=30:fontcolor=0x22c55e:box=1:boxcolor=black@0.6`);
  }
  effects.forEach((e, i) => {
    const b = e.box;
    parts.push(`drawbox=x=${b.x}:y=${b.y}:w=${b.w}:h=${b.h}:color=0xf97316@0.95:t=6`);
    parts.push(`drawtext=text='#${i + 1} +${e.at.toFixed(1)}s ${safe(e.kind.split(' ')[0])}':x=${b.x + 4}:y=${b.y + b.h + 4}:fontsize=30:fontcolor=0xf97316:box=1:boxcolor=black@0.6`);
  });
  const withText = [...parts, `scale=${width}:-2`].join(',');
  const noText = [...parts.filter((x) => x.startsWith('drawbox')), `scale=${width}:-2`].join(',');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  for (const vf of [withText, noText]) {
    const args = ['-v', 'error', '-nostdin', '-y', ...(isVideo ? ['-ss', Math.max(0, at).toFixed(2)] : []), '-i', file, '-vf', vf, '-frames:v', '1', '-q:v', '4', out];
    const r = run('ffmpeg', args);
    if (r.status === 0 && exists(out)) return out;
  }
  return null;
}

