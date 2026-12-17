import fs from 'node:fs';
import path from 'node:path';
import { EavError, exists, slugify, timestampId, writeJson, writeText } from '../lib/util.mjs';
import { defaultRunsDir, kitDir } from '../lib/paths.mjs';
import { ensureGitignore, gitRoot } from '../lib/gitignore.mjs';
import { collectGeneric, genericDraft } from '../adapters/generic.mjs';
import { collectPr, prDraft } from '../adapters/pr.mjs';
import { schemaValidator } from '../lib/spec.mjs';

export const summary = 'Cria a pasta do run com os materiais (qualquer entrada) e, com --pr, coleta o diff; --draft escreve um spec rascunho';
export const usage = 'eav plan [arquivos | pastas | URLs | "texto"...] [--pr base..head --repo <pasta>] [--title "..."] [--lang pt-BR|en-US] [--draft] [--out <pasta>] [--json]';
export const details = `Esta é a parte da sessão de planejamento (com rede). O agente lê materials.json e analysis.json,
completa a análise com evidências, escolhe o formato em direction/formats.md e escreve video.spec.json.
O render depois lê só a pasta do run.`;
export const options = {
  pr: { type: 'string' },
  repo: { type: 'string' },
  title: { type: 'string' },
  lang: { type: 'string' },
  draft: { type: 'boolean' },
  out: { type: 'string' },
  project: { type: 'boolean' },
  global: { type: 'boolean' },
};

export async function run(v, inputs) {
  if (!inputs.length && !v.pr) throw new EavError('Diga o que explicar: arquivos, pastas, URLs, um texto entre aspas ou --pr base..head.');
  const language = v.lang ?? 'pt-BR';
  if (!['pt-BR', 'en-US'].includes(language)) throw new EavError('--lang aceita pt-BR ou en-US.');
  const title = v.title ?? (v.pr ? `O que muda em ${v.pr.split(/\.\.\.?/).pop()}` : String(inputs[0]).split(/[\\/]/).pop().slice(0, 60));
  let runDir;
  if (v.out) runDir = path.resolve(v.out);
  else {
    const base = defaultRunsDir(v) ?? path.join(process.cwd(), '.eav', 'runs');
    runDir = path.join(base, `${timestampId()}-${slugify(title, 32)}`);
  }
  if (exists(runDir) && fs.readdirSync(runDir).length) throw new EavError(`A pasta do run já existe e não está vazia: ${runDir}`);
  fs.mkdirSync(path.join(runDir, 'assets'), { recursive: true });
  // Run dentro de um repositório git: a pasta criada pelo eav ganha .gitignore com "*"
  if (!defaultRunsDir(v) && !v.out) ensureGitignore(path.join(process.cwd(), '.eav'));
  else if (v.out && gitRoot(runDir)) ensureGitignore(runDir);

  const materials = collectGeneric(inputs, runDir);
  let analysis = null;
  let collected = null;
  if (v.pr) {
    collected = collectPr({ repo: path.resolve(v.repo ?? process.cwd()), range: v.pr, runDir });
    materials.unshift(collected.material);
    analysis = collected.analysis;
    analysis.materials = materials.map((m) => m.id);
  } else {
    analysis = {
      schemaVersion: 1,
      subject: title,
      summary: '',
      materials: materials.map((m) => m.id),
      claims: [],
      openQuestions: ['O que a pessoa quer entender ao final do vídeo?', 'Quais trechos dos materiais provam cada ponto?'],
      draft: true,
    };
  }
  writeJson(path.join(runDir, 'materials.json'), materials);
  writeJson(path.join(runDir, 'analysis.json'), analysis);
  const kit = kitDir(v);
  const av = schemaValidator(kit, 'analysis');
  const analysisOk = av(analysis);

  let draft = null;
  if (v.draft) {
    draft = collected ? prDraft({ title, language, collected }) : genericDraft({ title, language, materials, runDir });
    writeJson(path.join(runDir, 'video.spec.json'), draft);
  }
  writeText(
    path.join(runDir, 'plan.md'),
    [
      `# Plano: ${title}`,
      '',
      `Run criado em ${new Date().toISOString()}.`,
      '',
      '## Materiais',
      ...materials.map((m) => `- ${m.id} (${m.kind}): ${m.path ?? m.ref}${m.redactions ? ` (${m.redactions} segredos mascarados)` : ''}`),
      '',
      '## Próximos passos (skill eav-plan)',
      '1. Completar analysis.json: cada afirmação com prova (code, observed, inference ou web).',
      '2. Escolher o formato em direction/formats.md e escrever o roteiro aqui.',
      '3. Escrever video.spec.json seguindo os guias de direção; remover meta.draft quando revisado.',
      '4. eav spec validate e eav qa --spec-only até não haver erro.',
      '5. Em sessão isolada: eav render <run> --offline.',
      '',
    ].join('\n'),
  );
  writeJson(path.join(runDir, 'manifest.json'), { run: path.basename(runDir), title, language, createdAt: new Date().toISOString(), inputs: materials.map((m) => m.id), draft: Boolean(draft) });
  const redactions = materials.reduce((n, m) => n + (m.redactions ?? 0), 0);
  const result = {
    status: 'done',
    run: runDir,
    materials: materials.length,
    claims: analysis.claims.length,
    redactions,
    analysisValid: analysisOk,
    spec: draft ? path.join(runDir, 'video.spec.json') : null,
    next: draft ? 'Revise o spec rascunho (skill eav-plan) e rode eav spec validate.' : 'Escreva analysis.json e video.spec.json (skills eav-analyze e eav-plan).',
  };
  const text = [
    `Run criado: ${runDir}`,
    `  ${materials.length} materiais, ${analysis.claims.length} afirmações iniciais${redactions ? `, ${redactions} segredos mascarados` : ''}`,
    draft ? `  spec rascunho: ${result.spec}` : '  sem spec ainda (use --draft para um rascunho)',
    `  próximo passo: ${result.next}`,
  ].join('\n');
  return { result, text };
}
