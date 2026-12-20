import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AavError, exists, run as exec, slugify, writeJson } from '../lib/util.mjs';
import { browserExecutable, requireEngine } from '../lib/engine.mjs';
import { kitDir } from '../lib/paths.mjs';
import { sketchFromMermaid } from '../lib/sketch-mermaid.mjs';

export const summary = 'Converts a Mermaid diagram (.mmd) into a local SVG for a DiagramScene, or with --sketch into a hand-drawn layout for a GraphScene/MindMapScene (planning session)';
export const usage = 'aav diagram <file.mmd> (--out file | --run <run-folder> [--id name]) [--sketch] [--json]';
export const options = { out: { type: 'string' }, run: { type: 'string' }, id: { type: 'string' }, sketch: { type: 'boolean' }, project: { type: 'boolean' }, global: { type: 'boolean' } };

/** --sketch: Mermaid lays the flowchart out (mind maps are laid out by aav), saved as <id>.sketch.json. */
async function runSketch(v, input) {
  const engine = requireEngine(v);
  const kit = kitDir(v);
  const id = v.id ?? slugify(path.basename(input, path.extname(input)));
  const out = path.resolve(v.out ?? path.join(v.run, 'assets', `${id}.sketch.json`));
  if (!out.endsWith('.sketch.json')) throw new AavError('--sketch writes a .sketch.json file (e.g. --out flow.sketch.json).');
  const layout = await sketchFromMermaid(fs.readFileSync(input, 'utf8'), { engine, kit });
  layout.source.file = path.basename(input);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  writeJson(out, layout);
  const asset = v.run ? { id, path: path.relative(path.resolve(v.run), out).split(path.sep).join('/'), provenance: 'generated', note: `hand-drawn layout of ${path.basename(input)} (aav diagram --sketch)` } : null;
  const scene = layout.kind === 'graph' ? 'GraphScene' : 'MindMapScene';
  const nodes = layout.nodes.map((n) => `${n.id} (${n.label})`).join(', ');
  return {
    result: { status: 'done', layout: out, kind: layout.kind, scene, nodes: layout.nodes.map((n) => ({ id: n.id, label: n.label })), asset },
    text: `Layout ready for a ${scene}: ${out}\nNode ids for the steps: ${nodes}${asset ? `\nAsset for the spec:\n${JSON.stringify(asset, null, 2)}` : ''}`,
  };
}

export async function run(v, pos) {
  const input = pos[0];
  if (!input || !exists(input)) throw new AavError('Usage: aav diagram <file.mmd> --out file.svg');
  if (!v.out && !v.run) throw new AavError('Pass --out <file.svg> or --run <run-folder>.');
  if (v.sketch) return runSketch(v, input);
  const engine = requireEngine(v);
  if (!engine.mermaid.version) throw new AavError('mermaid-cli is not installed.', { hint: 'aav setup' });
  const browser = browserExecutable(engine);
  if (!browser) throw new AavError('Render Chromium not found.', { hint: 'aav setup' });
  const id = v.id ?? slugify(path.basename(input, path.extname(input)));
  const out = path.resolve(v.out ?? path.join(v.run, 'assets', `${id}.svg`));
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aav-mmd-'));
  const pcfg = path.join(tmp, 'puppeteer.json');
  writeJson(pcfg, { executablePath: browser, args: ['--no-sandbox', '--disable-gpu'] });
  const cfg = path.join(tmp, 'mermaid.json');
  writeJson(cfg, { theme: 'dark', themeVariables: { fontFamily: 'Inter, sans-serif', fontSize: '18px', background: '#131B33', primaryColor: '#1B2547', primaryTextColor: '#F4F6FB', lineColor: '#A9B3CC' } });
  const r = exec(process.execPath, [engine.mermaid.bin, '-i', path.resolve(input), '-o', out, '-p', pcfg, '-c', cfg, '-b', 'transparent', '-q'], {
    env: { ...process.env, PUPPETEER_SKIP_DOWNLOAD: '1' },
  });
  fs.rmSync(tmp, { recursive: true, force: true });
  if (r.status !== 0 || !exists(out)) throw new AavError(`mermaid-cli failed: ${(r.stderr || r.stdout).slice(-800)}`);
  const asset = v.run ? { id, path: path.relative(path.resolve(v.run), out).split(path.sep).join('/'), provenance: 'generated', note: `generated from ${path.basename(input)} with mermaid-cli` } : null;
  return {
    result: { status: 'done', svg: out, asset },
    text: `SVG ready: ${out}${asset ? `\nAsset for the spec:\n${JSON.stringify(asset, null, 2)}` : ''}`,
  };
}
