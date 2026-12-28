/** Moments (relative to the scene, in seconds) when each part appears. Used by compose and by the pacing lint. */

import { stepTimes } from './sketch.mjs';

const r2 = (x) => Math.round(x * 100) / 100;

/** A scene lasts a whole number of frames: the same rounded duration drives video, audio, captions and timeline. */
export function sceneFrames(duration, fps = 30) {
  return Math.max(1, Math.round(duration * fps));
}

export function quantizeSpec(spec) {
  const fps = spec.format?.fps ?? 30;
  return { ...spec, scenes: spec.scenes.map((s) => ({ ...s, duration: sceneFrames(s.duration, fps) / fps })) };
}

export function bulletTimes(scene) {
  const items = scene.props.bullets;
  const span = Math.max(0.8, Math.min(2.2, (scene.duration - 1.6) / Math.max(1, items.length)));
  return items.map((b, i) => (typeof b === 'object' && b.at !== undefined ? b.at : r2(0.5 + i * span)));
}

export function nodeTimes(scene) {
  const nodes = scene.props.nodes;
  const span = Math.max(0.6, Math.min(2.4, (scene.duration - 1.6) / Math.max(1, nodes.length)));
  return nodes.map((n, i) => (n.at !== undefined ? n.at : r2(0.4 + i * span)));
}

export function pointTimes(scene, points) {
  const span = Math.max(0.5, Math.min(1.4, (scene.duration - 2) / Math.max(1, points.length)));
  return points.map((_, i) => r2(0.7 + i * span));
}

/** LogTimelineScene: one event after the other, like bullets. */
export function logEventTimes(scene) {
  const items = scene.props.events;
  const span = Math.max(0.6, Math.min(2.2, (scene.duration - 1.6) / Math.max(1, items.length)));
  return items.map((e, i) => (e.at !== undefined ? e.at : r2(0.5 + i * span)));
}

/** ChartScene: bars (or points) grow one after the other. */
export function chartTimes(scene) {
  const items = scene.props.items;
  const span = Math.max(0.25, Math.min(0.9, (scene.duration - 2.4) / Math.max(1, items.length)));
  return items.map((_, i) => r2(0.7 + i * span));
}

/** SourcesScene: one source per beat. */
export function sourceTimes(scene) {
  const items = scene.props.items;
  const span = Math.max(0.5, Math.min(1.6, (scene.duration - 1.6) / Math.max(1, items.length)));
  return items.map((it, i) => (it.at !== undefined ? it.at : r2(0.6 + i * span)));
}

export const TYPE_SPEED = 0.045; // seconds per typed character in TerminalScene

/**
 * TerminalScene: each command is typed, then its output appears line by line. Returns, per line,
 * when it starts and (for commands) how long the typing takes. Squeezes the timeline to fit the scene.
 */
export function terminalTimes(scene) {
  const lines = scene.props.lines;
  const out = [];
  let t = 0.5;
  for (const l of lines) {
    if (l.at !== undefined) t = l.at;
    if (l.kind === 'cmd') {
      const typing = Math.min(1.8, Math.max(0.3, l.text.length * TYPE_SPEED));
      out.push({ at: r2(t), typing: r2(typing) });
      t += typing + 0.45;
    } else {
      out.push({ at: r2(t), typing: 0 });
      t += 0.22;
    }
  }
  const end = out.length ? out.at(-1).at + out.at(-1).typing : 0;
  const room = scene.duration - 1.2;
  if (end > room && end > 0 && lines.every((l) => l.at === undefined)) {
    const k = Math.max(0.2, (room - 0.3) / (end - 0.5));
    for (const o of out) {
      o.at = r2(0.3 + (o.at - 0.5) * k);
      o.typing = r2(o.typing * k);
    }
  }
  return out;
}

export function afterTime(scene) {
  return scene.props.afterAt ?? r2(scene.duration * 0.45);
}

export function changeTimes(scene) {
  const p = scene.props;
  const t = [0];
  switch (scene.type) {
    case 'TitleScene':
      t.push(0.6);
      break;
    case 'BulletScene':
      t.push(...bulletTimes(scene));
      break;
    case 'CodeDiffScene':
      t.push(...(p.steps ?? []).map((s) => s.at));
      break;
    case 'DataFlowScene':
      t.push(...nodeTimes(scene));
      break;
    case 'MindMapScene':
    case 'GraphScene':
    case 'MediaScene':
      t.push(...stepTimes(scene));
      if (scene.type === 'MediaScene' && p.pauseAt !== undefined) t.push(p.pauseAt);
      break;
    case 'BeforeAfterScene':
      t.push(afterTime(scene));
      break;
    case 'ResultScene':
      t.push(...pointTimes(scene, p.points ?? []));
      break;
    case 'DiagramScene':
      if (p.effect === 'zoom-in') t.push(r2(scene.duration * 0.45));
      break;
    case 'UIDemoScene':
      for (const h of p.highlights ?? []) t.push(h.at, ...(h.until !== undefined ? [h.until] : []));
      for (const z of p.zoom ?? []) t.push(z.at, ...(z.until !== undefined ? [z.until] : []));
      break;
    case 'MediaClipScene':
      for (const n of p.notes ?? []) t.push(n.at);
      break;
    case 'LogTimelineScene':
      t.push(...logEventTimes(scene));
      break;
    case 'TerminalScene':
      t.push(...terminalTimes(scene).map((x) => x.at));
      break;
    case 'ChartScene':
      t.push(...chartTimes(scene));
      break;
    case 'SourcesScene':
      t.push(...sourceTimes(scene));
      break;
  }
  return [...new Set(t.filter((x) => x <= scene.duration))].sort((a, b) => a - b);
}

/** Narration sentences, each already split into caption blocks of at most ~12 words. */
export function narrationSentences(narration, { maxWords = 12 } = {}) {
  const text = (narration ?? '').replace(/\s+/g, ' ').trim();
  if (!text) return [];
  const sentences = text.match(/[^.!?…]+[.!?…]*\s*/g) ?? [text];
  const out = [];
  for (const s of sentences) {
    const words = s.trim().split(' ').filter(Boolean);
    if (!words.length) continue;
    const parts = Math.ceil(words.length / maxWords);
    const per = Math.ceil(words.length / parts);
    const chunks = [];
    for (let i = 0; i < words.length; i += per) chunks.push(words.slice(i, i + per).join(' '));
    out.push({ text: words.join(' '), chunks });
  }
  return out;
}

/** Narration caption blocks, in order. */
export function narrationChunks(narration, opts = {}) {
  return narrationSentences(narration, opts).flatMap((s) => s.chunks);
}

/**
 * Scene captions. With a voice, uses the real timing of each spoken block (scene.voiceCues).
 * Without a voice, splits the scene time by word count.
 */
export function captionCues(scene, opts = {}) {
  // Clip with its original audio and no narration: the caption is the clip's own transcript.
  if (scene.type === 'MediaClipScene' && !scene.narration && (scene.props.audio ?? 'original') === 'original' && scene.props.transcript?.length) {
    const out = [];
    for (const c of scene.props.transcript) {
      if (!(c.start < scene.duration && c.end > c.start)) continue;
      const chunks = narrationChunks(c.text, opts);
      const words = chunks.reduce((n, x) => n + x.split(' ').length, 0) || 1;
      const end = Math.min(scene.duration, c.end);
      let t = Math.max(0, c.start);
      for (const x of chunks) {
        const d = ((end - Math.max(0, c.start)) * x.split(' ').length) / words;
        out.push({ start: r2(t), end: r2(t + d), text: x });
        t += d;
      }
    }
    return out;
  }
  if (Array.isArray(scene.voiceCues)) return scene.voiceCues.map((c) => ({ start: r2(c.start), end: r2(c.end), text: c.text }));
  const chunks = narrationChunks(scene.narration, opts);
  if (!chunks.length) return [];
  const total = chunks.reduce((n, c) => n + c.split(' ').length, 0);
  const start = 0.2;
  const usable = Math.max(0.5, scene.duration - start - 0.3);
  let t = start;
  return chunks.map((c) => {
    const d = (c.split(' ').length / total) * usable;
    const cue = { start: r2(t), end: r2(t + d), text: c };
    t += d;
    return cue;
  });
}
/** Splits a stretch of speech among words by their letters (when the model gives no timings). */
export function estimateWords(text, start, end) {
  const words = String(text ?? '').split(/\s+/).filter(Boolean);
  const weight = (w) => Math.max(1, [...w].filter((c) => /[\p{L}\p{N}]/u.test(c)).length) + 1;
  const total = words.reduce((n, w) => n + weight(w), 0) || 1;
  const r3 = (x) => Math.round(x * 1000) / 1000;
  let t = start;
  return words.map((w) => {
    const d = ((end - start) * weight(w)) / total;
    const out = { w, start: r3(t), end: r3(t + d * 0.92) };
    t += d;
    return out;
  });
}

/**
 * Every word a scene says, with its time in the scene: the voice's own timings (voiceWords) when
 * there is a voice; otherwise each block caption is shared among its words by their letters.
 * A word carries `group`: words of different groups (sentences, transcript lines) never share a cue.
 */
export function sceneWords(scene, opts = {}) {
  if (Array.isArray(scene.voiceWords) && scene.voiceWords.length) return scene.voiceWords.map((w) => ({ ...w, group: w.sentence ?? 0 }));
  const out = [];
  captionCues(scene, opts).forEach((c, i) => {
    for (const w of estimateWords(c.text, c.start, c.end)) out.push({ ...w, group: i });
  });
  return out;
}

/**
 * Word captions: the scene's words grouped into short cues of at most maxWords, a new cue after
 * a sentence end, a pause longer than 0.4 s or a change of group. A cue shows a hair before its
 * first word and holds until shortly after its last one (or the next cue, or the scene's end).
 * Each cue is { start, end, text, words: [{ w, start, end }] }, times in the scene.
 */
export function wordCaptionCues(scene, { maxWords = 6, pause = 0.4, hold = 0.35 } = {}) {
  const words = sceneWords(scene).filter((w) => w.start < scene.duration);
  // runs end at a sentence end, a pause or a change of group; a long run is cut into even cues
  const runs = [];
  let cur = [];
  words.forEach((w, i) => {
    const prev = words[i - 1];
    if (prev && (w.start - prev.end > pause || prev.group !== w.group || /[.!?…:;]$/.test(prev.w))) {
      runs.push(cur);
      cur = [];
    }
    cur.push(w);
  });
  if (cur.length) runs.push(cur);
  const groups = [];
  for (const run of runs) {
    const parts = Math.ceil(run.length / maxWords);
    let from = 0;
    for (let k = 1; k <= parts; k++) {
      let to = k === parts ? run.length : Math.round((run.length * k) / parts);
      // a cut one word from a comma moves to the comma, if the caption still fits
      for (const d of [1, -1]) {
        const c = to + d;
        const nextTo = k + 1 === parts ? run.length : Math.round((run.length * (k + 1)) / parts);
        if (k < parts && c > from && c < run.length && /,$/.test(run[c - 1].w) && !/,$/.test(run[to - 1].w) && c - from <= maxWords && nextTo - c <= maxWords) {
          to = c;
          break;
        }
      }
      groups.push(run.slice(from, to));
      from = to;
    }
  }
  const r3 = (x) => Math.round(x * 1000) / 1000;
  return groups.map((ws, n) => {
    const start = r3(Math.max(0, ws[0].start - 0.08));
    const next = groups[n + 1] ? groups[n + 1][0].start - 0.08 : Infinity;
    const end = r3(Math.min(ws.at(-1).end + hold, next, scene.duration));
    return { start, end: Math.max(end, r3(start + 0.2)), text: ws.map((w) => w.w).join(' '), words: ws.map((w) => ({ w: w.w, start: r3(w.start), end: r3(Math.min(w.end, scene.duration)) })) };
  });
}
