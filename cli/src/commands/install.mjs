import path from 'node:path';
import readline from 'node:readline/promises';
import { EavError, isInteractive } from '../lib/util.mjs';
import { describeSource, locateSelf } from '../lib/paths.mjs';
import { installFrom } from '../lib/installer.mjs';

export const summary = 'Instala o kit (global em ~/.eav ou --project em .eav/) e as skills dos agentes';
export const usage = 'eav install --providers claude,codex [--project] [--yes] [--force] [--json]';
export const details = `Sem terminal (stdin não é TTY) ou com --yes, nada é perguntado: falta de --providers sai com código 1.
Variáveis equivalentes: EAV_PROVIDERS, EAV_YES. Sobrescrever arquivos alterados à mão ou remover provedores exige --force.`;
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
    const answer = await rl.question('Para quais agentes instalar as skills? (claude, codex ou claude,codex) ');
    return answer.split(',').map((s) => s.trim()).filter(Boolean);
  } finally {
    rl.close();
  }
}

export async function run(v) {
  let providers = v.providers ?? [];
  if (!providers.length) {
    if (isInteractive() && !v.yes) providers = await askProviders();
    if (!providers.length) throw new EavError('Falta --providers (claude, codex ou claude,codex).', { exit: 1, code: 'missing-flag:providers' });
  }
  let source;
  if (v.from) source = describeSource(v.from);
  else {
    source = locateSelf();
    if (source.kind === 'installed') {
      throw new EavError('Este eav já é a cópia instalada.', { hint: 'Para atualizar use "eav update"; para reinstalar de uma pasta use --from <pasta>.' });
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
    `everything-as-video ${manifest.version} instalado (${manifest.scope}) em ${layout.root}`,
    `Skills: ${manifest.providers.join(', ')}. Comando: ${bin}`,
    ...warnings.map((w) => `Aviso: ${w}`),
    ...(conflicts.length ? [`Mantive ${conflicts.length} arquivo(s) alterado(s) à mão: ${conflicts.join(', ')} (use --force para sobrescrever).`] : []),
    'Próximo passo: eav setup (baixa as dependências de render) e eav doctor.',
  ].join('\n');
  return { result, text };
}
