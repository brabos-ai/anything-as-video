import { EavError } from '../lib/util.mjs';
import { composeRun } from '../lib/pipeline.mjs';
import { formatIssues } from './spec.mjs';

export const summary = 'Gera a composição HTML (HyperFrames) e as legendas a partir do spec, sem renderizar';
export const usage = 'eav compose <pasta-do-run> [--json]';
export const options = { project: { type: 'boolean' }, global: { type: 'boolean' } };

export async function run(v, pos) {
  if (!pos[0]) throw new EavError('Uso: eav compose <pasta-do-run>');
  const c = await composeRun(pos[0], v);
  if (!c.composed) return { result: { status: 'failed', errors: c.validation.errors }, text: ['Spec inválido:', ...formatIssues(c)].join('\n') };
  return { result: { status: 'done', ...c.composed }, text: `Composição pronta: ${c.composed.index} (${c.composed.scenes} cenas, ${c.composed.captions} legendas)` };
}
