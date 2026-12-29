import fs from 'node:fs';
import path from 'node:path';
import { exists, readJson, run, writeJson, writeText } from './util.mjs';
import { resolveAnchors } from './anchors.mjs';
import { totalDuration } from './spec.mjs';
import { bulletTimes, captionCues, logEventTimes, nodeTimes, quantizeSpec, sceneWords, sourceTimes } from './timing.mjs';
import { SKETCH_SCENES, boardRect, layoutFor, planBoardScene, stepTimes } from './sketch.mjs';
import { frameLayout } from './format.mjs';
import { readSegmentIndex } from './segments.mjs';
import { cameraMoves } from '../scenes/sketch-board.mjs';
import { probeMedia } from './media.mjs';
import { highlightWindow, zoomTransform, zoomWindows } from '../scenes/ui-demo.mjs';
import { probe } from './qa.mjs';
import { scanVideo, stripAround } from './scan.mjs';
import { elementMilestones } from './milestones.mjs';
import { checkTargets, drawTargetMap } from './targets.mjs';

/**
 * Visual review: frames of the rendered video at a fixed interval and at the moments that matter
 * (scene start, middle and end, each camera move, each item that appears, each sentence), each one
 * with what the narration says at that instant. Written for the agent that made the spec, so it can
 * look at the video it delivers (sync, camera, legibility) and fix the spec before the person sees it.
 *
 * Also lists suspects that the timings alone reveal: an item shown long before or after the
 * narration names it, a camera that zooms in and out in a row, long silences.
 */

const r2 = (x) => Math.round(x * 100) / 100;
const MAX_ROUNDS = 3;

/**
 * The spec as it was rendered: with a voice, each scene was stretched to fit its speech and got the
 * real timings of its sentences and words (audio/timeline.json). Without the timeline, the spec as is.
 */
export function renderedSpec(spec, runDir) {
  const tl = readJson(path.join(runDir, 'audio', 'timeline.json'));
  if (!spec.voice || !tl?.scenes?.length) return { ...resolveAnchors(quantizeSpec(spec)), timeline: null };
  const byId = new Map(tl.scenes.map((s) => [s.id ?? s.scene, s]));
  const scenes = spec.scenes.map((s) => {
    const t = byId.get(s.id);
    if (!t) return s;
    return { ...s, duration: t.duration, voiceCues: t.cues, voiceWords: t.words, wordTiming: t.wordTiming };
  });
  return { ...resolveAnchors(quantizeSpec({ ...spec, scenes })), timeline: tl };
}

export { keywords, mentions, norm } from './review-words.mjs';
import { mentions } from './review-words.mjs';

// ---------------------------------------------------------------- what happens on screen

function mediaSize(spec, runDir, id) {
  const a = (spec.assets ?? []).find((x) => x.id === id);
  if (!a) return { w: 1920, h: 1080 };
  if (a.width && a.height) return { w: a.width, h: a.height };
  try {
    const p = probeMedia(path.join(runDir, a.path));
    if (p?.width && p?.height) return { w: p.width, h: p.height };
  } catch {
    // fall through
  }
  return { w: 1920, h: 1080 };
}

/**
 * What one scene does over time, from the spec (scene times):
 * camera: [{ at, scale, move, what }] (move = seconds the camera takes to get there)
 * shows: [{ at, text, kind, points }] (points: the item points at something the narration should be naming right then)
 */
export function sceneEvents(scene, index, spec, { kit, runDir, format } = {}) {
  const p = scene.props ?? {};
  const D = scene.duration;
  const camera = [];
  const shows = [];
  try {
    switch (scene.type) {
      case 'BulletScene':
        bulletTimes(scene).forEach((at, i) => {
          const b = p.bullets[i];
          shows.push({ at, text: typeof b === 'string' ? b : b.text, kind: 'bullet', item: i });
        });
        break;
      case 'DataFlowScene':
        nodeTimes(scene).forEach((at, i) => shows.push({ at, text: p.nodes[i].label, kind: 'node', item: i }));
        break;
      case 'LogTimelineScene':
        logEventTimes(scene).forEach((at, i) => shows.push({ at, text: p.events[i].text, kind: 'event', item: i }));
        break;
      case 'SourcesScene':
        sourceTimes(scene).forEach((at, i) => shows.push({ at, text: p.items[i].title ?? p.items[i].evidence, kind: 'source', item: i }));
        break;
      case 'UIDemoScene': {
        const m = mediaSize(spec, runDir, p.media);
        for (const [item, h] of (p.highlights ?? []).entries()) {
          const w = highlightWindow(h, D);
          shows.push({ at: w.at, until: w.until, text: h.label ?? null, kind: `highlight (${h.kind ?? 'click'})`, points: true, item });
        }
        const zooms = zoomWindows(p.zoom, D);
        if (zooms.length) camera.push({ at: 0, scale: 1, move: 0, what: 'whole screen' });
        for (const { z, until, back } of zooms) {
          camera.push({ at: z.at, scale: zoomTransform(z, m.w, m.h).s, move: 0.6, what: `zoom into box ${z.box.x},${z.box.y} ${z.box.w}x${z.box.h}` });
          if (back) camera.push({ at: until, scale: 1, move: 0.6, what: 'back to the whole screen' });
        }
        break;
      }
      case 'MediaClipScene':
      case 'MediaScene': {
        const steps = p.steps ?? [];
        if (!steps.length) break;
        const times = stepTimes(scene);
        const m = mediaSize(spec, runDir, p.media);
        const zoomed = steps.some((s) => s.box);
        if (zoomed) camera.push({ at: 0, scale: 1, move: 0, what: 'whole media' });
        steps.forEach((st, k) => {
          if (zoomed) {
            const scale = st.box ? r2(st.scale ?? Math.min(4, Math.max(1.1, 0.7 / Math.max(st.box.w / m.w, st.box.h / m.h)))) : 1;
            camera.push({ at: times[k], scale, move: 0.8, what: st.box ? `zoom into box ${st.box.x},${st.box.y} ${st.box.w}x${st.box.h}${st.label ? ` ("${st.label}")` : ''}` : 'back to the whole media' });
          }
          if (st.label) shows.push({ at: times[k] + 0.3, text: st.label, kind: 'step label', points: Boolean(st.box) });
        });
        break;
      }
      default:
        if (SKETCH_SCENES.has(scene.type)) {
          const plan = planBoardScene(spec, index, { kit, runDir, format });
          const layout = layoutFor(scene, spec, { kit, runDir });
          const label = new Map(layout.nodes.map((n) => [n.id, n.label]));
          const board = boardRect(frameLayout(format ?? spec.format, kit), Boolean(p.title));
          const tiedAll = (p.steps ?? []).length > 0 && p.steps.every((x) => x.sentence !== undefined);
          const moves = cameraMoves(plan.states, D, board.w);
          plan.states.forEach((st, k) => {
            const ids = st.focus ? [...st.focus] : [];
            const names = ids.map((id) => label.get(id) ?? id);
            const what = st.portal ? `dive into "${names[0]}"` : st.overview || !ids.length ? 'whole board' : `focus on ${names.map((n) => `"${n}"`).join(', ')}`;
            const m = moves[k];
            camera.push({ at: m ? m.start : st.at, scale: st.cam?.s ?? 1, move: m ? r2(m.end - m.start) : 0, what, overview: Boolean(st.overview) });
            // a step tied to its sentence moves with the speech by construction: the frames still show it
            if (ids.length && !st.portal && !st.overview) shows.push({ at: st.at, text: names.join(' '), kind: 'focus', points: true, tied: tiedAll });
          });
        }
    }
  } catch (err) {
    return { camera, shows, error: err.message };
  }
  // an item anchored to a word is in sync with the speech by construction, like a step tied to its sentence
  const list = { BulletScene: 'bullets', DataFlowScene: 'nodes', LogTimelineScene: 'events', SourcesScene: 'items' }[scene.type];
  const anchored = new Set((scene.anchors ?? []).map((a) => a.field));
  shows.forEach((s) => {
    if (list && anchored.has(`${list}[${s.item}].at`)) s.tied = true;
    if (s.item !== undefined && anchored.has(`highlights[${s.item}].at`)) s.tied = true;
    delete s.item;
  });
  camera.sort((a, b) => a.at - b.at);
  shows.sort((a, b) => a.at - b.at);
  return { camera, shows };
}

// ---------------------------------------------------------------- suspects

/**
 * Problems the timings reveal, per scene. Each is { scene, at (video time), kind, detail, fix }.
 * They are leads to look at in the frames, not verdicts.
 */
export function suspects(scene, start, events, words, { voiced }) {
  const out = [];
  const add = (at, kind, detail, fix) => out.push({ scene: scene.id, at: r2(start + at), kind, detail, fix });
  // 1. the camera goes back and forth: zoom in, out, in again (or out, in, out) with a short stop in the middle
  const cam = events.camera;
  const level = (x) => (x.overview || x.scale <= 1.05 ? 'out' : 'in');
  const still = (i) => cam[i].at - (cam[i - 1].at + cam[i - 1].move); // seconds still before move i
  const limit = SKETCH_SCENES.has(scene.type) ? 1 : 2;
  const spans = [];
  for (let i = 1; i + 1 < cam.length; i++) {
    if (level(cam[i - 1]) === level(cam[i + 1]) && level(cam[i]) !== level(cam[i - 1]) && still(i + 1) < limit) {
      const last = spans.at(-1);
      if (last && last.to >= i) last.to = i + 1;
      else spans.push({ from: i, to: i + 1 });
    }
  }
  const inSpan = new Set();
  for (const sp of spans) {
    const moves = [];
    let shortest = Infinity;
    for (let i = sp.from; i <= sp.to; i++) {
      inSpan.add(i);
      moves.push(level(cam[i]) === 'in' ? 'in' : 'out');
      if (i > sp.from) shortest = Math.min(shortest, still(i));
    }
    const seq = [level(cam[sp.from - 1]) === 'in' ? 'zoomed in' : 'whole view', ...moves.map((m) => (m === 'in' ? 'zoom in' : 'zoom out'))].join(' → ');
    add(cam[sp.from].at, 'camera-bounce', `the camera goes ${seq} between +${r2(cam[sp.from].at)}s and +${r2(cam[sp.to].at)}s, still for only ${r2(Math.max(0, shortest))}s in between: it reads as a jolt`, scene.type === 'UIDemoScene' ? 'drop the "until" of the first zoom (or set it to the next zoom\'s "at") so the camera goes straight from box to box, merge the boxes into one, or leave 2 s or more between them' : 'go straight from one part to the next, or hold each framing for at least 2 s');
  }
  const rush = SKETCH_SCENES.has(scene.type) ? 1.2 : 0.7;
  for (let i = 2; i < cam.length; i++) {
    if (inSpan.has(i) || still(i) >= rush) continue;
    add(cam[i].at, 'camera-rush', `the camera moves again at +${r2(cam[i].at)}s, only ${r2(Math.max(0, still(i)))}s after settling on "${cam[i - 1].what}": too fast to read`, 'tie the moves to the narration sentences or spread them out');
  }
  // 2. sync: an item that points at something shows far from the moment the narration names it
  if (words.length) {
    for (const s of events.shows) {
      if (!s.text || s.tied) continue;
      const said = mentions(s.text, words);
      if (said === null) continue;
      if (!said.length) {
        if (s.points) add(s.at, 'not-said', `${s.kind} "${s.text}" shows at +${r2(s.at)}s, but the narration never says it`, 'name it in the narration, or make the label match the words said');
        continue;
      }
      const near = said.reduce((best, w) => (Math.abs(w.start - s.at) < Math.abs(best.start - s.at) ? w : best), said[0]);
      const late = s.at - near.start;
      // an item that only lists (a bullet) may come a bit before it is read; one that points (a zoom, a highlight) may not
      if (late > 1.5 || (s.points ? late < -1.2 : late < -3.5)) {
        add(s.at, 'out-of-sync', `${s.kind} "${s.text}" shows at +${r2(s.at)}s and the narration says "${near.w}" at +${r2(near.start)}s (${late > 0 ? `${r2(late)}s late` : `${r2(-late)}s early`})`, s.points ? 'tie the step to its sentence ("sentence": N) or anchor "at" to the word ({"word": "..."}) instead of a fixed number' : 'remove the fixed "at", or anchor it to the word the narration reads ({"word": "..."})');
      }
    }
  }
  // 3. silence: nothing said at the start or at the end of a scene with narration
  if (scene.narration && words.length && voiced) {
    const first = words[0].start;
    const last = words.at(-1).end;
    if (first > 1.5) add(0, 'silence', `${r2(first)}s before the narration starts in this scene`, 'shorten the scene or start the speech earlier');
    if (scene.duration - last > 2.5) add(last, 'silence', `${r2(scene.duration - last)}s with nothing said at the end of the scene`, 'shorten "duration", or let the narration cover what is still on screen');
  }
  return out;
}

// ---------------------------------------------------------------- picking the moments

/**
 * The moments to look at, in video time: every `every` seconds plus the scene start, middle and
 * end, each sentence, each camera stop, each item that appears and the `extra` moments (each
 * element's entrance and exit, the word a pointing effect goes with). Moments closer than
 * `merge` seconds become one frame that lists everything it covers. Over `max`, plain interval
 * frames are thinned first, then sentence frames, unless the interval was asked for (`explicit`).
 * `from`/`to` keep only a stretch of the video.
 */
export function pickMoments(spec, perScene, { every = 2, max = 120, explicit = false, from = 0, to = Infinity, extra = [], merge = 0.2 } = {}) {
  const total = totalDuration(spec);
  const key = [];
  let t0 = 0;
  spec.scenes.forEach((s, i) => {
    const D = s.duration;
    const ev = perScene[i];
    const at = (x) => r2(Math.min(t0 + D - 0.08, Math.max(t0 + 0.05, t0 + x)));
    key.push({ t: at(Math.min(0.5, D * 0.2)), why: 'scene start', prio: 1 });
    key.push({ t: at(D / 2), why: 'scene middle', prio: 1 });
    key.push({ t: at(D - 0.25), why: 'scene end', prio: 1 });
    for (const c of ev.events.camera) if (c.at > 0) key.push({ t: at(c.at + c.move + 0.15), why: `camera: ${c.what}`, prio: 2 });
    for (const x of ev.events.shows) key.push({ t: at(x.at + 0.45), why: `shows ${x.kind}${x.text ? ` "${x.text}"` : ''}`, prio: 2 });
    captionCues(s).forEach((c, k) => {
      if (k === 0 || c.start > 0.3) key.push({ t: at(c.start + 0.25), why: 'sentence starts', prio: 3 });
    });
    for (const sp of ev.suspects) key.push({ t: at(sp.at - t0 + 0.2), why: `suspect: ${sp.kind}`, prio: 0 });
    t0 += D;
  });
  // `keep`: an exact frame (a splice) that is never rounded or merged with its neighbors
  for (const x of extra) key.push({ t: x.keep ? x.t : r2(Math.min(total - 0.05, Math.max(0, x.t))), why: x.why, prio: x.prio ?? 2, keep: x.keep, scene: x.scene });
  const lo = Math.max(0, from);
  const hi = Math.min(total, to);
  const step = explicit ? every : Math.max(every, (hi - lo) / max);
  const interval = [];
  for (let t = lo + step / 2; t < hi; t += step) interval.push({ t: r2(t), why: 'interval', prio: 4 });
  let all = [...key.filter((m) => m.t >= lo && m.t <= hi), ...interval].sort((a, b) => a.t - b.t);
  // merge moments closer than `merge` (keep the more important one's time, join the reasons)
  const merged = [];
  for (const m of all) {
    const last = merged.at(-1);
    // a group never spans more than `merge` from its first moment, so merging cannot chain along
    if (last && !m.keep && !last.keep && m.t - last.first < merge) {
      if (!last.why.includes(m.why)) last.why.push(m.why);
      if (m.prio < last.prio) {
        last.t = m.t;
        last.prio = m.prio;
      }
    } else merged.push({ ...m, first: m.t, why: [m.why] });
  }
  all = merged.map(({ first: _f, ...m }) => m);
  // too many: drop the plain interval frames first, then the sentence frames
  for (const drop of explicit ? [] : [4, 3]) {
    if (all.length <= max) break;
    const keep = all.filter((m) => m.prio < drop);
    const room = max - keep.length;
    const rest = all.filter((m) => m.prio >= drop);
    const pick = room > 0 ? rest.filter((_, i) => i % Math.ceil(rest.length / room) === 0) : [];
    all = [...keep, ...pick].sort((a, b) => a.t - b.t);
  }
  return all;
}

/**
 * What is being said at scene time t: the sentence, the word being spoken (or the pause it falls in)
 * and a few words around that moment, the current one in bold.
 */
export function sayingAt(t, cues, words) {
  const cue = cues.find((c) => t >= c.start - 0.05 && t <= c.end + 0.05) ?? null;
  const i = words.findIndex((x) => t >= x.start && t <= x.end + 0.04);
  const around = (from, to, mark) =>
    words
      .slice(Math.max(0, from), Math.min(words.length, to))
      .map((x, k) => (Math.max(0, from) + k === mark ? `**${x.w}**` : x.w))
      .join(' ');
  if (i >= 0) return { sentence: cue?.text ?? null, word: words[i].w, pause: null, context: around(i - 4, i + 4, i) };
  const next = words.findIndex((x) => x.start > t);
  const prev = next < 0 ? words.length - 1 : next - 1;
  if (prev < 0 && next < 0) return { sentence: null, word: null, pause: 'silence', context: null };
  const gap = (next >= 0 ? words[next].start : Infinity) - (prev >= 0 ? words[prev].end : -Infinity);
  const pause = prev < 0 ? 'before the first word' : next < 0 ? 'after the last word' : gap < 0.6 ? 'between words' : `pause of ${r2(gap)}s`;
  const ctx = [prev >= 0 ? around(prev - 3, prev + 1, -1) : '', '|', next >= 0 ? around(next, next + 3, -1) : ''].join(' ').trim();
  return { sentence: cue?.text ?? null, word: null, pause, context: ctx };
}

function cameraAt(t, camera) {
  let cur = null;
  for (const c of camera) if (c.at <= t + 1e-6) cur = c;
  if (!cur) return null;
  const moving = t < cur.at + cur.move;
  return { what: cur.what, scale: cur.scale, moving };
}

function onScreenAt(t, shows) {
  return shows.filter((s) => s.at <= t && (s.until === undefined || t <= s.until)).slice(-2).map((s) => `${s.kind}${s.text ? ` "${s.text}"` : ''}`);
}

// ---------------------------------------------------------------- frames and sheets

function grab(video, at, file, scaleFilter, label) {
  const args = ['-v', 'error', '-nostdin', '-y', '-ss', at.toFixed(3), '-i', video, '-frames:v', '1', '-vf', scaleFilter, '-q:v', '4', file];
  const r = run('ffmpeg', args);
  if (r.status !== 0 || !exists(file)) return { ok: false, tile: null };
  if (!label) return { ok: true, tile: null };
  // a tile for the contact sheet: the frame with a strip under it that names the frame and its time
  const tile = file.replace(/\.jpg$/, '.tile.jpg');
  const lt = run('ffmpeg', ['-v', 'error', '-nostdin', '-y', '-i', file, '-vf', `pad=iw:ih+30:0:0:color=0x05070f,drawtext=text='${label}':x=8:y=h-24:fontsize=18:fontcolor=white`, '-q:v', '4', tile]);
  return { ok: true, tile: lt.status === 0 && exists(tile) ? tile : null };
}

function tileSheet(files, out, cols) {
  if (!files.length) return null;
  const tmp = fs.mkdtempSync(path.join(path.dirname(out), '.sheet-'));
  try {
    files.forEach((f, i) => fs.copyFileSync(f, path.join(tmp, `t-${String(i + 1).padStart(3, '0')}.jpg`)));
    const c = Math.min(cols, files.length);
    const rows = Math.ceil(files.length / c);
    const r = run('ffmpeg', ['-v', 'error', '-nostdin', '-y', '-start_number', '1', '-i', path.join(tmp, 't-%03d.jpg'), '-vf', `tile=${c}x${rows}:padding=6:margin=6:color=0x05070f`, '-frames:v', '1', '-q:v', '4', out]);
    return r.status === 0 && exists(out) ? out : null;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------- the review

/** Scene of a video time. */
const sceneAt = (perScene, t) => perScene.find((s) => t >= s.start && t < s.end) ?? perScene.at(-1);

/** Moments of each element's life: starts coming in, fully in, starts leaving, gone; or starts and stops moving. */
function milestoneMoments(segments) {
  const out = [];
  const word = { enter: ['starts entering', 'fully in'], exit: ['starts leaving', 'gone'], move: ['starts moving', 'stops moving'] };
  for (const s of segments) {
    const [a, b] = word[s.kind];
    out.push({ t: s.from + 0.04, why: `${s.name}: ${a}`, prio: 2 });
    out.push({ t: s.kind === 'exit' ? s.to - 0.02 : s.to, why: `${s.name}: ${b}`, prio: 2 });
  }
  return out;
}

/**
 * Exports the review of one rendered size into <workDir>/review/: frames/, sheets/, targets/, scan/,
 * review.json and review.md. spec must be the rendered spec (renderedSpec), format the size of that
 * video, compDir its composition (to read when each element comes in and goes out) and engine the
 * render engine (Chromium for that reading). Without them the review still works, with fewer moments.
 */
export async function buildReview({ spec, runDir, video, workDir = runDir, kit, format, engine = null, compDir = null, every = 2, explicit = false, from = 0, to = Infinity, max = 120, size = 480, scan = true, notes: given = [], voiced = Boolean(spec.voice) }) {
  const dir = path.join(workDir, 'review');
  for (const sub of ['frames', 'sheets', 'targets', 'scan']) fs.rmSync(path.join(dir, sub), { recursive: true, force: true });
  for (const sub of ['frames', 'sheets']) fs.mkdirSync(path.join(dir, sub), { recursive: true });
  const info = probe(video);
  if (info.error) return { error: info.error };
  const videoSeconds = Number(info.format.duration);
  const total = totalDuration(spec);
  const notes = [...given];

  // per scene: start, events, words, cues, pointing effects and suspects
  let t0 = 0;
  const perScene = spec.scenes.map((s, i) => {
    const events = sceneEvents(s, i, spec, { kit, runDir, format });
    const words = s.narration ? sceneWords(s) : [];
    const cues = s.narration ? captionCues(s) : [];
    const sus = suspects(s, t0, events, words, { voiced });
    const targets = checkTargets(s, spec, runDir);
    const one = { id: s.id, type: s.type, index: i, start: r2(t0), end: r2(t0 + s.duration), duration: s.duration, narration: s.narration ?? null, anchors: s.anchors ?? [], wordTiming: s.wordTiming ?? (voiced ? 'estimated' : 'no voice'), events, words, cues, suspects: sus, targets };
    t0 += s.duration;
    return one;
  });
  const cuts = perScene.slice(1).map((s) => s.start);

  // pointing effects: when they show, when the narration names them, whether they sit on their target
  const effects = [];
  for (const sc of perScene) {
    for (const e of sc.targets.effects) {
      const n = effects.length + 1;
      const said = e.label && sc.words.length ? mentions(e.label, sc.words) : null;
      const near = said?.length ? said.reduce((best, w) => (Math.abs(w.start - e.at) < Math.abs(best.start - e.at) ? w : best), said[0]) : null;
      effects.push({ n, scene: sc.id, kind: e.kind, ref: e.ref, label: e.label, box: e.box, from: r2(sc.start + e.at), to: r2(sc.start + e.until), said: near ? { word: near.w, at: r2(sc.start + near.start) } : null, match: e.match ?? null, issue: e.issue ?? null, captured: Boolean(sc.targets.captured) });
      if (e.issue) sc.suspects.push({ scene: sc.id, at: r2(sc.start + e.at), kind: 'off-target', detail: e.issue, fix: 'move the box onto the element (the green box on the target map is where the capture found it), or fix the label' });
    }
  }
  const extra = [];
  for (const e of effects) {
    const settle = e.kind === 'zoom' ? 0.7 : 0.5;
    extra.push({ t: e.from + 0.05, why: `effect #${e.n} starts`, prio: 1 });
    extra.push({ t: Math.min(e.to - 0.05, e.from + settle), why: `effect #${e.n} at its peak`, prio: 1 });
    extra.push({ t: e.to - 0.08, why: `effect #${e.n} ends`, prio: 1 });
    if (e.said) extra.push({ t: e.said.at + 0.05, why: `effect #${e.n}: narration says "${e.said.word}"`, prio: 1 });
  }

  // each element: when it starts coming in, is fully in, starts leaving and is gone
  let milestones = [];
  if (compDir && engine) {
    const m = await elementMilestones({ compDir, engine });
    if (m.skipped) notes.push(`element entrances and exits not read: ${m.skipped}`);
    else milestones = m.segments;
  } else notes.push('element entrances and exits not read: no composition or render engine');
  extra.push(...milestoneMoments(milestones));

  // every frame of the video, scanned for blinks, flat frames and jumps
  let scanResult = null;
  if (scan) {
    scanResult = scanVideo(video, { cuts });
    if (scanResult.error) notes.push(`frame scan skipped: ${scanResult.error}`);
    const nearCut = (t, pad) => cuts.some((c) => Math.abs(t - c) <= pad);
    scanResult.findings = (scanResult.findings ?? []).filter((f) => !(f.kind === 'blank' && nearCut(f.t, 0.4)));
    scanResult.findings.forEach((f, k) => {
      const strip = stripAround(video, f, { fps: scanResult.fps, frames: scanResult.frames, out: path.join(dir, 'scan', `${String(k + 1).padStart(2, '0')}-${f.kind}-${f.t.toFixed(2)}s.jpg`), size: Math.min(size, 360) });
      f.strip = strip ? path.relative(workDir, strip) : null;
      const sc = sceneAt(perScene, f.t);
      sc.suspects.push({ scene: sc.id, at: f.t, kind: f.kind, detail: f.detail, fix: f.kind === 'jitter' ? 'open the strip: if a board camera or a moving layer shakes, render again with the current aav (the whiteboard camera moved to an HTML layer for this) and check again; if it remains, tell the person the render engine shook on this machine' : f.kind === 'flash' ? 'open the strip: find what blinks and fix the scene that draws it (an animation that ends and restarts, a step that hides an element for an instant)' : f.kind === 'blank' ? 'open the strip: an empty frame inside a scene usually means media that did not load or a scene shorter than its content' : 'open the strip: if the jump is not wanted, ease it (a transition, a camera move tied to a sentence)', strip: f.strip });
      extra.push({ t: f.t, why: `scan: ${f.kind}`, prio: 0 });
    });
  }
  // after a partial render: what was rendered again, and a frame on each side of every splice
  const incremental = incrementalInfo(readSegmentIndex(runDir, format?.name ?? ''), perScene);
  for (const s of incremental?.splices ?? []) {
    const exact = (frame) => (frame - 0.4) / incremental.fps;
    extra.push({ t: exact(s.frame - 1), why: `splice ${s.from} → ${s.to}: last frame before`, prio: 0, keep: true, scene: s.from });
    extra.push({ t: exact(s.frame), why: `splice ${s.from} → ${s.to}: first frame after`, prio: 0, keep: true, scene: s.to });
  }
  for (const sc of perScene) sc.suspects.sort((x, y) => x.at - y.at);

  const moments = pickMoments(spec, perScene, { every, max, explicit, from, to, extra });

  // frames
  const tall = format ? format.height > format.width : false;
  const scaleFilter = tall ? `scale=-2:${size}` : `scale=${size}:-2`;
  const frames = [];
  moments.forEach((m, k) => {
    const n = k + 1;
    const sc = perScene.find((s) => s.id === m.scene) ?? sceneAt(perScene, m.t);
    // a splice frame is taken just before its time, which can fall short of the scene's rounded start
    const st = Math.max(0, r2(m.t - sc.start));
    const file = path.join(dir, 'frames', `f${String(n).padStart(3, '0')}-${m.t.toFixed(2)}s.jpg`);
    const g = grab(video, Math.min(m.t, videoSeconds - 0.05), file, scaleFilter, `${n}  ${m.t.toFixed(2)}s`);
    const say = sayingAt(st, sc.cues, sc.words);
    frames.push({
      n,
      t: m.t,
      scene: sc.id,
      sceneTime: st,
      why: m.why,
      splice: Boolean(m.keep),
      saying: say.context,
      sentence: say.sentence,
      word: say.word,
      pause: say.pause,
      camera: cameraAt(st, sc.events.camera),
      onScreen: onScreenAt(st, sc.events.shows),
      file: g.ok ? path.relative(workDir, file) : null,
      tile: g.tile,
    });
  });
  for (const e of effects) e.frames = frames.filter((f) => f.why.some((w) => w.startsWith(`effect #${e.n} `) || w.startsWith(`effect #${e.n}:`))).map((f) => f.n);

  // one contact sheet per scene (long scenes split in sheets of 12 frames), frames numbered on the strip
  const cols = tall ? 6 : 4;
  const sheets = [];
  perScene.forEach((sc) => {
    const fs_ = frames.filter((f) => f.scene === sc.id && f.file);
    for (let i = 0; i < fs_.length; i += 12) {
      const part = fs_.slice(i, i + 12);
      const name = `${String(sc.index + 1).padStart(2, '0')}-${sc.id}${fs_.length > 12 ? `-${i / 12 + 1}` : ''}.jpg`;
      const tiles = part.map((f) => f.tile ?? path.join(workDir, f.file));
      const out = tileSheet(tiles, path.join(dir, 'sheets', name), cols);
      if (out) sheets.push({ scene: sc.id, file: path.relative(workDir, out), frames: part.map((f) => f.n) });
    }
  });
  for (const f of frames) {
    if (f.tile) fs.rmSync(f.tile, { force: true });
    delete f.tile;
  }

  // target maps: the source media with every effect box (orange) and every captured element (green)
  const targetMaps = [];
  for (const sc of perScene) {
    if (!sc.targets.effects.length) continue;
    const s = spec.scenes[sc.index];
    const asset = (spec.assets ?? []).find((a) => a.id === s.props.media);
    if (!asset) continue;
    const file = path.join(runDir, asset.path);
    const isVideo = /\.(mp4|webm|mov)$/i.test(asset.path);
    const ids = effects.filter((e) => e.scene === sc.id);
    const out = drawTargetMap({ file, isVideo, at: (s.props.mediaStart ?? 0) + sc.targets.effects[0].at, effects: sc.targets.effects, elements: sc.targets.mapElements ?? [], out: path.join(dir, 'targets', `${String(sc.index + 1).padStart(2, '0')}-${sc.id}.jpg`) });
    if (out) {
      targetMaps.push({ scene: sc.id, file: path.relative(workDir, out), effects: ids.map((e) => e.n), video: isVideo });
      for (const e of ids) e.map = path.relative(workDir, out);
    }
  }

  // rounds: each new video reviewed counts as one round
  const roundsFile = path.join(dir, 'rounds.json');
  const rounds = readJson(roundsFile) ?? [];
  const stamp = `${fs.statSync(video).size}:${Math.round(fs.statSync(video).mtimeMs)}`;
  if (rounds.at(-1)?.video !== stamp) rounds.push({ video: stamp, at: new Date().toISOString() });
  writeJson(roundsFile, rounds);

  const allSuspects = perScene.flatMap((s) => s.suspects);
  const review = {
    video: path.relative(workDir, video),
    videoSeconds: r2(videoSeconds),
    specSeconds: r2(total),
    timingMatches: Math.abs(videoSeconds - total) <= 0.5,
    format: format ? { name: format.name, label: format.label, width: format.width, height: format.height } : null,
    voice: voiced,
    round: rounds.length,
    maxRounds: MAX_ROUNDS,
    every,
    window: from > 0 || to < Infinity ? { from, to: Math.min(to, total) } : null,
    scan: scanResult ? { fps: scanResult.fps, frames: scanResult.frames, findings: scanResult.findings ?? [], error: scanResult.error ?? null } : null,
    notes,
    incremental: incremental && { ...incremental, splices: incremental.splices.map((s) => ({ ...s, frames: frames.filter((f) => f.why.some((w) => w.startsWith(`splice ${s.from} → ${s.to}:`))).map((f) => f.n) })) },
    scenes: perScene.map(({ words: _w, cues, events, targets: _t, ...s }) => ({ ...s, sentences: cues.map((c) => ({ start: r2(s.start + c.start), end: r2(s.start + c.end), text: c.text })), camera: events.camera.map((c) => ({ ...c, at: r2(s.start + c.at) })), shows: events.shows.map((x) => ({ ...x, at: r2(s.start + x.at) })), eventsError: events.error ?? null })),
    elements: milestones,
    effects,
    targetMaps,
    suspects: allSuspects,
    frames,
    sheets,
    at: new Date().toISOString(),
  };
  writeJson(path.join(dir, 'review.json'), review);
  writeText(path.join(dir, 'review.md'), reviewMarkdown(review));
  return { ...review, dir: path.relative(workDir, dir) || '.' };
}

/** From the last render's segment index, when it reused some scenes and rendered others. */
function incrementalInfo(index, perScene) {
  if (!index || index.scenes.length !== perScene.length || index.scenes.some((s, i) => s.id !== perScene[i].id)) return null;
  const rendered = index.scenes.filter((s) => s.rendered).map((s) => s.id);
  if (!rendered.length || rendered.length === index.scenes.length) return null;
  let frame = 0;
  const splices = [];
  index.scenes.forEach((s, i) => {
    if (i) splices.push({ from: index.scenes[i - 1].id, to: s.id, frame, at: r2(frame / index.fps) });
    frame += s.frames;
  });
  return { fps: index.fps, rendered, reused: index.scenes.filter((s) => !s.rendered).map((s) => s.id), splices };
}

export const CHECKLIST = [
  ['sync', 'Sync: in each frame, what is on screen is what the narration says at that instant (the bold word). A zoom, a highlight, a click, a focused node or an item appears when its name is said, not seconds before or after. For each pointing effect, compare its "starts" frame with its "narration says" frame.'],
  ['target', 'Target: each highlight, click (the cursor goes to it), zoom, mark or focused node sits exactly on the thing named, not next to it or on the previous one. Check every effect on its target map (orange: where the effect goes; green: where the capture found each element) and on its "at its peak" frame.'],
  ['elements', 'Elements: each element comes in, stays and goes out cleanly (its "starts entering", "fully in", "starts leaving" and "gone" frames): nothing half drawn, cut, overlapping or covering another.'],
  ['camera', 'Camera: each framing holds long enough to read (about 2 s or more). No zoom in, zoom out, zoom in in a row; no framing that cuts the thing it wants to show.'],
  ['scene', 'Right scene for each sentence: no sentence talks about something that already left the screen or has not appeared yet.'],
  ['legible', 'Legible: text big enough at the real size, not cut, not covered by captions or by another element, with contrast.'],
  ['flow', 'Flow: no blink, flat frame or jump the frame scan found that is not wanted (open each strip in scan/); no empty or frozen stretch, no silence longer than 2 s; the end does not cut a sentence or an animation.'],
];

function reviewMarkdown(r) {
  const L = [];
  const list = (why) => (why.length > 5 ? `${why.slice(0, 5).join('; ')}; and ${why.length - 5} more` : why.join('; '));
  L.push(`# Visual review: ${r.video}`);
  L.push('');
  L.push(`${r.videoSeconds}s video${r.format ? `, ${r.format.label} ${r.format.width}x${r.format.height}` : ''}, ${r.frames.length} frames${r.window ? ` between ${r.window.from}s and ${r.window.to}s` : ''}, round ${r.round} of ${r.maxRounds}.${r.scan && !r.scan.error ? ` Frame scan: all ${r.scan.frames} frames at ${r.scan.fps} fps.` : ''}`);
  if (!r.timingMatches) L.push(`\n**Warning:** the video lasts ${r.videoSeconds}s and the spec ${r.specSeconds}s. The times below may be off: render again before reviewing.`);
  if (r.round > r.maxRounds) L.push(`\n**This is round ${r.round}.** The limit is ${r.maxRounds}: deliver now and tell the person what is still wrong.`);
  for (const n of r.notes) L.push(`\nNote: ${n}.`);
  L.push('');
  L.push('## How to review');
  L.push('');
  L.push('1. Start with the suspects below: the timings, the capture and the frame scan already point to them. Open the strip of each scan finding and the target map of each effect.');
  L.push('2. Open each sheet in `sheets/` (one per scene; each tile has its number and time on the strip below it). Open a frame in `frames/` whenever a tile is too small to judge.');
  L.push('3. For each frame, read its row: why it was taken, what the narration is saying at that instant (the word in **bold**; `|` marks a pause), what the camera is doing and what is on screen.');
  L.push('4. Go through every pointing effect in the table: its frames, its target map and the moment the narration names it.');
  L.push('5. Check every item of the checklist. Fix `video.spec.json` (never the composition), render again, run `aav review` again. Write what you checked and fixed in `review/verdict.md`.');
  L.push('');
  L.push('Times: `12.4s` is the time in the video; `+1.2s` is the time from the start of the scene, the unit the spec\'s `at` and `until` use. Frames are taken every few seconds and at every moment that matters: the start, middle and end of each scene, each sentence, each element starting to come in, fully in, starting to leave and gone, each camera move, and the start, peak and end of each pointing effect. Moments closer than 0.2 s share one frame, which lists them all.');
  if (r.incremental) {
    const inc = r.incremental;
    L.push('');
    L.push('## Partial render');
    L.push('');
    L.push(`Rendered again: ${inc.rendered.map((x) => `\`${x}\``).join(', ')}. Reused: ${inc.reused.map((x) => `\`${x}\``).join(', ')}.`);
    L.push('The visual review of every scene rendered again is required. Check each splice too: the frame before and the frame after must be the end of one scene and the start of the next.');
    L.push('');
    L.push('| splice | at | frames |');
    L.push('|---|---|---|');
    for (const s of inc.splices) L.push(`| \`${s.from}\` → \`${s.to}\` | ${s.at}s | ${s.frames.join(', ')} |`);
  }
  L.push('');
  L.push('## Checklist');
  L.push('');
  for (const [id, text] of CHECKLIST) L.push(`- [ ] **${id}**: ${text}`);
  L.push('');
  L.push('## Suspects');
  L.push('');
  if (!r.suspects.length) L.push('None. Still look at every sheet and every target map: the timings do not see the picture.');
  for (const s of r.suspects) L.push(`- **${s.kind}** at ${s.at}s, scene \`${s.scene}\`: ${s.detail}.${s.strip ? ` Strip: \`${s.strip}\`.` : ''} Fix: ${s.fix}.`);
  L.push('');
  if (r.effects.length) {
    L.push('## Pointing effects');
    L.push('');
    L.push('Each highlight, click (the cursor goes to it), zoom and media step, with the frames taken for it and the target map.');
    L.push('');
    L.push('| # | scene | effect | on screen | narration names it | target | frames | map |');
    L.push('|---|---|---|---|---|---|---|---|');
    for (const e of r.effects) {
      const said = e.said ? `"${e.said.word}" at ${e.said.at}s (${e.said.at - e.from >= 0 ? '+' : ''}${r2(e.said.at - e.from)}s from the start)` : e.label ? 'never' : '(no label to match: check by ear)';
      const target = e.issue ? `**off target**: ${e.issue}` : e.match ? `on "${e.match.label}" (${Math.round(e.match.overlap * 100)}% overlap)` : e.captured ? 'no captured element near' : 'not captured: check on the map';
      L.push(`| ${e.n} | \`${e.scene}\` | ${cell(`${e.kind}${e.label ? ` "${e.label}"` : ''} (${e.ref}) box ${e.box.x},${e.box.y} ${e.box.w}x${e.box.h}`)} | ${e.from}s to ${e.to}s | ${cell(said)} | ${cell(target)} | ${e.frames?.join(', ') ?? ''} | ${e.map ? `\`${e.map}\`` : ''} |`);
    }
    L.push('');
  }
  L.push('## Scenes');
  for (const sc of r.scenes) {
    L.push('');
    L.push(`### ${sc.index + 1}. \`${sc.id}\` (${sc.type}), ${sc.start}s to ${sc.end}s${r.incremental?.rendered.includes(sc.id) ? ' (rendered again)' : ''}`);
    L.push('');
    const sheet = r.sheets.filter((x) => x.scene === sc.id);
    if (sheet.length) L.push(`Sheet: ${sheet.map((x) => `\`${x.file}\``).join(', ')}`);
    if (sc.narration) L.push(`Narration (${sc.wordTiming === 'model' ? 'word times from the voice' : sc.wordTiming === 'no voice' ? 'no voice: times estimated' : `word times ${sc.wordTiming}`}): "${sc.narration}"`);
    if (sc.camera.length) L.push(`Camera: ${sc.camera.map((c) => `+${r2(c.at - sc.start)}s ${c.what}`).join('; ')}`);
    if (sc.anchors.length) L.push(`Word anchors: ${sc.anchors.map((a) => `\`${a.field}\` = +${r2(a.at)}s, word "${a.word}" (sentence ${a.sentence}${a.occurrence ? `, occurrence ${a.occurrence}` : ''}) said at +${r2(a.said)}s${a.offset ? `, offset ${a.offset}s` : ''}${a.clamped ? ', **clamped to the scene**' : ''}`).join('; ')}`);
    if (sc.eventsError) L.push(`(could not read the scene's timings: ${sc.eventsError})`);
    L.push('');
    L.push('| # | time | saying | camera | on screen | why this frame |');
    L.push('|---|---|---|---|---|---|');
    for (const f of r.frames.filter((x) => x.scene === sc.id)) {
      const saying = f.word ? `…${f.saying}…` : f.saying && f.pause === 'between words' ? `…${f.saying}…` : `(${f.pause}${f.saying ? `: ${f.saying}` : ''})`;
      const cam = f.camera ? `${f.camera.moving ? 'moving to ' : ''}${f.camera.what}` : '';
      L.push(`| ${f.n} | ${r2(f.t)}s (+${f.sceneTime}) | ${cell(saying)} | ${cell(cam)} | ${cell(f.onScreen.join('; '))} | ${cell(list(f.why))} |`);
    }
  }
  L.push('');
  return L.join('\n');
}

function cell(s) {
  return String(s ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
}
