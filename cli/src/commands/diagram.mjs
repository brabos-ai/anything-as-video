import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EavError, exists, run as exec, slugify, writeJson } from '../lib/util.mjs';
import { browserExecutable, requireEngine } from '../lib/engine.mjs';

export const summary = 'Converts a Mermaid diagram (.mmd) into a local SVG for a DiagramScene (planning session)';
export const usage = 'eav diagram <file.mmd> (--out file.svg | --run <run-folder> [--id name]) [--json]';
export const options = { out: { type: 'string' }, run: { type: 'string' }, id: { type: 'string' }, project: { type: 'boolean' }, global: { type: 'boolean' } };

export async function run(v, pos) {
  const input = pos[0];
  if (!input || !exists(input)) throw new EavError('Usage: eav diagram <file.mmd> --out file.svg');
  if (!v.out && !v.run) throw new EavError('Pass --out <file.svg> or --run <run-folder>.');
  const engine = requireEngine(v);
  if (!engine.mermaid.version) throw new EavError('mermaid-cli is not installed.', { hint: 'eav setup' });
  const browser = browserExecutable(engine);
  if (!browser) throw new EavError('Render Chromium not found.', { hint: 'eav setup' });
  const id = v.id ?? slugify(path.basename(input, path.extname(input)));
  const out = path.resolve(v.out ?? path.join(v.run, 'assets', `${id}.svg`));
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'eav-mmd-'));
  const pcfg = path.join(tmp, 'puppeteer.json');
  writeJson(pcfg, { executablePath: browser, args: ['--no-sandbox', '--disable-gpu'] });
  const cfg = path.join(tmp, 'mermaid.json');
  writeJson(cfg, { theme: 'dark', themeVariables: { fontFamily: 'Inter, sans-serif', fontSize: '18px', background: '#131B33', primaryColor: '#1B2547', primaryTextColor: '#F4F6FB', lineColor: '#A9B3CC' } });
  const r = exec(process.execPath, [engine.mermaid.bin, '-i', path.resolve(input), '-o', out, '-p', pcfg, '-c', cfg, '-b', 'transparent', '-q'], {
    env: { ...process.env, PUPPETEER_SKIP_DOWNLOAD: '1' },
  });
  fs.rmSync(tmp, { recursive: true, force: true });
  if (r.status !== 0 || !exists(out)) throw new EavError(`mermaid-cli failed: ${(r.stderr || r.stdout).slice(-800)}`);
  const asset = v.run ? { id, path: path.relative(path.resolve(v.run), out).split(path.sep).join('/'), provenance: 'generated', note: `generated from ${path.basename(input)} with mermaid-cli` } : null;
  return {
    result: { status: 'done', svg: out, asset },
    text: `SVG ready: ${out}${asset ? `\nAsset for the spec:\n${JSON.stringify(asset, null, 2)}` : ''}`,
  };
}
