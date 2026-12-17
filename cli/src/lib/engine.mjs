import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { EavError, exists, readJson, run } from './util.mjs';
import { findInstall, locateSelf } from './paths.mjs';

/**
 * O "engine" é a pasta com node_modules das ferramentas de render
 * (hyperframes, shiki, fontes, mermaid-cli). Instalada pelo eav setup em
 * <raiz>/engine; num checkout do repositório, usa o node_modules do próprio repo.
 */
export function resolveEngine(opts = {}) {
  const candidates = [];
  if (process.env.EAV_ENGINE_DIR) candidates.push({ dir: path.resolve(process.env.EAV_ENGINE_DIR), root: null });
  const inst = findInstall(opts);
  if (inst) candidates.push({ dir: path.join(inst.layout.root, 'engine'), root: inst.layout.root });
  try {
    const self = locateSelf();
    if (self.kind === 'repo') candidates.push({ dir: self.base, root: null });
    if (self.kind === 'installed') candidates.push({ dir: path.join(self.base, 'engine'), root: self.base });
  } catch {}
  for (const c of candidates) {
    if (exists(path.join(c.dir, 'node_modules', 'hyperframes', 'package.json'))) return describeEngine(c.dir, c.root);
  }
  return null;
}

export function describeEngine(dir, root) {
  const nm = path.join(dir, 'node_modules');
  const ver = (pkg) => readJson(path.join(nm, pkg, 'package.json'))?.version ?? null;
  const setup = readJson(path.join(dir, '.setup.json')) ?? {};
  const cacheDir = root ? path.join(root, 'cache', 'hyperframes') : null;
  return {
    dir,
    root,
    setup,
    hyperframes: { bin: path.join(nm, 'hyperframes', 'bin', 'hyperframes.mjs'), version: ver('hyperframes') },
    shiki: { entry: path.join(nm, 'shiki', 'dist', 'index.mjs'), version: ver('shiki') },
    mermaid: { bin: path.join(nm, '@mermaid-js', 'mermaid-cli', 'src', 'cli.js'), version: ver('@mermaid-js/mermaid-cli') },
    playwright: { entry: path.join(nm, 'playwright-core', 'index.mjs'), version: ver('playwright-core') },
    fonts: {
      inter: path.join(nm, '@fontsource', 'inter', 'files'),
      mono: path.join(nm, '@fontsource', 'jetbrains-mono', 'files'),
    },
    cacheDir: cacheDir && exists(cacheDir) ? cacheDir : setup.cacheDir ?? null,
    browserPath: setup.browserPath && exists(setup.browserPath) ? setup.browserPath : null,
  };
}

export function requireEngine(opts) {
  const e = resolveEngine(opts);
  if (!e) throw new EavError('As dependências de render não estão instaladas.', { hint: 'Rode "eav setup" (uma vez, com rede).', code: 'engine-missing' });
  return e;
}

/** Ambiente para chamar o hyperframes: sem telemetria, sem checagem de update, sem instalar skills. */
export function hyperframesEnv(engine, extra = {}) {
  const env = {
    ...process.env,
    HYPERFRAMES_NO_TELEMETRY: '1',
    HYPERFRAMES_NO_UPDATE_CHECK: '1',
    HYPERFRAMES_SKIP_SKILLS: '1',
    DO_NOT_TRACK: '1',
    ...extra,
  };
  if (engine.cacheDir) env.HYPERFRAMES_CACHE_DIR = engine.cacheDir;
  if (engine.browserPath) env.HYPERFRAMES_BROWSER_PATH = engine.browserPath;
  return env;
}

/** Caminho do chrome-headless-shell baixado pelo setup (o mesmo do render, usado pela captura e pelo Mermaid). */
export function browserExecutable(engine) {
  if (engine.browserPath) return engine.browserPath;
  const env = { ...process.env, HYPERFRAMES_NO_TELEMETRY: '1', HYPERFRAMES_NO_UPDATE_CHECK: '1' };
  if (engine.cacheDir) env.HYPERFRAMES_CACHE_DIR = engine.cacheDir;
  const r = run(process.execPath, [engine.hyperframes.bin, 'browser', 'path'], { env });
  const line = r.stdout.trim().split('\n').pop() ?? '';
  return r.status === 0 && exists(line) ? line : null;
}

let playwrightModule;
export async function loadPlaywright(engine) {
  if (!engine.playwright.version) {
    throw new EavError('playwright-core não está instalado.', { hint: 'Rode "eav setup" de novo (a fase 3 acrescentou o playwright-core ao engine).', code: 'playwright-missing' });
  }
  if (!playwrightModule) playwrightModule = await import(pathToFileURL(engine.playwright.entry).href);
  return playwrightModule;
}

let shikiModule;
export async function loadShiki(engine) {
  if (!shikiModule) shikiModule = await import(pathToFileURL(engine.shiki.entry).href);
  return shikiModule;
}

export function fontFiles(engine) {
  const pick = (dir, prefix, weights) =>
    weights.flatMap((w) =>
      ['latin', 'latin-ext'].map((subset) => ({ file: path.join(dir, `${prefix}-${subset}-${w}-normal.woff2`), weight: w, subset })).filter((f) => fs.existsSync(f.file)),
    );
  return {
    display: pick(engine.fonts.inter, 'inter', [400, 600, 700, 800]),
    mono: pick(engine.fonts.mono, 'jetbrains-mono', [400, 700]),
  };
}
