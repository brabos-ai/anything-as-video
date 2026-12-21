import fs from 'node:fs';
import path from 'node:path';
import { exists, readJson, run, writeJson, writeText } from './util.mjs';
import { totalDuration } from './spec.mjs';
import { bulletTimes, captionCues, logEventTimes, nodeTimes, sceneWords, sourceTimes } from './timing.mjs';
import { FLY, SKETCH_SCENES, layoutFor, planBoardScene, stepTimes } from './sketch.mjs';
import { probeMedia } from './media.mjs';
import { highlightWindow, zoomTransform, zoomWindows } from '../scenes/ui-demo.mjs';
import { probe } from './qa.mjs';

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
  if (!spec.voice || !tl?.scenes?.length) return { spec, timeline: null };
  const byId = new Map(tl.scenes.map((s) => [s.id ?? s.scene, s]));
  const scenes = spec.scenes.map((s) => {
    const t = byId.get(s.id);
    if (!t) return s;
    return { ...s, duration: t.duration, voiceCues: t.cues, voiceWords: t.words, wordTiming: t.wordTiming };
  });
  return { spec: { ...spec, scenes }, timeline: tl };
}

// ---------------------------------------------------------------- words and mentions

const STOP = new Set(
  'the and for with that this from into your you are was were will have has had not but our out its their them then than what when where which while also each more most some such only over just very about after before here there these those they does done como para pelo pela com que uma umas uns dos das nos nas não mais isso esse essa este esta aqui onde quando seu sua seus suas ele ela eles elas tem são está estão foi ser ter faz fazer cada muito pode'.split(
    ' ',
  ),
);

export function norm(w) {
  return String(w)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

/** Words of a label worth listening for: 4+ letters or a number, not a function word. */
export function keywords(text) {
  return [...new Set(String(text ?? '').split(/[\s/._:,;()[\]{}"'`!?<>]+/).map(norm).filter((w) => (w.length >= 4 || /\d/.test(w)) && !STOP.has(w)))];
}

function sameWord(a, b) {
  if (a === b) return true;
  if (a.length < 4 || b.length < 4) return false;
  const n = Math.min(5, a.length, b.length);
  return a.slice(0, n) === b.slice(0, n) && Math.abs(a.length - b.length) <= 4;
}

/** Times (in the scene) when the narration says one of the label's key words. */
export function mentions(text, words) {
  const keys = keywords(text);
  if (!keys.length) return null;
  return words.filter((w) => keys.some((k) => sameWord(k, norm(w.w))));
}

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
          shows.push({ at, text: typeof b === 'string' ? b : b.text, kind: 'bullet' });
        });
        break;
      case 'DataFlowScene':
        nodeTimes(scene).forEach((at, i) => shows.push({ at, text: p.nodes[i].label, kind: 'node' }));
        break;
      case 'LogTimelineScene':
        logEventTimes(scene).forEach((at, i) => shows.push({ at, text: p.events[i].text, kind: 'event' }));
        break;
      case 'SourcesScene':
        sourceTimes(scene).forEach((at, i) => shows.push({ at, text: p.items[i].title ?? p.items[i].evidence, kind: 'source' }));
        break;
      case 'UIDemoScene': {
        const m = mediaSize(spec, runDir, p.media);
        for (const h of p.highlights ?? []) {
          const w = highlightWindow(h, D);
          shows.push({ at: w.at, until: w.until, text: h.label ?? null, kind: `highlight (${h.kind ?? 'click'})`, points: true });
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
          for (const st of plan.states) {
            const ids = st.focus ? [...st.focus] : [];
            const names = ids.map((id) => label.get(id) ?? id);
            const what = st.portal ? `dive into "${names[0]}"` : st.overview || !ids.length ? 'whole board' : `focus on ${names.map((n) => `"${n}"`).join(', ')}`;
            camera.push({ at: st.at, scale: st.cam?.s ?? 1, move: st.at > 0 ? FLY : 0, what, overview: Boolean(st.overview) });
            if (ids.length && !st.portal && !st.overview) shows.push({ at: st.at, text: names.join(' '), kind: 'focus', points: true });
          }
        }
    }
  } catch (err) {
    return { camera, shows, error: err.message };
  }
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
  for (let i = 2; i < cam.length; i++) {
    if (inSpan.has(i) || still(i) >= 0.7) continue;
    add(cam[i].at, 'camera-rush', `the camera moves again at +${r2(cam[i].at)}s, only ${r2(Math.max(0, still(i)))}s after settling on "${cam[i - 1].what}": too fast to read`, 'tie the moves to the narration sentences or spread them out');
  }
  // 2. sync: an item that points at something shows far from the moment the narration names it
  if (words.length) {
    for (const s of events.shows) {
      if (!s.text) continue;
      const said = mentions(s.text, words);
      if (said === null) continue;
      if (!said.length) {
        if (s.points) add(s.at, 'not-said', `${s.kind} "${s.text}" shows at +${r2(s.at)}s, but the narration never says it`, 'name it in the narration, or make the label match the words said');
        continue;
      }
      const near = said.reduce((best, w) => (Math.abs(w.start - s.at) < Math.abs(best.start - s.at) ? w : best), said[0]);
      const late = s.at - near.start;
      // an item that only lists (a bullet) may come a bit before it is read; one that points (a zoom, a highlight) may not
      if (late > 1.5 || (s.points ? late < -1.5 : late < -3.5)) {
        add(s.at, 'out-of-sync', `${s.kind} "${s.text}" shows at +${r2(s.at)}s and the narration says "${near.w}" at +${r2(near.start)}s (${late > 0 ? `${r2(late)}s late` : `${r2(-late)}s early`})`, s.points ? 'tie the step to its sentence ("sentence": N) instead of a fixed "at", or move "at" to when the word is said' : 'remove the fixed "at", or move it close to when the narration reads the item');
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
 * end, each sentence, each camera stop and each item that appears. Close moments merge.
 */
export function pickMoments(spec, perScene, { every = 2, max = 120 } = {}) {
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
  const step = Math.max(every, total / max);
  const interval = [];
  for (let t = step / 2; t < total; t += step) interval.push({ t: r2(t), why: 'interval', prio: 4 });
  let all = [...key, ...interval].sort((a, b) => a.t - b.t);
  // merge moments closer than 0.3 s (keep the more important one's time, join the reasons)
  const merged = [];
  for (const m of all) {
    const last = merged.at(-1);
    if (last && m.t - last.t < 0.3) {
      if (!last.why.includes(m.why)) last.why.push(m.why);
      if (m.prio < last.prio) {
        last.t = m.t;
        last.prio = m.prio;
      }
    } else merged.push({ t: m.t, why: [m.why], prio: m.prio });
  }
  all = merged;
  // too many: drop the plain interval frames first, then the sentence frames
  for (const drop of [4, 3]) {
    if (all.length <= max) break;
    const keep = all.filter((m) => m.prio < drop);
    const room = max - keep.length;
    const extra = all.filter((m) => m.prio >= drop);
    const pick = room > 0 ? extra.filter((_, i) => i % Math.ceil(extra.length / room) === 0) : [];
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

/**
 * Exports the review of one rendered size into <workDir>/review/: frames/, sheets/, review.json and review.md.
 * spec must be the rendered spec (renderedSpec), format the size of that video.
 */
export function buildReview({ spec, runDir, video, workDir = runDir, kit, format, every = 2, max = 120, size = 480, voiced = Boolean(spec.voice) }) {
  const dir = path.join(workDir, 'review');
  for (const sub of ['frames', 'sheets']) fs.rmSync(path.join(dir, sub), { recursive: true, force: true });
  fs.mkdirSync(path.join(dir, 'frames'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'sheets'), { recursive: true });
  const info = probe(video);
  if (info.error) return { error: info.error };
  const videoSeconds = Number(info.format.duration);
  const total = totalDuration(spec);

  // per scene: start, events, words, cues and suspects
  let t0 = 0;
  const perScene = spec.scenes.map((s, i) => {
    const events = sceneEvents(s, i, spec, { kit, runDir, format });
    const words = s.narration ? sceneWords(s) : [];
    const cues = s.narration ? captionCues(s) : [];
    const sus = suspects(s, t0, events, words, { voiced });
    const one = { id: s.id, type: s.type, index: i, start: r2(t0), end: r2(t0 + s.duration), duration: s.duration, narration: s.narration ?? null, wordTiming: s.wordTiming ?? (voiced ? 'estimated' : 'no voice'), events, words, cues, suspects: sus };
    t0 += s.duration;
    return one;
  });
  const moments = pickMoments(spec, perScene, { every, max });

  // frames
  const tall = format ? format.height > format.width : false;
  const scaleFilter = tall ? `scale=-2:${size}` : `scale=${size}:-2`;
  const frames = [];
  moments.forEach((m, k) => {
    const n = k + 1;
    const sc = perScene.find((s) => m.t >= s.start && m.t < s.end) ?? perScene.at(-1);
    const st = r2(m.t - sc.start);
    const file = path.join(dir, 'frames', `f${String(n).padStart(3, '0')}-${m.t.toFixed(2)}s.jpg`);
    const g = grab(video, Math.min(m.t, videoSeconds - 0.05), file, scaleFilter, `${n}  ${m.t.toFixed(1)}s`);
    const say = sayingAt(st, sc.cues, sc.words);
    frames.push({
      n,
      t: m.t,
      scene: sc.id,
      sceneTime: st,
      why: m.why,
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
    scenes: perScene.map(({ words: _w, cues, events, ...s }) => ({ ...s, sentences: cues.map((c) => ({ start: r2(s.start + c.start), end: r2(s.start + c.end), text: c.text })), camera: events.camera.map((c) => ({ ...c, at: r2(s.start + c.at) })), shows: events.shows.map((x) => ({ ...x, at: r2(s.start + x.at) })), eventsError: events.error ?? null })),
    suspects: allSuspects,
    frames,
    sheets,
    at: new Date().toISOString(),
  };
  writeJson(path.join(dir, 'review.json'), review);
  writeText(path.join(dir, 'review.md'), reviewMarkdown(review));
  return { ...review, dir: path.relative(workDir, dir) || '.' };
}

export const CHECKLIST = [
  ['sync', 'Sync: in each frame, what is on screen is what the narration says at that instant (the bold word). A zoom, a highlight, a focused node or an item appears when its name is said, not seconds before or after.'],
  ['highlight', 'Highlights: each box, ring, mark or focused node sits exactly on the thing named, not next to it or on the previous one.'],
  ['camera', 'Camera: each framing holds long enough to read (about 2 s or more). No zoom in, zoom out, zoom in in a row; no framing that cuts the thing it wants to show.'],
  ['scene', 'Right scene for each sentence: no sentence talks about something that already left the screen or has not appeared yet.'],
  ['legible', 'Legible: text big enough at the real size, not cut, not covered by captions or by another element, with contrast.'],
  ['flow', 'Flow: no empty or frozen stretch, no silence longer than 2 s, the end does not cut a sentence or an animation.'],
];

function reviewMarkdown(r) {
  const L = [];
  L.push(`# Visual review: ${r.video}`);
  L.push('');
  L.push(`${r.videoSeconds}s video${r.format ? `, ${r.format.label} ${r.format.width}x${r.format.height}` : ''}, ${r.frames.length} frames, round ${r.round} of ${r.maxRounds}.`);
  if (!r.timingMatches) L.push(`\n**Warning:** the video lasts ${r.videoSeconds}s and the spec ${r.specSeconds}s. The times below may be off: render again before reviewing.`);
  if (r.round > r.maxRounds) L.push(`\n**This is round ${r.round}.** The limit is ${r.maxRounds}: deliver now and tell the person what is still wrong.`);
  L.push('');
  L.push('## How to review');
  L.push('');
  L.push('1. Open each sheet in `sheets/` (one per scene; each tile has its number and time on the strip below it). Open a frame in `frames/` whenever a tile is too small to judge.');
  L.push('2. For each frame, read its row: what the narration is saying at that instant (the word in **bold**; `|` marks a pause), what the camera is doing and what just appeared.');
  L.push('3. Check every item of the checklist. Start with the suspects: the timings alone already point to them.');
  L.push('');
  L.push('Times: `12.4s` is the time in the video; `+1.2s` is the time from the start of the scene, the unit the spec\'s `at` and `until` use.');
  L.push('4. Fix `video.spec.json` (never the composition), render again, run `aav review` again. Write what you checked and what you fixed in `review/verdict.md`.');
  L.push('');
  L.push('## Checklist');
  L.push('');
  for (const [id, text] of CHECKLIST) L.push(`- [ ] **${id}**: ${text}`);
  L.push('');
  L.push('## Suspects found in the timings');
  L.push('');
  if (!r.suspects.length) L.push('None. Still look at every sheet: the timings do not see the picture.');
  for (const s of r.suspects) L.push(`- **${s.kind}** at ${s.at}s, scene \`${s.scene}\`: ${s.detail}. Fix: ${s.fix}.`);
  L.push('');
  L.push('## Scenes');
  for (const sc of r.scenes) {
    L.push('');
    L.push(`### ${sc.index + 1}. \`${sc.id}\` (${sc.type}), ${sc.start}s to ${sc.end}s`);
    L.push('');
    const sheet = r.sheets.filter((x) => x.scene === sc.id);
    if (sheet.length) L.push(`Sheet: ${sheet.map((x) => `\`${x.file}\``).join(', ')}`);
    if (sc.narration) L.push(`Narration (${sc.wordTiming === 'model' ? 'word times from the voice' : sc.wordTiming === 'no voice' ? 'no voice: times estimated' : `word times ${sc.wordTiming}`}): "${sc.narration}"`);
    if (sc.camera.length) L.push(`Camera: ${sc.camera.map((c) => `+${r2(c.at - sc.start)}s ${c.what}`).join('; ')}`);
    if (sc.eventsError) L.push(`(could not read the scene's timings: ${sc.eventsError})`);
    L.push('');
    L.push('| # | time | saying | camera | on screen | why this frame |');
    L.push('|---|---|---|---|---|---|');
    for (const f of r.frames.filter((x) => x.scene === sc.id)) {
      const saying = f.word ? `…${f.saying}…` : f.saying && f.pause === 'between words' ? `…${f.saying}…` : `(${f.pause}${f.saying ? `: ${f.saying}` : ''})`;
      const cam = f.camera ? `${f.camera.moving ? 'moving to ' : ''}${f.camera.what}` : '';
      L.push(`| ${f.n} | ${f.t}s (+${f.sceneTime}) | ${cell(saying)} | ${cell(cam)} | ${cell(f.onScreen.join('; '))} | ${cell(f.why.join(', '))} |`);
    }
  }
  L.push('');
  return L.join('\n');
}

function cell(s) {
  return String(s ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
}
