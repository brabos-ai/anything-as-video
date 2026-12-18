import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { EavError, exists, readJson, run } from './util.mjs';
import { findInstall, locateSelf } from './paths.mjs';

/**
 * The "engine" is the folder with node_modules of the render tools
 * (hyperframes, shiki, fonts, mermaid-cli). Installed by eav setup in
 * <root>/engine; in a repository checkout, it uses the repo's own node_modules.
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
    rough: { entry: path.join(nm, 'roughjs', 'bundled', 'rough.esm.js'), version: ver('roughjs') },
    mermaidLib: { entry: path.join(nm, 'mermaid', 'dist', 'mermaid.min.js'), version: ver('mermaid') },
    fonts: {
      inter: path.join(nm, '@fontsource', 'inter', 'files'),
      mono: path.join(nm, '@fontsource', 'jetbrains-mono', 'files'),
      hand: path.join(nm, '@fontsource', 'virgil', 'files'),
    },
    cacheDir: cacheDir && exists(cacheDir) ? cacheDir : setup.cacheDir ?? null,
    browserPath: setup.browserPath && exists(setup.browserPath) ? setup.browserPath : null,
  };
}

export function requireEngine(opts) {
  const e = resolveEngine(opts);
  if (!e) throw new EavError('The render dependencies are not installed.', { hint: 'Run "eav setup" (once, needs network).', code: 'engine-missing' });
  return e;
}

/** Environment for calling hyperframes: no telemetry, no update check, no skill install. */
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

/** Path of the chrome-headless-shell downloaded by setup (the same one as the render, used by capture and Mermaid). */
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
    throw new EavError('playwright-core is not installed.', { hint: 'Run "eav setup" again (phase 3 added playwright-core to the engine).', code: 'playwright-missing' });
  }
  if (!playwrightModule) playwrightModule = await import(pathToFileURL(engine.playwright.entry).href);
  return playwrightModule;
}

let roughModule;
/** roughjs (the library Excalidraw draws with): hand-drawn strokes for MindMapScene and GraphScene. */
export async function loadRough(engine) {
  if (!engine.rough?.version) {
    throw new EavError('roughjs is not installed.', { hint: 'Run "eav setup" again (whiteboard scenes added roughjs and the Virgil font to the engine).', code: 'rough-missing' });
  }
  if (!roughModule) roughModule = (await import(pathToFileURL(engine.rough.entry).href)).default;
  return roughModule;
}

/** Virgil, the hand-drawn font of Excalidraw (latin subset only). */
export function handFontFile(engine) {
  const f = path.join(engine.fonts.hand ?? '', 'virgil-latin-400-normal.woff2');
  return engine.fonts.hand && fs.existsSync(f) ? f : null;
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
