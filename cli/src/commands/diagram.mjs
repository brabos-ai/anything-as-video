import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EavError, exists, run as exec, slugify, writeJson } from '../lib/util.mjs';
import { requireEngine } from '../lib/engine.mjs';

export const summary = 'Converte um diagrama Mermaid (.mmd) em SVG local para usar numa DiagramScene (sessão de planejamento)';
export const usage = 'eav diagram <arquivo.mmd> (--out arquivo.svg | --run <pasta-do-run> [--id nome]) [--json]';
export const options = { out: { type: 'string' }, run: { type: 'string' }, id: { type: 'string' }, project: { type: 'boolean' }, global: { type: 'boolean' } };

function browserPath(engine) {
  if (engine.browserPath) return engine.browserPath;
  const env = { ...process.env, HYPERFRAMES_NO_TELEMETRY: '1', HYPERFRAMES_NO_UPDATE_CHECK: '1' };
  if (engine.cacheDir) env.HYPERFRAMES_CACHE_DIR = engine.cacheDir;
  const r = exec(process.execPath, [engine.hyperframes.bin, 'browser', 'path'], { env });
  const line = r.stdout.trim().split('\n').pop() ?? '';
  return r.status === 0 && exists(line) ? line : null;
}

export async function run(v, pos) {
  const input = pos[0];
  if (!input || !exists(input)) throw new EavError('Uso: eav diagram <arquivo.mmd> --out arquivo.svg');
  if (!v.out && !v.run) throw new EavError('Passe --out <arquivo.svg> ou --run <pasta-do-run>.');
  const engine = requireEngine(v);
  if (!engine.mermaid.version) throw new EavError('mermaid-cli não está instalado.', { hint: 'eav setup' });
  const browser = browserPath(engine);
  if (!browser) throw new EavError('Chromium do render não encontrado.', { hint: 'eav setup' });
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
  if (r.status !== 0 || !exists(out)) throw new EavError(`mermaid-cli falhou: ${(r.stderr || r.stdout).slice(-800)}`);
  const asset = v.run ? { id, path: path.relative(path.resolve(v.run), out).split(path.sep).join('/'), provenance: 'generated', note: `gerado de ${path.basename(input)} com mermaid-cli` } : null;
  return {
    result: { status: 'done', svg: out, asset },
    text: `SVG pronto: ${out}${asset ? `\nAsset para o spec:\n${JSON.stringify(asset, null, 2)}` : ''}`,
  };
}
