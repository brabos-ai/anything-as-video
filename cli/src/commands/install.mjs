import path from 'node:path';
import readline from 'node:readline/promises';
import { EavError, isInteractive } from '../lib/util.mjs';
import { describeSource, locateSelf } from '../lib/paths.mjs';
import { installFrom } from '../lib/installer.mjs';

export const summary = 'Installs the kit (global in ~/.eav or --project in .eav/) and the agent skills';
export const usage = 'eav install --providers claude,codex [--project] [--yes] [--force] [--json]';
export const details = `Without a terminal (stdin is not a TTY) or with --yes, nothing is asked: a missing --providers exits with code 1.
Equivalent variables: EAV_PROVIDERS, EAV_YES. Overwriting hand-edited files or removing providers requires --force.`;
export const options = {
  providers: { type: 'list', env: 'EAV_PROVIDERS' },
  project: { type: 'boolean', env: 'EAV_PROJECT' },
  yes: { type: 'boolean', short: 'y', env: 'EAV_YES' },
  force: { type: 'boolean' },
  from: { type: 'string', env: 'EAV_FROM' },
  sourceType: { type: 'string' },
  sourceRepo: { type: 'string' },
  sourceRef: { type: 'string' },
  channel: { type: 'string' },
};

export async function askProviders() {
  const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
  try {
    const answer = await rl.question('Which agents should get the skills? (claude, codex or claude,codex) ');
    return answer.split(',').map((s) => s.trim()).filter(Boolean);
  } finally {
    rl.close();
  }
}

export async function run(v) {
  let providers = v.providers ?? [];
  if (!providers.length) {
    if (isInteractive() && !v.yes) providers = await askProviders();
    if (!providers.length) throw new EavError('Missing --providers (claude, codex or claude,codex).', { exit: 1, code: 'missing-flag:providers' });
  }
  let source;
  if (v.from) source = describeSource(v.from);
  else {
    source = locateSelf();
    if (source.kind === 'installed') {
      throw new EavError('This eav is already the installed copy.', { hint: 'To update use "eav update"; to reinstall from a folder use --from <folder>.' });
    }
  }
  const { layout, manifest, warnings, conflicts } = await installFrom(source, {
    scope: v.project ? 'project' : 'global',
    projectDir: process.cwd(),
    providers,
    force: Boolean(v.force),
    sourceMeta: { type: v.sourceType, repo: v.sourceRepo, ref: v.sourceRef, channel: v.channel, path: source.kind === 'repo' ? source.base : null },
  });
  const bin = path.join(layout.root, 'bin', process.platform === 'win32' ? 'eav.cmd' : 'eav');
  const result = {
    status: 'done',
    version: manifest.version,
    channel: manifest.channel,
    scope: manifest.scope,
    root: layout.root,
    eav: bin,
    providers: manifest.providers,
    files: Object.keys(manifest.files).length,
    conflicts,
    warnings,
    next: ['eav setup', 'eav doctor'],
  };
  const text = [
    `everything-as-video ${manifest.version} installed (${manifest.scope}) in ${layout.root}`,
    `Skills: ${manifest.providers.join(', ')}. Command: ${bin}`,
    ...warnings.map((w) => `Warning: ${w}`),
    ...(conflicts.length ? [`Kept ${conflicts.length} hand-edited file(s): ${conflicts.join(', ')} (use --force to overwrite).`] : []),
    'Next step: eav setup (downloads the render dependencies) and eav doctor.',
  ].join('\n');
  return { result, text };
}
