/**
 * Whiteboard explanations (MindMapScene, GraphScene): Mermaid in, hand-drawn board out.
 *
 * - A mind map comes from Mermaid "mindmap" text. It is parsed and laid out here, in plain JS,
 *   so a spec can carry it inline.
 * - A graph comes from Mermaid "flowchart"/"graph" text laid out by Mermaid itself in the planning
 *   session (eav diagram --sketch) and saved as a .sketch.json asset.
 * - Both end up in the same layout format, and the same camera plan drives the render, the
 *   direction lint and the QA frames, so what is checked is what is drawn.
 */
import fs from 'node:fs';
import path from 'node:path';
import { EavError, exists, readJson, slugify } from './util.mjs';
import { frameLayout } from './format.mjs';

export { frameLayout };
import { captionCues, narrationSentences } from './timing.mjs';

export const SKETCH_SCENES = new Set(['MindMapScene', 'GraphScene']);
export const LAYOUT_VERSION = 1;

/** Seconds the camera takes to reach a new framing (longer when it flies over the board). */
export const MOVE = 1.0;
export const FLY = 1.5;

const r1 = (x) => Math.round(x * 10) / 10;
const r2 = (x) => Math.round(x * 100) / 100;

// ---------------------------------------------------------------------------------------------
// Text measurement (hand-drawn font, table measured once by scripts/measure-hand-font.mjs)

let widthTable = null;
export function handWidths(kit) {
  if (widthTable) return widthTable;
  const file = kit ? path.join(kit, 'fonts', 'virgil-widths.json') : null;
  widthTable = (file && readJson(file)) ?? { widths: {}, fallback: 0.6, ascent: 0.89, descent: 0.37 };
  return widthTable;
}

export function textWidth(text, size, table) {
  let w = 0;
  for (const ch of String(text)) w += table.widths[ch] ?? table.fallback ?? 0.6;
  return w * size;
}

/** Splits a label into lines no wider than maxWidth (explicit line breaks: <br> or \n). */
export function wrapText(text, size, maxWidth, table) {
  const out = [];
  for (const para of String(text).split(/<br\s*\/?>|\n/i)) {
    const words = para.trim().split(/\s+/).filter(Boolean);
    let line = '';
    for (const w of words) {
      const next = line ? `${line} ${w}` : w;
      if (line && textWidth(next, size, table) > maxWidth) {
        out.push(line);
        line = w;
      } else line = next;
    }
    if (line) out.push(line);
  }
  return out.length ? out : [''];
}

// ---------------------------------------------------------------------------------------------
// Mermaid mindmap

const MM_SHAPES = [
  // order matters: longer delimiters first
  { open: '((', close: '))', shape: 'circle' },
  { open: '))', close: '((', shape: 'bang' },
  { open: '{{', close: '}}', shape: 'hexagon' },
  { open: '[', close: ']', shape: 'rect' },
  { open: '(', close: ')', shape: 'round' },
  { open: ')', close: '(', shape: 'cloud' },
];

function unquote(s) {
  const t = s.trim();
  const m = t.match(/^"(.*)"$/s) ?? t.match(/^`(.*)`$/s);
  return (m ? m[1] : t).replace(/\*\*|__/g, '').trim();
}

function parseMindmapNode(text) {
  const t = text.replace(/:::[\w\s-]+$/, '').trim();
  for (const s of MM_SHAPES) {
    const i = t.indexOf(s.open);
    if (i >= 0 && t.endsWith(s.close) && t.length >= i + s.open.length + s.close.length) {
      const id = t.slice(0, i).trim();
      const label = unquote(t.slice(i + s.open.length, t.length - s.close.length));
      if (/^[\w-]*$/.test(id)) return { id: id || null, label, shape: s.shape };
    }
  }
  return { id: null, label: unquote(t), shape: 'default' };
}

/**
 * Parses Mermaid mindmap text into a tree: { id, label, shape, children }.
 * Node ids: the Mermaid id (id[Label]) or the label slugified; repeated ids get -2, -3...
 */
export function parseMindmap(src) {
  const lines = String(src).replace(/\r/g, '').split('\n');
  let i = 0;
  while (i < lines.length && (!lines[i].trim() || lines[i].trim().startsWith('%%') || lines[i].trim().startsWith('---'))) {
    if (lines[i].trim() === '---') {
      // front matter: skip until the closing ---
      i++;
      while (i < lines.length && lines[i].trim() !== '---') i++;
    }
    i++;
  }
  if (!/^mindmap\b/.test(lines[i]?.trim() ?? '')) throw new EavError('Mermaid mind map must start with "mindmap".');
  i++;
  const used = new Map();
  const uid = (base) => {
    const b = base || 'node';
    const n = (used.get(b) ?? 0) + 1;
    used.set(b, n);
    return n === 1 ? b : `${b}-${n}`;
  };
  let root = null;
  const stack = [];
  for (; i < lines.length; i++) {
    const raw = lines[i];
    const t = raw.trim();
    if (!t || t.startsWith('%%') || t.startsWith('::icon(') || t.startsWith(':::')) continue;
    const indent = raw.match(/^\s*/)[0].replace(/\t/g, '    ').length;
    const n = parseMindmapNode(t);
    if (!n.label) continue;
    const node = { id: uid(n.id ?? slugify(n.label)), label: n.label, shape: n.shape, children: [] };
    if (!root) {
      root = node;
      stack.push({ indent, node });
      continue;
    }
    while (stack.length > 1 && stack.at(-1).indent >= indent) stack.pop();
    if (stack.length === 1 && indent <= stack[0].indent) throw new EavError(`mind map has more than one root ("${n.label}"); indent it under "${root.label}".`);
    stack.at(-1).node.children.push(node);
    stack.push({ indent, node });
  }
  if (!root) throw new EavError('Mermaid mind map has no nodes.');
  return root;
}

// Excalidraw-like palette: one pastel per first-level branch.
export const BRANCH_COLORS = ['blue', 'green', 'orange', 'violet', 'red', 'cyan', 'yellow', 'pink'];

const SIZE_BY_DEPTH = [34, 26, 22];
const WRAP_BY_DEPTH = [300, 250, 230];

function nodeBox(label, depth, shape, table) {
  const size = SIZE_BY_DEPTH[Math.min(depth, 2)];
  const lines = wrapText(label, size, WRAP_BY_DEPTH[Math.min(depth, 2)], table);
  const lineH = size * 1.25;
  const tw = Math.max(...lines.map((l) => textWidth(l, size, table)));
  let w = tw + size * 1.3;
  let h = lines.length * lineH + size * 0.9;
  if (shape === 'circle' || (depth === 0 && shape === 'default')) {
    w = Math.max(w * 1.3, h * 1.6);
    h = Math.max(h * 1.45, w * 0.42);
  } else if (['bang', 'cloud'].includes(shape)) {
    w *= 1.2;
    h *= 1.3;
  } else if (shape === 'hexagon') w += size;
  return { lines, fontSize: size, w: r1(w), h: r1(h) };
}

/** Lays a parsed mind map out: root in the middle, first-level branches split left and right. */
export function layoutMindmap(root, { kit } = {}) {
  const table = handWidths(kit);
  const nodes = [];
  const edges = [];
  const H_GAP = 90;
  const V_GAP = 22;
  const all = [];
  const visit = (n, depth, parent, branch) => {
    const box = nodeBox(n.label, depth, n.shape, table);
    const rec = { id: n.id, label: n.label, lines: box.lines, fontSize: box.fontSize, shape: depth === 0 && n.shape === 'default' ? 'ellipse' : n.shape === 'default' ? 'round' : n.shape, w: box.w, h: box.h, depth, parent: parent?.id ?? null, color: depth === 0 ? 'yellow' : BRANCH_COLORS[branch % BRANCH_COLORS.length], children: n.children.map((c) => c.id) };
    all.push({ n, rec });
    n.children.forEach((c, i) => visit(c, depth + 1, n, depth === 0 ? i : branch));
  };
  visit(root, 0, null, 0);
  const byId = new Map(all.map((x) => [x.rec.id, x.rec]));
  const kids = (id) => byId.get(id).children.map((c) => byId.get(c));
  // split the first level so both sides carry about the same weight (leaves)
  const leaves = (r) => (r.children.length ? r.children.reduce((s, c) => s + leaves(byId.get(c)), 0) : 1);
  const top = kids(root.id);
  const total = top.reduce((s, c) => s + leaves(c), 0);
  let acc = 0;
  const right = [];
  const left = [];
  for (const c of top) {
    if (top.length > 1 && (acc >= total / 2 || (right.length && acc + leaves(c) / 2 > total / 2))) left.push(c);
    else {
      right.push(c);
      acc += leaves(c);
    }
  }
  const rootRec = byId.get(root.id);
  rootRec.x = 0;
  rootRec.y = 0;
  rootRec.side = 0;
  const place = (list, side) => {
    // columns: every depth on this side shares one x
    const colW = [];
    const walk = (r) => {
      colW[r.depth] = Math.max(colW[r.depth] ?? 0, r.w);
      kids(r.id).forEach(walk);
    };
    list.forEach(walk);
    const colX = [0];
    for (let d = 1; d < colW.length; d++) {
      const prevW = d === 1 ? rootRec.w : colW[d - 1];
      colX[d] = colX[d - 1] + side * (prevW / 2 + H_GAP + colW[d] / 2);
    }
    const height = (r) => {
      const ch = kids(r.id);
      const sub = ch.reduce((s, c) => s + height(c), 0) + Math.max(0, ch.length - 1) * V_GAP;
      r._h = Math.max(r.h, sub);
      return r._h;
    };
    const set = (r, y0) => {
      // y0 = top of this subtree's band
      r.x = colX[r.depth];
      r.side = side;
      r.y = y0 + r._h / 2;
      const ch = kids(r.id);
      const sub = ch.reduce((s, c) => s + c._h, 0) + Math.max(0, ch.length - 1) * V_GAP;
      let y = r.y - sub / 2;
      for (const c of ch) {
        set(c, y);
        y += c._h + V_GAP;
      }
    };
    const bandGap = V_GAP * 2;
    const totalH = list.reduce((s, r) => s + height(r), 0) + Math.max(0, list.length - 1) * bandGap;
    let y = -totalH / 2;
    for (const r of list) {
      set(r, y);
      y += r._h + bandGap;
    }
  };
  place(right, 1);
  place(left, -1);
  for (const { rec } of all) {
    delete rec._h;
    rec.x = r1(rec.x);
    rec.y = r1(rec.y);
    nodes.push(rec);
  }
  for (const r of nodes) {
    if (!r.parent) continue;
    const p = byId.get(r.parent);
    const side = r.side;
    const sy = p.depth === 0 ? p.y + Math.max(-p.h / 3, Math.min(p.h / 3, (r.y - p.y) * 0.15)) : p.y;
    const round = ['ellipse', 'circle', 'bang', 'cloud'].includes(p.shape);
    const k = round ? Math.sqrt(Math.max(0, 1 - ((sy - p.y) / (p.h / 2)) ** 2)) : 1;
    const a = [p.x + side * (p.w / 2) * k, sy];
    const b = [r.x - side * (r.w / 2), r.y];
    edges.push({ id: `${p.id}--${r.id}`, from: p.id, to: r.id, points: bezierPoints(a, b), stroke: 'normal', arrowEnd: false, arrowStart: false, color: r.color });
  }
  return finishLayout({ kind: 'mindmap', version: LAYOUT_VERSION, source: { type: 'mermaid', diagram: 'mindmap' }, nodes, edges, groups: [] });
}

function bezierPoints(a, b, n = 7) {
  const dx = b[0] - a[0];
  const c1 = [a[0] + dx * 0.5, a[1]];
  const c2 = [b[0] - dx * 0.5, b[1]];
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const u = 1 - t;
    pts.push([r1(u * u * u * a[0] + 3 * u * u * t * c1[0] + 3 * u * t * t * c2[0] + t * t * t * b[0]), r1(u * u * u * a[1] + 3 * u * u * t * c1[1] + 3 * u * t * t * c2[1] + t * t * t * b[1])]);
  }
  return pts;
}

/** Adds the bounds and checks the basic shape of a layout. */
export function finishLayout(layout) {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  const grow = (x, y) => {
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  };
  for (const n of layout.nodes) {
    grow(n.x - n.w / 2, n.y - n.h / 2);
    grow(n.x + n.w / 2, n.y + n.h / 2);
  }
  for (const g of layout.groups ?? []) {
    grow(g.x, g.y);
    grow(g.x + g.w, g.y + g.h);
  }
  for (const e of layout.edges) for (const [x, y] of e.points) grow(x, y);
  layout.bounds = { x: r1(x0), y: r1(y0), w: r1(x1 - x0), h: r1(y1 - y0) };
  return layout;
}

/** Checks a layout read from a .sketch.json file. Returns a list of problems (empty when fine). */
export function checkLayout(layout) {
  const out = [];
  if (!layout || typeof layout !== 'object') return ['not a JSON object'];
  if (!['graph', 'mindmap'].includes(layout.kind)) out.push(`kind must be "graph" or "mindmap" (got ${layout.kind})`);
  if (layout.version !== LAYOUT_VERSION) out.push(`version must be ${LAYOUT_VERSION} (made by eav diagram --sketch)`);
  if (!Array.isArray(layout.nodes) || !layout.nodes.length) out.push('no nodes');
  if (!Array.isArray(layout.edges)) out.push('no edges list');
  const ids = new Set();
  for (const n of layout.nodes ?? []) {
    if (typeof n.id !== 'string' || !['x', 'y', 'w', 'h'].every((k) => Number.isFinite(n[k]))) out.push(`node ${n.id ?? '?'} needs id, x, y, w and h`);
    if (ids.has(n.id)) out.push(`repeated node id ${n.id}`);
    ids.add(n.id);
  }
  for (const e of layout.edges ?? []) {
    if (!ids.has(e.from) || !ids.has(e.to)) out.push(`edge ${e.id ?? '?'} links an unknown node`);
    if (!Array.isArray(e.points) || e.points.length < 2) out.push(`edge ${e.id ?? '?'} needs at least 2 points`);
  }
  return out;
}

/** The layout a scene draws: the inline Mermaid mind map or the .sketch.json asset. */
export function sceneLayout(scene, { kit, assetFile }) {
  const p = scene.props;
  if (scene.type === 'MindMapScene' && p.mermaid) return layoutMindmap(parseMindmap(p.mermaid), { kit });
  const file = assetFile(p.layout);
  if (!file || !exists(file)) throw new EavError(`layout asset not found: ${p.layout}`);
  const layout = readJson(file);
  const bad = checkLayout(layout);
  if (bad.length) throw new EavError(`invalid layout ${p.layout}: ${bad.join('; ')}`);
  if (!layout.bounds) finishLayout(layout);
  return layout;
}

// ---------------------------------------------------------------------------------------------
// Frame, board and camera

/** Where the board sits in the frame (below the title, if any). */
export function boardRect(frame, hasTitle) {
  const { area, unit } = frame;
  const titleH = hasTitle ? 112 * unit : 0;
  return { x: area.x, y: area.y + titleH, w: area.w, h: area.h - titleH };
}

/** Start (s, relative to the scene) of each narration sentence: real voice timing when there is one. */
export function sentenceStarts(scene) {
  const sents = narrationSentences(scene.narration);
  const cues = captionCues(scene);
  let k = 0;
  return sents.map((s) => {
    const c = cues[k];
    k += s.chunks.length;
    return c ? c.start : 0;
  });
}

/** When each step starts: its narration sentence, its own "at", or spread over the scene. */
export function stepTimes(scene) {
  const steps = scene.props.steps ?? [];
  const starts = sentenceStarts(scene);
  const span = Math.max(1.2, Math.min(5, (scene.duration - 2) / Math.max(1, steps.length)));
  return steps.map((st, i) => {
    if (st.at !== undefined) return st.at;
    if (st.sentence !== undefined) return r2(Math.max(0, (starts[st.sentence - 1] ?? scene.duration) - 0.1));
    return r2(0.6 + i * span);
  });
}

const focusList = (f) => (f === undefined || f === 'all' ? null : Array.isArray(f) ? f : [f]);

function boxOf(layout, ids, pad) {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  const byId = new Map(layout.nodes.map((n) => [n.id, n]));
  for (const id of ids) {
    const n = byId.get(id);
    if (!n) continue;
    x0 = Math.min(x0, n.x - n.w / 2);
    y0 = Math.min(y0, n.y - n.h / 2);
    x1 = Math.max(x1, n.x + n.w / 2);
    y1 = Math.max(y1, n.y + n.h / 2);
  }
  if (!Number.isFinite(x0)) return null;
  return { x: x0 - pad, y: y0 - pad, w: x1 - x0 + 2 * pad, h: y1 - y0 + 2 * pad };
}

/**
 * Plans the whole scene: which nodes show when, where the camera looks, which nodes are in focus.
 * board: { w, h } in video pixels; unit: video pixels per 1080p pixel.
 * Returns { times, states: [{ at, cam:{cx,cy,s}, focus:Set|null, ring:ids|null, minFont, overview }], reveal: Map(id -> s) }
 */
export function planSketch(scene, layout, board, unit = 1, flow = {}) {
  const p = scene.props;
  const steps = p.steps ?? [];
  const times = stepTimes(scene);
  const byId = new Map(layout.nodes.map((n) => [n.id, n]));
  const mind = scene.type === 'MindMapScene';
  const maxFontPx = (mind ? 76 : 64) * unit;
  const camFor = (box, fill, nodes) => {
    const s0 = Math.min((board.w * fill) / box.w, (board.h * fill) / box.h);
    const biggest = Math.max(...nodes.map((n) => n.fontSize ?? layout.fontSize ?? 20));
    const s = Math.min(s0, maxFontPx / biggest, 3.2);
    return { cx: r1(box.x + box.w / 2), cy: r1(box.y + box.h / 2), s: Math.round(s * 1000) / 1000 };
  };
  const all = layout.nodes;
  const overviewBox = { ...layout.bounds, x: layout.bounds.x - 30, y: layout.bounds.y - 30, w: layout.bounds.w + 60, h: layout.bounds.h + 60 };
  const overview = { cam: camFor(overviewBox, 0.94, all), focus: null, ring: null, overview: true };
  overview.minFont = Math.min(...all.map((n) => n.fontSize ?? 20)) * overview.cam.s;
  const reveal = new Map();
  const states = [];
  // Nodes already drawn by the board scene this one continues: on the board from the first frame.
  for (const id of flow.carried ?? []) if (byId.has(id)) reveal.set(id, CARRIED);
  // Camera deep inside one node, its color filling the board: the way into and out of a detail.
  const portal = (id) => {
    const n = byId.get(id);
    const s = Math.min(9, Math.max(board.w / n.w, board.h / n.h) * 1.25);
    return { cam: { cx: r1(n.x), cy: r1(n.y), s: Math.round(s * 1000) / 1000 }, focus: new Set([id]), ring: null, overview: false, portal: true, minFont: (n.fontSize ?? 20) * s };
  };
  // The node with its children on the board: where the camera lands when it comes back from a detail.
  const nodeView = (id) => {
    const n = byId.get(id);
    const ids = [id, ...(mind ? (n.children ?? []).filter((c) => reveal.has(c)) : [])];
    const nodes = ids.map((x) => byId.get(x));
    const cam = camFor(boxOf(layout, ids, 40), mind ? 0.86 : 0.8, nodes);
    return { cam, focus: new Set(ids), ring: [id], overview: false, minFont: (n.fontSize ?? 20) * cam.s };
  };
  const enter = flow.enter && byId.has(flow.enter) ? flow.enter : null;
  if (enter) {
    if (!reveal.has(enter)) reveal.set(enter, CARRIED);
    states.push({ at: 0, ...portal(enter) });
    states.push({ at: 0.15, ...nodeView(enter) });
    if (!steps.length) states.push({ at: Math.min(2.4, Math.max(1.4, scene.duration - 1.5)), ...overview });
  }
  if (mind) {
    const root = layout.nodes.find((n) => !n.parent) ?? layout.nodes[0];
    if (!reveal.has(root.id)) reveal.set(root.id, 0.2);
    const carried = [...reveal.keys()];
    if (!enter) {
      if (carried.length > 1) {
        // continuing a mind map: start where the board was left, everything drawn so far in view
        const nodes = carried.map((id) => byId.get(id));
        states.push({ at: 0, cam: camFor(boxOf(layout, carried, 50), 0.9, nodes), focus: null, ring: null, overview: false, minFont: Math.min(...nodes.map((n) => n.fontSize ?? 20)) * camFor(boxOf(layout, carried, 50), 0.9, nodes).s });
      } else {
        const box = boxOf(layout, [root.id], 60);
        states.push({ at: 0, cam: camFor(box, 0.7, [root]), focus: null, ring: null, overview: false, minFont: root.fontSize * camFor(box, 0.7, [root]).s });
      }
    }
  } else {
    if ((p.reveal ?? 'all') === 'all') {
      // draw the whole graph at the start, left to right (or top to bottom)
      const wide = layout.bounds.w >= layout.bounds.h;
      const order = [...all].sort((a, b) => (wide ? a.x - b.x || a.y - b.y : a.y - b.y || a.x - b.x));
      const first = times.length ? times[0] : scene.duration;
      const span = Math.max(0.12, Math.min(0.45, (Math.max(1.2, first) - 0.5) / Math.max(1, order.length)));
      order.forEach((n, i) => reveal.set(n.id, r2(0.25 + i * span)));
    }
    if (!enter) states.push({ at: 0, ...overview });
  }
  // Coming back from a detail, the pull-back to the node plays first; steps wait for it.
  let floor = enter ? r2(0.15 + MOVE + 0.2) : 0;
  steps.forEach((st, i) => {
    const at = enter ? r2(Math.max(times[i], floor)) : times[i];
    if (enter) floor = r2(at + 0.6);
    const ids = focusList(st.focus);
    const extra = st.reveal === 'all' ? all.map((n) => n.id) : st.reveal ?? [];
    if (!ids) {
      for (const n of all) if (!reveal.has(n.id)) reveal.set(n.id, r2(at + 0.4));
      states.push({ at, ...overview });
      return;
    }
    const focus = new Set(ids.filter((id) => byId.has(id)));
    const ring = [...focus];
    if (!focus.size) {
      // unknown ids (the lint reports them): keep the whole board in view
      states.push({ at, ...overview });
      return;
    }
    if (mind) {
      // opening a node shows its children
      let k = 0;
      for (const id of ids) {
        const n = byId.get(id);
        if (!n) continue;
        if (!reveal.has(id)) reveal.set(id, r2(at + 0.3));
        for (const c of n.children ?? []) {
          focus.add(c);
          if (!reveal.has(c)) reveal.set(c, r2(at + 0.65 + 0.16 * k++));
        }
      }
    } else for (const id of focus) if (!reveal.has(id)) reveal.set(id, r2(at + 0.35));
    for (const id of extra) if (byId.has(id) && !reveal.has(id)) reveal.set(id, r2(at + 0.45));
    const nodes = [...focus].map((id) => byId.get(id));
    const box = boxOf(layout, [...focus], 40);
    const cam = camFor(box, mind ? 0.86 : 0.8, nodes);
    const ringNodes = ring.map((id) => byId.get(id));
    states.push({ at, cam, focus, ring, overview: false, minFont: Math.min(...ringNodes.map((n) => n.fontSize ?? layout.fontSize ?? 20)) * cam.s });
  });
  // Leaving for a detail: the camera dives into the node until its color fills the board.
  const exit = flow.exit && byId.has(flow.exit) ? flow.exit : null;
  if (exit) {
    if (!reveal.has(exit)) reveal.set(exit, r2(Math.max(0, scene.duration - 1.6)));
    const at = r2(Math.min(scene.duration - 0.35, Math.max(states.at(-1).at + 0.4, scene.duration - PORTAL_OUT)));
    states.push({ at, ...portal(exit) });
  }
  // anything never revealed by a step (mind map) stays hidden; graph nodes with reveal "steps" too
  return { times, states, reveal };
}

/** reveal time of a node carried over from the board scene before: drawn from the first frame */
export const CARRIED = -1;
/** seconds before the end of a board scene when the camera starts diving into a node */
export const PORTAL_OUT = 1.1;
/** seconds the node color takes to cover (or uncover) the frame at a dive */
export const PORTAL_FADE = 0.45;

/** The scene whose props hold the board a sketch scene draws (follows props.continues). */
export function boardRoot(scene, spec) {
  const byId = new Map((spec.scenes ?? []).map((s) => [s.id, s]));
  let s = scene;
  const seen = new Set([s.id]);
  while (s.props?.continues) {
    const next = byId.get(s.props.continues);
    if (!next || !SKETCH_SCENES.has(next.type) || seen.has(next.id)) break;
    seen.add(next.id);
    s = next;
  }
  return s;
}

/** Board root id of a scene's detailOf target, or null. */
function detailRoot(scene, spec) {
  if (!scene?.detailOf) return null;
  const target = (spec.scenes ?? []).find((s) => s.id === scene.detailOf.scene);
  return target && SKETCH_SCENES.has(target.type) ? boardRoot(target, spec).id : null;
}

/**
 * How a board scene links to the scenes around it:
 * - exit: node the camera dives into at the end (the next scene is a detail of it, detailOf);
 * - enter: node the camera comes back out of (this scene continues the board right after a detail of it);
 * - carried: nodes already drawn by the board scene this one continues.
 * Also for any scene, detailIn / detailOut: the node color to fade from at the start or into at the end.
 */
export function sketchFlow(spec, index, opts = {}) {
  const scenes = spec.scenes ?? [];
  const scene = scenes[index];
  const prev = scenes[index - 1];
  const next = scenes[index + 1];
  const out = { carried: null, enter: null, exit: null, detailIn: null, detailOut: null };
  if (!scene) return out;
  if (SKETCH_SCENES.has(scene.type)) {
    const root = boardRoot(scene, spec).id;
    if (next && detailRoot(next, spec) === root) out.exit = next.detailOf.node;
    if (scene.props.continues && prev && detailRoot(prev, spec) === root) out.enter = prev.detailOf.node;
    if (scene.props.continues) {
      const from = scenes.findIndex((s) => s.id === scene.props.continues);
      if (from >= 0 && from < index) {
        try {
          const plan = planBoardScene(spec, from, opts);
          out.carried = new Set(plan.reveal.keys());
        } catch {
          out.carried = null;
        }
      }
    }
  }
  if (scene.detailOf) {
    const root = detailRoot(scene, spec);
    if (root) {
      const before = prev && (SKETCH_SCENES.has(prev.type) && boardRoot(prev, spec).id === root);
      if (before) out.detailIn = { board: root, node: scene.detailOf.node };
      const back = next && SKETCH_SCENES.has(next.type) && next.props.continues && boardRoot(next, spec).id === root;
      if (back) out.detailOut = { board: root, node: scene.detailOf.node };
    }
  }
  return out;
}

/** Full camera plan of the board scene at index, with its links to the scenes around it. */
export function planBoardScene(spec, index, opts = {}) {
  const scene = spec.scenes[index];
  const layout = layoutFor(scene, spec, opts);
  const frame = opts.frame ?? frameLayout(opts.format ?? spec.format, opts.kit);
  const b = boardRect(frame, Boolean(scene.props.title));
  return planSketch(scene, layout, b, frame.unit, sketchFlow(spec, index, { ...opts, frame }));
}

/** When each edge appears: once both ends are on the board. */
export function edgeTimes(layout, reveal) {
  const out = new Map();
  for (const e of layout.edges) {
    const a = reveal.get(e.from);
    const b = reveal.get(e.to);
    if (a === undefined || b === undefined) continue;
    out.set(e.id, r2(Math.max(a, b) - 0.15));
  }
  return out;
}

/** Reads the layout of a sketch scene for the lint, the QA and the render. */
export function layoutFor(scene, spec, { kit, runDir }) {
  const assets = new Map((spec.assets ?? []).map((a) => [a.id, a]));
  return sceneLayout(boardRoot(scene, spec), { kit, assetFile: (id) => (assets.get(id) && runDir ? path.join(runDir, assets.get(id).path) : null) });
}

/** Moments a QA frame is worth taking: once the camera settles on each step. */
export function sketchFrameTimes(scene, spec, opts) {
  let plan;
  try {
    const index = spec.scenes.indexOf(scene);
    plan = planBoardScene(spec, index >= 0 ? index : spec.scenes.findIndex((s) => s.id === scene.id), opts);
  } catch {
    return null;
  }
  // frames once the camera settles on each step; the dives into a node (portal) are not worth a frame
  const states = plan.states;
  const marks = states.map((s, i) => {
    const next = states[i + 1]?.at ?? scene.duration;
    return s.portal ? null : Math.min(next - 0.15, s.at + FLY + 0.6);
  });
  const real = states.filter((s) => !s.portal);
  return marks
    .filter((t, i) => t !== null && (i > 0 || real.length === 1 || (states[1]?.at ?? scene.duration) > 2))
    .map((t) => r2(Math.max(0.3, t)));
}

export function readLayoutFile(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}
