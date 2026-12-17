import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readJson } from './util.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

/**
 * Finds out where the CLI is running from:
 *  - installed: ~/.eav/lib/eav.mjs (the kit is in ~/.eav)
 *  - release: extracted zip (<x>/eav.mjs and <x>/kit/)
 *  - repo: repository checkout (cli/src/... and kit/)
 */
export function locateSelf() {
  if (process.env.EAV_SOURCE_DIR) return describeSource(process.env.EAV_SOURCE_DIR);
  if (path.basename(HERE) === 'lib' && fs.existsSync(path.join(HERE, '..', 'manifest.json')) && fs.existsSync(path.join(HERE, '..', 'schemas'))) {
    const root = path.resolve(HERE, '..');
    return {
      kind: 'installed',
      base: root,
      kitEav: root,
      skillsSrc: path.join(root, 'skills'),
      providerMap: path.join(root, 'provider-map.json'),
      bundle: path.join(root, 'lib', 'eav.mjs'),
    };
  }
  let dir = HERE;
  for (let i = 0; i < 5; i++) {
    if (fs.existsSync(path.join(dir, 'kit', '.eav', 'schemas'))) return describeSource(dir);
    dir = path.dirname(dir);
  }
  throw new Error('Could not find the everything-as-video kit near the CLI.');
}

/** Describes a source folder (extracted release or repo checkout). */
export function describeSource(dir) {
  const base = path.resolve(dir);
  const kit = path.join(base, 'kit');
  const bundle = [path.join(base, 'eav.mjs'), path.join(base, 'dist', 'eav.mjs')].find((p) => fs.existsSync(p));
  const isRepo = fs.existsSync(path.join(base, 'cli', 'src'));
  return {
    kind: isRepo ? 'repo' : 'release',
    base,
    kitEav: path.join(kit, '.eav'),
    skillsSrc: path.join(kit, 'skills'),
    providerMap: path.join(kit, 'provider-map.json'),
    bundle: bundle ?? null,
    versionInfo: readJson(path.join(base, 'VERSION.json')),
  };
}

export function userHome() {
  return process.env.EAV_USER_HOME || os.homedir();
}

export function globalRoot() {
  return process.env.EAV_HOME ? path.resolve(process.env.EAV_HOME) : path.join(userHome(), '.eav');
}

export function expandHome(p) {
  return p.startsWith('~/') ? path.join(userHome(), p.slice(2)) : p;
}

/** Target folders of an installation. */
export function targetLayout(scope, projectDir = process.cwd()) {
  if (scope === 'project') {
    const pd = path.resolve(projectDir);
    return { scope, projectDir: pd, root: path.join(pd, '.eav') };
  }
  return { scope: 'global', projectDir: null, root: globalRoot() };
}

export function skillsDirFor(providerMap, provider, layout) {
  const entry = providerMap.providers[provider];
  if (!entry) return null;
  if (layout.scope === 'project') return path.join(layout.projectDir, entry.skills.project);
  return expandHome(entry.skills.global);
}

/**
 * Finds the installation a command should use.
 * --project forces the one in the current directory; --global forces the global one; with no flag,
 * uses .eav/ in the current directory if it exists, otherwise the global one.
 */
export function findInstall({ project = false, global = false, cwd = process.cwd() } = {}) {
  const projectRoot = path.join(cwd, '.eav');
  const projectManifest = readJson(path.join(projectRoot, 'manifest.json'));
  if (project) return projectManifest ? { layout: targetLayout('project', cwd), manifest: projectManifest } : null;
  if (!global && projectManifest && projectManifest.scope === 'project') {
    return { layout: targetLayout('project', cwd), manifest: projectManifest };
  }
  const layout = targetLayout('global');
  const manifest = readJson(path.join(layout.root, 'manifest.json'));
  return manifest ? { layout, manifest } : null;
}

/**
 * Kit folder (schemas, themes, direction) for the video commands:
 * the installation found, or the kit next to the CLI.
 */
export function kitDir(opts = {}) {
  const inst = findInstall(opts);
  if (inst && fs.existsSync(path.join(inst.layout.root, 'schemas'))) return inst.layout.root;
  return locateSelf().kitEav;
}

/** Where runs go when --out is not passed. */
export function defaultRunsDir(opts = {}) {
  const inst = findInstall(opts);
  if (inst) return path.join(inst.layout.root, 'runs');
  return null;
}
