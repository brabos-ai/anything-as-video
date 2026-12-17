import { EavError } from '../lib/util.mjs';
import { check } from '../lib/pipeline.mjs';

export const summary = 'Valida um video.spec.json (schema, ids, arquivos locais, voz e regras de direção)';
export const usage = 'eav spec validate <pasta-do-run|video.spec.json> [--json]';
export const options = { project: { type: 'boolean' }, global: { type: 'boolean' } };

export function formatIssues(c) {
  const lines = [];
  for (const e of c.validation.errors) lines.push(`  erro ${e.path}: ${e.message}`);
  for (const w of c.validation.warnings) lines.push(`  aviso ${w.path}: ${w.message}`);
  if (c.direction) {
    for (const e of c.direction.errors) lines.push(`  erro [${e.rule}] ${e.scene ? `cena ${e.scene}: ` : ''}${e.message} (${e.guide})`);
    for (const w of c.direction.warnings) lines.push(`  aviso [${w.rule}] ${w.scene ? `cena ${w.scene}: ` : ''}${w.message} (${w.guide})`);
  }
  return lines;
}

export async function run(v, pos) {
  const [sub, target] = pos;
  if (sub !== 'validate' || !target) throw new EavError('Uso: eav spec validate <pasta-do-run|video.spec.json>');
  const c = check(target, v);
  const ok = c.validation.ok && c.direction?.ok;
  const result = {
    status: ok ? 'done' : 'failed',
    spec: c.specFile,
    schema: { ok: c.validation.ok, errors: c.validation.errors, warnings: c.validation.warnings },
    direction: c.direction,
  };
  const head = ok ? `Spec válido: ${c.specFile} (${c.direction.totalSeconds}s, ${c.spec.scenes.length} cenas)` : `Spec com problemas: ${c.specFile}`;
  return { result, text: [head, ...formatIssues(c)].join('\n') };
}
