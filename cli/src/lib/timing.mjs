/** Moments (relative to the scene, in seconds) when each part appears. Used by compose and by the pacing lint. */

import { stepTimes } from './sketch.mjs';

const r2 = (x) => Math.round(x * 100) / 100;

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
