/**
 * Hand-drawn board shared by MindMapScene and GraphScene: strokes made with roughjs (the library
 * Excalidraw uses), the Virgil font, a camera that pans and zooms between steps, nodes drawn as
 * they are revealed, the rest dimmed while the narration talks about one part.
 */
import { esc, sceneTitle } from './common.mjs';
import { FLY, MOVE, boardRect, edgeTimes, handWidths, planSketch } from '../lib/sketch.mjs';

const PALETTES = {
  light: {
    board: '#ffffff', ink: '#1e1e1e', muted: '#868e96', ring: '#e03131', labelBg: '#ffffff',
    fill: { blue: '#a5d8ff', green: '#b2f2bb', orange: '#ffd8a8', violet: '#d0bfff', red: '#ffc9c9', cyan: '#99e9f2', yellow: '#ffec99', pink: '#fcc2d7', gray: '#e9ecef' },
    strong: { blue: '#1971c2', green: '#2f9e44', orange: '#e8590c', violet: '#6741d9', red: '#e03131', cyan: '#0c8599', yellow: '#f08c00', pink: '#c2255c', gray: '#495057' },
  },
  dark: {
    board: '#121212', ink: '#e9ecef', muted: '#adb5bd', ring: '#ff8787', labelBg: '#121212',
    fill: { blue: '#1864ab', green: '#2b8a3e', orange: '#d9480f', violet: '#5f3dc4', red: '#c92a2a', cyan: '#0b7285', yellow: '#e67700', pink: '#a61e4d', gray: '#343a40' },
    strong: { blue: '#74c0fc', green: '#8ce99a', orange: '#ffa94d', violet: '#b197fc', red: '#ff8787', cyan: '#66d9e8', yellow: '#ffd43b', pink: '#faa2c1', gray: '#ced4da' },
  },
};

const GRAPH_COLORS = { diamond: 'yellow', cylinder: 'green', circle: 'violet', ellipse: 'violet', stadium: 'cyan', hexagon: 'orange' };

/** Fill color of a node on a light or dark board: the color a dive into that node fades through. */
export function nodeFill(node, board = 'light') {
  const pal = PALETTES[board] ?? PALETTES.light;
  return pal.fill[node?.color ?? GRAPH_COLORS[node?.shape] ?? 'blue'] ?? pal.fill.blue;
}

function hash(s) {
  let h = 2166136261;
  for (const ch of String(s)) h = Math.imul(h ^ ch.codePointAt(0), 16777619);
  return Math.abs(h) % 2147483646 + 1;
}

// shorter path data: 1 decimal is plenty at these sizes
const slim = (d) => d.replace(/-?\d+\.\d+(e-?\d+)?/g, (n) => String(Math.round(Number(n) * 10) / 10));

function roundedRect(x, y, w, h, r) {
  return `M${x + r} ${y} L${x + w - r} ${y} Q${x + w} ${y} ${x + w} ${y + r} L${x + w} ${y + h - r} Q${x + w} ${y + h} ${x + w - r} ${y + h} L${x + r} ${y + h} Q${x} ${y + h} ${x} ${y + h - r} L${x} ${y + r} Q${x} ${y} ${x + r} ${y} Z`;
}

function shapeDrawables(gen, n, opts) {
  const x0 = n.x - n.w / 2;
  const y0 = n.y - n.h / 2;
  switch (n.shape) {
    case 'ellipse':
    case 'circle':
    case 'doublecircle':
      return [gen.ellipse(n.x, n.y, n.w, n.h, opts)];
    case 'bang':
    case 'cloud':
      return [gen.ellipse(n.x, n.y, n.w, n.h, { ...opts, roughness: 2.4, bowing: 2 })];
    case 'diamond':
      return [gen.polygon([[n.x, y0], [x0 + n.w, n.y], [n.x, y0 + n.h], [x0, n.y]], opts)];
    case 'hexagon': {
      const k = Math.min(n.w * 0.2, n.h / 2);
      return [gen.polygon([[x0 + k, y0], [x0 + n.w - k, y0], [x0 + n.w, n.y], [x0 + n.w - k, y0 + n.h], [x0 + k, y0 + n.h], [x0, n.y]], opts)];
    }
    case 'round':
      return [gen.path(roundedRect(x0, y0, n.w, n.h, Math.min(18, n.h / 3)), opts)];
    case 'stadium':
      return [gen.path(roundedRect(x0, y0, n.w, n.h, n.h / 2), opts)];
    case 'cylinder': {
      const ry = Math.min(14, n.h / 6);
      const side = `M${x0} ${y0 + ry} L${x0} ${y0 + n.h - ry} A${n.w / 2} ${ry} 0 0 0 ${x0 + n.w} ${y0 + n.h - ry} L${x0 + n.w} ${y0 + ry}`;
      return [gen.path(`${side} A${n.w / 2} ${ry} 0 0 0 ${x0} ${y0 + ry} Z`, opts), gen.ellipse(n.x, y0 + ry, n.w, ry * 2, { ...opts, fill: undefined })];
    }
    default:
      return [gen.rectangle(x0, y0, n.w, n.h, opts)];
  }
}

/** Splits roughjs paths into strokes (drawn on) and fills (faded in). */
function toSvg(gen, drawables, { stroke, width }) {
  const fills = [];
  const strokes = [];
  for (const d of drawables) {
    for (const p of gen.toPaths(d)) {
      const isFill = p.stroke !== stroke || (p.fill && p.fill !== 'none');
      const el = `<path d="${slim(p.d)}" fill="${p.fill && p.fill !== 'none' ? p.fill : 'none'}" stroke="${p.stroke}" stroke-width="${p.strokeWidth ?? width}" stroke-linecap="round" stroke-linejoin="round"`;
      (isFill ? fills : strokes).push(el);
    }
  }
  return { fills, strokes };
}

function textSvg(lines, x, y, size, color, table, family) {
  const lh = size * 1.25;
  const base = ((table.ascent ?? 0.89) - (table.descent ?? 0.37)) / 2 * size;
  const y0 = y - ((lines.length - 1) * lh) / 2 + base;
  const spans = lines.map((l, i) => `<tspan x="${x.toFixed(1)}" y="${(y0 + i * lh).toFixed(1)}">${esc(l)}</tspan>`).join('');
  return `<text font-family="${family}" font-size="${size}" fill="${color}" text-anchor="middle">${spans}</text>`;
}

// HyperFrames seeks animations on HTML elements relative to their clip, but animations on SVG
// elements with the composition's global time: every delay inside the SVG adds the clip start.
let OFFSET = 0;
const t2 = (x) => (Math.max(0, x) + OFFSET).toFixed(2);
// a node carried over from the board scene before (reveal time below 0) is on the board from the first frame
const draw = (at, dur = 0.55) => (at < 0 ? '' : `stroke-dasharray:1;animation:sk-draw ${dur}s cubic-bezier(.3,.1,.3,1) ${t2(at)}s both`);
const fade = (at, dur = 0.35) => (at < 0 ? '' : `animation:aav-fade ${dur}s ease-out ${t2(at)}s both`);

/**
 * When the camera moves to each state: { start, end, far } per state index (null when it does not move).
 * A move never starts before the previous one ends; a far jump flies out and back in (FLY).
 */
export function cameraMoves(states, duration, bw) {
  const moves = states.map(() => null);
  let last = 0;
  for (let i = 1; i < states.length; i++) {
    const a = states[i - 1].cam;
    const b = states[i].cam;
    if (a.cx === b.cx && a.cy === b.cy && a.s === b.s) continue;
    const start = Math.max(last, states[i].at);
    const lowS = Math.min(a.s, b.s);
    const far = Math.hypot(a.cx - b.cx, a.cy - b.cy) * lowS > bw * 0.45;
    const dur = Math.min(far ? FLY : MOVE, Math.max(0.3, (states[i + 1]?.at ?? duration) - start - 0.2));
    moves[i] = { start, end: start + dur, far, lowS };
    last = start + dur;
  }
  return moves;
}

/** Camera keyframes: ease between framings, flying out and back in when the jump is far. */
function cameraCss(name, duration, states, bw, bh) {
  const tf = (c) => `transform:translate(${(bw / 2).toFixed(1)}px,${(bh / 2).toFixed(1)}px) scale(${c.s}) translate(${(-c.cx).toFixed(1)}px,${(-c.cy).toFixed(1)}px)`;
  const ease = 'animation-timing-function:cubic-bezier(.65,0,.35,1)';
  const pct = (t) => Math.min(100, Math.max(0, (t / duration) * 100)).toFixed(3);
  const frames = [`0%{${tf(states[0].cam)};${ease}}`];
  cameraMoves(states, duration, bw).forEach((m, i) => {
    if (!m) return;
    const a = states[i - 1].cam;
    const b = states[i].cam;
    frames.push(`${pct(m.start)}%{${tf(a)};${ease}}`);
    if (m.far) {
      const mid = { cx: (a.cx + b.cx) / 2, cy: (a.cy + b.cy) / 2, s: Math.round(m.lowS * 0.72 * 1000) / 1000 };
      frames.push(`${pct((m.start + m.end) / 2)}%{${tf(mid)};${ease}}`);
    }
    frames.push(`${pct(m.end)}%{${tf(b)};${ease}}`);
  });
  frames.push(`100%{${tf(states.at(-1).cam)}}`);
  return `@keyframes ${name}{${frames.join('')}}`;
}

/** Opacity over the scene for one element (1 = in focus or no focus, low = dimmed). */
function dimCss(name, duration, levels, times) {
  if (levels.every((v) => v === levels[0]) && levels[0] === 1) return null;
  const pct = (t) => Math.min(100, Math.max(0, (t / duration) * 100)).toFixed(3);
  const frames = [`0%{opacity:${levels[0]}}`];
  for (let i = 1; i < levels.length; i++) {
    if (levels[i] === levels[i - 1]) continue;
    frames.push(`${pct(times[i])}%{opacity:${levels[i - 1]}}`, `${pct(times[i] + 0.5)}%{opacity:${levels[i]}}`);
  }
  frames.push(`100%{opacity:${levels.at(-1)}}`);
  return `@keyframes ${name}{${frames.join('')}}`;
}

export function renderBoard(scene, ctx, layout) {
  const p = scene.props;
  OFFSET = ctx.start ?? 0;
  const rough = ctx.rough;
  const gen = rough.generator();
  const pal = PALETTES[p.board ?? ctx.boardTheme ?? 'light'] ?? PALETTES.light;
  const table = handWidths(ctx.kit);
  const family = ctx.handFont ?? 'Virgil';
  const frame = { area: ctx.area, unit: ctx.unit };
  const board = boardRect(frame, Boolean(p.title));
  const plan = planSketch(scene, layout, board, ctx.unit, ctx.sketchFlow ?? {});
  const { states, reveal } = plan;
  const times = states.map((s) => s.at);
  const eTimes = edgeTimes(layout, reveal);
  const cls = ctx.cls;
  const css = [];
  const mind = scene.type === 'MindMapScene';
  const inFocus = (st, ids) => !st.focus || ids.every((id) => st.focus.has(id));
  const level = (ids) => states.map((st) => (inFocus(st, ids) ? 1 : 0.28));

  const parts = [];
  // groups (subgraphs): appear with their first node
  for (const [gi, g] of (layout.groups ?? []).entries()) {
    const ts = (g.nodes ?? []).map((id) => reveal.get(id)).filter((x) => x !== undefined);
    if (!ts.length) continue;
    const at = Math.max(0, Math.min(...ts) - 0.2);
    const { strokes } = toSvg(gen, [gen.rectangle(g.x, g.y, g.w, g.h, { seed: hash(`g${g.id}`), roughness: 0.8, stroke: pal.muted, strokeWidth: 1.6, strokeLineDash: [10, 8] })], { stroke: pal.muted, width: 1.6 });
    const label = g.label ? `<text x="${(g.x + 14).toFixed(1)}" y="${(g.y + 26).toFixed(1)}" font-family="${family}" font-size="18" fill="${pal.muted}">${esc(g.label)}</text>` : '';
    parts.push(`<g data-g="${esc(g.id)}"${g.label ? ` data-sk-box="${[g.x + g.w / 2, g.y + g.h / 2, g.w, g.h].map((v) => +v.toFixed(1)).join(',')}" data-sk-shape="group"` : ''} style="${fade(Math.min(...ts) < 0 ? -1 : at, 0.5)}">${strokes.map((s) => `${s}/>`).join('')}${label}</g>`);
    void gi;
  }
  // edges
  for (const [ei, e] of layout.edges.entries()) {
    const at = eTimes.get(e.id);
    if (at === undefined) continue;
    const color = mind ? pal.strong[e.color] ?? pal.ink : pal.ink;
    const width = e.stroke === 'thick' ? 3.4 : mind ? 2.6 : 2;
    const seed = hash(`e${e.id}`);
    const dotted = e.stroke === 'dotted';
    const base = { seed, roughness: 1, bowing: 0.8, stroke: color, strokeWidth: width, ...(dotted ? { strokeLineDash: [6, 7] } : {}) };
    const line = gen.toPaths(gen.curve(e.points, base)).map((x) => `<path d="${slim(x.d)}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round"${dotted ? ` style="${fade(at + 0.1, 0.5)}"` : ` pathLength="1" style="${draw(at, 0.6)}"`}/>`);
    const heads = [];
    const arrow = (tip, from) => {
      const ang = Math.atan2(tip[1] - from[1], tip[0] - from[0]);
      const L = 16;
      const wing = (d) => [tip[0] - L * Math.cos(ang + d), tip[1] - L * Math.sin(ang + d)];
      for (const d of [0.45, -0.45]) heads.push(...gen.toPaths(gen.line(tip[0], tip[1], ...wing(d), { ...base, strokeLineDash: undefined, seed: seed + heads.length + 1 })));
    };
    const pts = e.points;
    if (e.arrowEnd) arrow(pts.at(-1), pts[Math.max(0, pts.length - 3)]);
    if (e.arrowStart) arrow(pts[0], pts[Math.min(pts.length - 1, 2)]);
    const headSvg = heads.map((x) => `<path d="${slim(x.d)}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" style="${fade(at + 0.5, 0.2)}"/>`).join('');
    let lab = '';
    if (e.label && e.labelAt) {
      const size = e.labelSize ?? 18;
      const lines = String(e.label).split(/<br\s*\/?>|\n/i);
      const lw = Math.max(...lines.map((l) => [...l].reduce((s, ch) => s + (table.widths[ch] ?? table.fallback ?? 0.6), 0))) * size + 12;
      const lh = lines.length * size * 1.25 + 6;
      lab = `<g style="${fade(at + 0.45, 0.3)}"><rect x="${(e.labelAt[0] - lw / 2).toFixed(1)}" y="${(e.labelAt[1] - lh / 2).toFixed(1)}" width="${lw.toFixed(1)}" height="${lh.toFixed(1)}" fill="${pal.labelBg}" opacity="0.92"/>${textSvg(lines, e.labelAt[0], e.labelAt[1], size, pal.muted, table, family)}</g>`;
    }
    const dim = dimCss(`${cls}-e${ei}`, scene.duration, level([e.from, e.to]), times);
    if (dim) css.push(dim);
    const meta = lab ? ` data-sk-from="${esc(e.from)}" data-sk-to="${esc(e.to)}" data-sk-at="${+at.toFixed(2)}"` : '';
    parts.push(`<g data-e="${esc(e.id)}"${meta}${dim ? ` style="animation:${cls}-e${ei} ${scene.duration}s linear ${t2(0)}s both"` : ''}>${line.join('')}${headSvg}${lab}</g>`);
  }
  // nodes
  for (const [ni, n] of layout.nodes.entries()) {
    const at = reveal.get(n.id);
    if (at === undefined) continue;
    const colorName = n.color ?? GRAPH_COLORS[n.shape] ?? 'blue';
    const fill = pal.fill[colorName] ?? pal.fill.blue;
    const opts = { seed: hash(`n${n.id}`), roughness: 1, bowing: 1, stroke: pal.ink, strokeWidth: mind && n.depth === 0 ? 2.6 : 2, fill, fillStyle: 'hachure', hachureGap: 7, fillWeight: 1.6, hachureAngle: -41 };
    const { fills, strokes } = toSvg(gen, shapeDrawables(gen, n, opts), { stroke: pal.ink, width: opts.strokeWidth });
    const size = n.fontSize ?? layout.fontSize ?? 20;
    const body = [
      ...fills.map((f) => `${f} style="${fade(at + 0.3, 0.45)}"/>`),
      ...strokes.map((s) => `${s} pathLength="1" style="${draw(at, 0.5)}"/>`),
      `<g style="${fade(at + 0.25, 0.35)}">${textSvg(n.lines ?? [n.label], n.x, n.y, size, pal.ink, table, family)}</g>`,
    ].join('');
    const dim = dimCss(`${cls}-n${ni}`, scene.duration, level([n.id]), times);
    if (dim) css.push(dim);
    const meta = ` data-sk-box="${[n.x, n.y, n.w, n.h].map((v) => +v.toFixed(1)).join(',')}" data-sk-shape="${esc(n.shape ?? 'rect')}" data-sk-at="${+at.toFixed(2)}"`;
    parts.push(`<g data-n="${esc(n.id)}"${meta}${dim ? ` style="animation:${cls}-n${ni} ${scene.duration}s linear ${t2(0)}s both"` : ''}>${body}</g>`);
  }
  // rings around what the narration is talking about
  const moves = cameraMoves(states, scene.duration, board.w);
  const byId = new Map(layout.nodes.map((n) => [n.id, n]));
  states.forEach((st, i) => {
    if (!st.ring?.length) return;
    const ns = st.ring.map((id) => byId.get(id)).filter(Boolean);
    const x0 = Math.min(...ns.map((n) => n.x - n.w / 2));
    const x1 = Math.max(...ns.map((n) => n.x + n.w / 2));
    const y0 = Math.min(...ns.map((n) => n.y - n.h / 2));
    const y1 = Math.max(...ns.map((n) => n.y + n.h / 2));
    const w = x1 - x0;
    const h = y1 - y0;
    const ring = gen.ellipse((x0 + x1) / 2, (y0 + y1) / 2, w * 1.14 + 44, h * 1.3 + 36, { seed: hash(`r${i}${st.ring.join()}`), roughness: 1.4, bowing: 1.5, stroke: pal.ring, strokeWidth: 3 });
    // the ring draws once the camera has settled on its framing: a ring drawn while the board pans or
    // zooms under it reads as loose arcs that flicker
    const end = states[i + 1]?.at;
    const settled = (moves[i]?.end ?? st.at) + 0.1;
    const start = Math.max(st.at + 0.3, settled);
    if (end !== undefined && start > end - 0.4) return;
    const anim = [`sk-draw .55s cubic-bezier(.3,.1,.3,1) ${t2(start)}s both`];
    if (end !== undefined) anim.push(`sk-out .3s ease-in ${t2(end)}s forwards`);
    for (const x of gen.toPaths(ring)) parts.push(`<path d="${slim(x.d)}" fill="none" stroke="${pal.ring}" stroke-width="3" stroke-linecap="round" pathLength="1" style="stroke-dasharray:1;animation:${anim.join(',')}"/>`);
  });

  // Where the camera rests at each step and what is in focus there, for the QA text-fit check
  // (not the dive into a node, where the node is meant to fill the frame).
  const checkStates = states.filter((st) => !st.portal).map((st) => ({ at: +st.at.toFixed(2), s: st.cam.s, cx: +st.cam.cx.toFixed(1), cy: +st.cam.cy.toFixed(1), bw: +board.w.toFixed(1), bh: +board.h.toFixed(1), focus: st.focus ? [...st.focus] : null }));
  css.push(cameraCss(`${cls}-cam`, scene.duration, states, board.w, board.h));
  css.push(`.${cls} .sk-board{position:absolute;left:${board.x.toFixed(1)}px;top:${board.y.toFixed(1)}px;width:${board.w.toFixed(1)}px;height:${board.h.toFixed(1)}px;border-radius:${ctx.u(22)};background:${pal.board};overflow:hidden;box-shadow:0 ${ctx.u(20)} ${ctx.u(60)} rgba(0,0,0,0.35)}
.${cls} .sk-board .sk-cam{position:absolute;left:0;top:0}
.${cls} .sk-board svg{position:absolute;left:0;top:0;overflow:visible}
@keyframes sk-draw{from{stroke-dashoffset:1}to{stroke-dashoffset:0}}
@keyframes sk-out{from{opacity:1}to{opacity:0}}`);
  // The camera moves an HTML layer around the SVG, not a group inside it: HyperFrames seeks animations on
  // HTML elements per clip on every frame, while a camera on an SVG group could show the position of an
  // earlier frame on some machines (the board jumped back and forth during a pan or a zoom).
  const svg = `<div class="sk-cam" data-sk-states="${esc(JSON.stringify(checkStates))}" style="width:${board.w.toFixed(1)}px;height:${board.h.toFixed(1)}px;transform-origin:0 0;animation:${cls}-cam ${scene.duration}s linear 0s both"><svg width="${board.w.toFixed(1)}" height="${board.h.toFixed(1)}" viewBox="0 0 ${board.w.toFixed(1)} ${board.h.toFixed(1)}" overflow="visible">${parts.join('\n')}</svg></div>`;
  return {
    html: `${sceneTitle(p.title, ctx)}<div class="sk-board" style="animation:aav-fade .4s ease-out 0s both">${svg}</div>`,
    css: css.join('\n'),
  };
}
