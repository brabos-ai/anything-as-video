/**
 * Lays a Mermaid flowchart out with Mermaid itself (in the render Chromium, offline) and reads the
 * result back as a sketch layout: node boxes, edge routes, labels and subgraphs. Used in the
 * planning session by "aav diagram --sketch"; the render never needs a browser for this.
 */
import fs from 'node:fs';
import { AavError } from './util.mjs';
import { browserExecutable, handFontFile, loadPlaywright } from './engine.mjs';
import { LAYOUT_VERSION, finishLayout, layoutMindmap, parseMindmap } from './sketch.mjs';

const SHAPES = {
  square: 'rect', rect: 'rect', round: 'round', diamond: 'diamond', circle: 'circle', doublecircle: 'circle',
  stadium: 'stadium', cylinder: 'cylinder', hexagon: 'hexagon', ellipse: 'ellipse', subroutine: 'rect',
};

/** Diagram kind of a Mermaid text (first meaningful line), or null. */
export function mermaidKind(src) {
  const lines = String(src).replace(/^---[\s\S]*?\n---\s*\n/, '').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('%%'));
  const head = (lines[0] ?? '').split(/\s+/)[0].toLowerCase();
  if (head === 'flowchart' || head === 'graph') return 'graph';
  if (head === 'mindmap') return 'mindmap';
  return head || null;
}

// Runs inside the page: Mermaid lays the flowchart out, then everything is read in the SVG's own coordinates.
async function extract(src) {
  /* global mermaid, document */
  await document.fonts.load('20px Virgil');
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    look: 'classic',
    htmlLabels: false,
    flowchart: { htmlLabels: false, curve: 'basis', nodeSpacing: 60, rankSpacing: 80, padding: 18, wrappingWidth: 220 },
    themeVariables: { fontFamily: 'Virgil', fontSize: '20px' },
  });
  const diagram = await mermaid.mermaidAPI.getDiagramFromText(src);
  const db = diagram.db;
  const verts = db.getVertices();
  const vlist = verts instanceof Map ? [...verts.values()] : Object.values(verts);
  const dbEdges = db.getEdges();
  const subs = db.getSubGraphs?.() ?? [];
  const { svg } = await mermaid.render('sk', src);
  const host = document.getElementById('c');
  host.innerHTML = svg;
  const root = host.querySelector('svg');
  const rootInv = root.getScreenCTM().inverse();
  const toRoot = (el, x, y) => {
    const m = rootInv.multiply(el.getScreenCTM());
    return [m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f];
  };
  const boxOf = (el) => {
    const b = el.getBBox();
    const [x0, y0] = toRoot(el, b.x, b.y);
    const [x1, y1] = toRoot(el, b.x + b.width, b.y + b.height);
    return { x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.abs(x1 - x0), h: Math.abs(y1 - y0) };
  };
  const rows = (el) => [...el.querySelectorAll('tspan.row')].map((t) => t.textContent.trim()).filter(Boolean);
  const nodes = [];
  for (const g of root.querySelectorAll('g.node')) {
    const m = /-flowchart-(.+)-\d+$/.exec(g.id);
    if (!m) continue;
    const v = vlist.find((x) => x.id === m[1]);
    const shape = g.querySelector('rect,path,polygon,circle,ellipse') ?? g;
    const b = boxOf(shape);
    nodes.push({ id: m[1], label: v?.text ?? m[1], lines: rows(g), type: v?.type ?? 'square', x: b.x + b.w / 2, y: b.y + b.h / 2, w: b.w, h: b.h });
  }
  const paths = [...root.querySelectorAll('path[data-edge="true"]')];
  const labels = new Map([...root.querySelectorAll('g.edgeLabel g.label[data-id]')].map((g) => [g.getAttribute('data-id'), g]));
  const edges = dbEdges.map((e, i) => {
    const p = paths.find((x) => x.getAttribute('data-id') === e.id) ?? paths[i];
    const pts = [];
    if (p) {
      const len = p.getTotalLength();
      const n = Math.max(2, Math.min(24, Math.round(len / 28)));
      for (let k = 0; k <= n; k++) {
        const q = p.getPointAtLength((len * k) / n);
        pts.push(toRoot(p, q.x, q.y));
      }
    }
    const lg = labels.get(e.id ?? p?.getAttribute('data-id'));
    let labelAt = null;
    if (lg && e.text) {
      const b = boxOf(lg);
      labelAt = [b.x + b.w / 2, b.y + b.h / 2];
    }
    return { id: e.id ?? `L_${e.start}_${e.end}_${i}`, from: e.start, to: e.end, label: e.text || null, labelAt, type: e.type, stroke: e.stroke, points: pts };
  });
  const groups = [];
  for (const g of root.querySelectorAll('g.cluster')) {
    const rect = g.querySelector('rect');
    if (!rect) continue;
    const id = g.id.replace(/^sk-/, '');
    const s = subs.find((x) => x.id === id);
    const b = boxOf(rect);
    groups.push({ id, label: s?.title ?? rows(g).join(' '), x: b.x, y: b.y, w: b.w, h: b.h, nodes: s?.nodes ?? [] });
  }
  return { nodes, edges, groups };
}

const r1 = (x) => Math.round(x * 10) / 10;

/** Text of a Mermaid diagram -> sketch layout (mind maps are laid out without a browser). */
export async function sketchFromMermaid(src, { engine, kit }) {
  const kind = mermaidKind(src);
  if (kind === 'mindmap') return layoutMindmap(parseMindmap(src), { kit });
  if (kind !== 'graph') {
    throw new AavError(`--sketch supports "flowchart"/"graph" and "mindmap" diagrams (got "${kind}").`, { hint: 'For other Mermaid diagrams, run aav diagram without --sketch and use a DiagramScene.' });
  }
  const browser = browserExecutable(engine);
  if (!browser) throw new AavError('Render Chromium not found.', { hint: 'aav setup' });
  if (!engine.mermaidLib?.version || !fs.existsSync(engine.mermaidLib.entry)) throw new AavError('mermaid is not installed in the engine.', { hint: 'aav setup' });
  const font = handFontFile(engine);
  const { chromium } = await loadPlaywright(engine);
  const b = await chromium.launch({ executablePath: browser, args: ['--no-sandbox', '--disable-gpu'] });
  let raw;
  try {
    const page = await b.newPage();
    const face = font ? `@font-face{font-family:Virgil;src:url(data:font/woff2;base64,${fs.readFileSync(font).toString('base64')}) format('woff2')}` : '';
    await page.setContent(`<!doctype html><html><head><style>${face}</style></head><body><div id="c"></div></body></html>`);
    await page.addScriptTag({ path: engine.mermaidLib.entry });
    raw = await page.evaluate(extract, src);
  } catch (err) {
    throw new AavError(`Mermaid could not lay the diagram out: ${String(err.message ?? err).split('\n')[0]}`);
  } finally {
    await b.close();
  }
  const nodes = raw.nodes.map((n) => ({
    id: n.id,
    label: n.label,
    lines: n.lines.length ? n.lines : [n.label],
    fontSize: 20,
    shape: SHAPES[n.type] ?? 'rect',
    x: r1(n.x),
    y: r1(n.y),
    w: r1(n.w),
    h: r1(n.h),
  }));
  const ids = new Set(nodes.map((n) => n.id));
  const edges = raw.edges
    .filter((e) => ids.has(e.from) && ids.has(e.to) && e.points.length >= 2 && e.stroke !== 'invisible')
    .map((e) => ({
      id: e.id,
      from: e.from,
      to: e.to,
      label: e.label,
      labelAt: e.labelAt ? e.labelAt.map(r1) : null,
      stroke: e.stroke === 'thick' ? 'thick' : e.stroke === 'dotted' ? 'dotted' : 'normal',
      arrowEnd: /point|arrow_cross|arrow_circle/.test(e.type ?? '') && e.type !== 'arrow_open',
      arrowStart: /^double_/.test(e.type ?? ''),
      points: e.points.map(([x, y]) => [r1(x), r1(y)]),
    }));
  const groups = raw.groups.map((g) => ({ ...g, x: r1(g.x), y: r1(g.y), w: r1(g.w), h: r1(g.h) }));
  return finishLayout({ kind: 'graph', version: LAYOUT_VERSION, source: { type: 'mermaid', diagram: 'flowchart' }, fontSize: 20, nodes, edges, groups });
}
