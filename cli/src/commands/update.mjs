import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EavError } from '../lib/util.mjs';
import { describeSource, findInstall } from '../lib/paths.mjs';
import { installFrom } from '../lib/installer.mjs';
import { DEFAULT_REPO, buildFromRef, downloadRelease, extractArchive, resolveToken } from '../lib/github.mjs';

export const summary = 'Updates the installation following the same source (release, main or ref)';
export const usage = 'eav update [--version vX.Y.Z | --channel beta | --main | --ref <branch|commit>] [--repo owner/repo] [--from <folder|zip>] [--project] [--force] [--json]';
export const details = 'With no flags, follows the source recorded in manifest.json. A token is only needed for a private repository or fork; it comes from EAV_TOKEN, GITHUB_TOKEN, GH_TOKEN or gh auth token and is never written to disk.';
export const options = {
  from: { type: 'string' },
  version: { type: 'string', env: 'EAV_VERSION' },
  channel: { type: 'string', env: 'EAV_CHANNEL' },
  main: { type: 'boolean' },
  ref: { type: 'string', env: 'EAV_REF' },
  repo: { type: 'string', env: 'EAV_REPO' },
  project: { type: 'boolean' },
  global: { type: 'boolean' },
  force: { type: 'boolean' },
  providers: { type: 'list' },
};

export async function run(v) {
  const inst = findInstall({ project: v.project, global: v.global });
  if (!inst) throw new EavError('No installation found.', { hint: 'Install with install.sh/install.ps1 or "eav install --providers ...".' });
  const prev = inst.manifest;
  const repo = v.repo ?? prev.source?.repo ?? DEFAULT_REPO;
  let source;
  let meta;
  if (v.from) {
    let dir = v.from;
    if (dir.endsWith('.zip')) {
      dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'eav-from-')), 'src');
      extractArchive(path.resolve(v.from), dir);
    }
    source = describeSource(dir);
    meta = { type: source.kind === 'repo' ? 'local' : 'release', repo, path: source.kind === 'repo' ? source.base : null };
  } else {
    const { token } = resolveToken();
    const type = v.ref ? 'ref' : v.main ? 'main' : v.version || v.channel ? 'release' : prev.source?.type ?? 'release';
    if (type === 'local') {
      if (!prev.source?.path) throw new EavError('The installation came from a local folder; use --from <folder>.');
      source = describeSource(prev.source.path);
      meta = { type: 'local', repo, path: prev.source.path };
    } else if (type === 'ref') {
      const ref = v.ref ?? prev.source?.ref;
      ({ source } = await buildFromRef({ repo, ref, token }));
      meta = { type: 'ref', repo, ref, channel: 'ref' };
    } else {
      const main = type === 'main';
      const channel = v.channel ?? (main ? 'main' : prev.channel === 'beta' ? 'beta' : 'stable');
      const dl = await downloadRelease({ repo, version: v.version, channel, main, token });
      source = dl.source;
      meta = { type: main ? 'main' : 'release', repo, ref: dl.tag, channel: main ? 'main' : dl.prerelease ? 'beta' : 'stable' };
    }
  }
  const { layout, manifest, warnings, conflicts } = await installFrom(source, {
    scope: inst.layout.scope,
    projectDir: inst.layout.projectDir ?? process.cwd(),
    providers: v.providers ?? prev.providers,
    force: Boolean(v.force),
    sourceMeta: meta,
  });
  const result = { status: 'done', from: prev.version, version: manifest.version, channel: manifest.channel, source: manifest.source, root: layout.root, conflicts, warnings };
  const text = [`everything-as-video ${prev.version} -> ${manifest.version} (${manifest.channel})`, ...warnings.map((w) => `Warning: ${w}`), ...(conflicts.length ? [`Kept hand-edited: ${conflicts.join(', ')}`] : [])].join('\n');
  return { result, text };
}
