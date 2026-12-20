import { anim, esc, textNoBreak } from './common.mjs';
import { nodeTimes } from '../lib/timing.mjs';

export function render(scene, ctx) {
  const p = scene.props;
  const nodes = p.nodes;
  const times = nodeTimes(scene);
  const n = nodes.length;
  const { area, unit } = ctx;
  const titleH = p.title ? 120 * unit : 0;
  const top = area.y + titleH;
  const h = area.h - titleH;
  const row = !ctx.vertical && ctx.W / ctx.H > 1.2 ? true : !ctx.vertical && n <= 3;
  const gap = (row ? (n > 4 ? 100 : 150) : 64) * unit;
  let boxes;
  if (row) {
    const w = (area.w - gap * (n - 1)) / n;
    const bh = Math.min(240 * unit, h * 0.6);
    boxes = nodes.map((_, i) => ({ x: area.x + i * (w + gap), y: top + (h - bh) / 2 - 20 * unit, w, h: bh }));
  } else {
    const w = Math.min(area.w, 820 * unit);
    const bh = Math.min(180 * unit, (h - gap * (n - 1)) / n);
    const total = n * bh + (n - 1) * gap;
    boxes = nodes.map((_, i) => ({ x: area.x + (area.w - w) / 2, y: top + (h - total) / 2 + i * (bh + gap), w, h: bh }));
  }
  const fit = fitNodeText(nodes, Math.min(...boxes.map((b) => b.w)), unit);
  const idx = new Map(nodes.map((nd, i) => [nd.id, i]));
  const tone = { default: 'var(--muted)', accent: 'var(--accent)', good: 'var(--good)', bad: 'var(--bad)' };
  const nodeHtml = nodes
    .map((nd, i) => {
      const b = boxes[i];
      return `<div class="aav-node" style="left:${b.x.toFixed(1)}px;top:${b.y.toFixed(1)}px;width:${b.w.toFixed(1)}px;height:${b.h.toFixed(1)}px;border-color:${tone[nd.tone ?? 'default']};${anim('aav-pop', times[i], 0.5)}">
  <div class="aav-node-label">${esc(nd.label)}</div>${nd.sub ? `<div class="aav-node-sub">${breakable(nd.sub)}</div>` : ''}</div>`;
    })
    .join('\n');
  const edges = (p.edges ?? [])
    .map((e) => {
      const a = idx.get(e.from);
      const b = idx.get(e.to);
      if (a === undefined || b === undefined) return '';
      const A = boxes[a];
      const B = boxes[b];
      const at = Math.max(times[a], times[b]) + 0.3;
      let d;
      let lx;
      let ly;
      if (row) {
        const forward = A.x < B.x;
        const x1 = forward ? A.x + A.w : A.x;
        const x2 = forward ? B.x : B.x + B.w;
        const y = A.y + A.h / 2;
        if (Math.abs(a - b) === 1) {
          d = `M${x1 + 8 * unit},${y} L${x2 - 14 * unit},${y}`;
          lx = (x1 + x2) / 2;
          ly = y - 20 * unit;
        } else {
          const ax = A.x + A.w / 2;
          const bx = B.x + B.w / 2;
          const cy = A.y - 110 * unit;
          d = `M${ax},${A.y - 6 * unit} Q${(ax + bx) / 2},${cy} ${bx},${B.y - 14 * unit}`;
          lx = (ax + bx) / 2;
          ly = cy + 30 * unit;
        }
      } else {
        const forward = A.y < B.y;
        const y1 = forward ? A.y + A.h : A.y;
        const y2 = forward ? B.y : B.y + B.h;
        const x = A.x + A.w / 2;
        d = `M${x},${y1 + 6 * unit} L${x},${y2 - 12 * unit}`;
        lx = x + 24 * unit;
        ly = (y1 + y2) / 2 + 8 * unit;
      }
      const label = e.label
        ? `<text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="${row ? 'middle' : 'start'}" class="aav-edge-label">${esc(e.label)}</text>`
        : '';
      return `<g style="${anim('aav-fade', at, 0.5)}"><path d="${d}" class="aav-edge" marker-end="url(#${ctx.cls}-arrow)"/>${label}</g>`;
    })
    .join('\n');
  const svg = `<svg class="aav-edges" width="${ctx.W}" height="${ctx.H}" viewBox="0 0 ${ctx.W} ${ctx.H}"><defs><marker id="${ctx.cls}-arrow" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="${(10 * unit).toFixed(1)}" markerHeight="${(10 * unit).toFixed(1)}" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="var(--muted)"/></marker></defs>${edges}</svg>`;
  return {
    html: `${p.title ? `<h2 class="aav-h" style="${anim('aav-rise', 0.05)}">${textNoBreak(p.title)}</h2>` : ''}${svg}${nodeHtml}`,
    css: `.${ctx.cls} .aav-node-label{font-size:${fit.label.toFixed(1)}px}
.${ctx.cls} .aav-node-sub{font-size:${fit.sub.toFixed(1)}px}`,
  };
}

// Average advance of the node fonts, in em: Inter bold stays under 0.58 for ordinary words,
// JetBrains Mono is exactly 0.6. QA (text-fit) measures the real text afterwards.
const LABEL_EM = 0.58;
const MONO_EM = 0.6;

/**
 * Pieces of a file name or path that may sit on separate lines: before a dot ("video" / ".spec" / ".json"),
 * after a slash or a hyphen, after an underscore. A word is never cut anywhere else.
 */
export function segments(word) {
  return word.split(/(?<=[^/\s]\/)(?=.)|(?<=\w-)(?=\w)|(?<=\w_)(?=\w)|(?<=\w)(?=\.\w)/);
}

function breakable(text) {
  return text
    .split(/(\s+)/)
    .map((w) => (/^\s+$/.test(w) ? w : segments(w).map((s) => `<span class="aav-nb">${esc(s)}</span>`).join('<wbr>')))
    .join('');
}

/**
 * One font size for every label and one for every sub-line of the scene, so that the longest word fits
 * the narrowest box. A sub-line (mono) keeps whole words when they fit at 20 px (1080p); otherwise it
 * breaks at the dots and slashes above and keeps its size.
 */
export function fitNodeText(nodes, boxW, unit) {
  const inner = boxW - (2 * (18 + 4) + 8) * unit; // padding and border on both sides, plus a margin
  const longest = (words) => Math.max(1, ...words.map((w) => w.length));
  let label = 38 * unit;
  let sub = 24 * unit;
  for (const nd of nodes) {
    label = Math.min(label, inner / (longest(String(nd.label).split(/\s+/)) * LABEL_EM));
    if (!nd.sub) continue;
    const words = String(nd.sub).split(/\s+/);
    const whole = inner / (longest(words) * MONO_EM);
    sub = Math.min(sub, whole >= 20 * unit ? whole : inner / (longest(words.flatMap(segments)) * MONO_EM));
  }
  return { label: Math.max(label, 22 * unit), sub: Math.max(sub, 16 * unit) };
}
