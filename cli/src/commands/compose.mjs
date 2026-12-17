import { EavError } from '../lib/util.mjs';
import { composeRun } from '../lib/pipeline.mjs';
import { formatIssues } from './spec.mjs';

export const summary = 'Builds the HTML composition (HyperFrames) and the captions from the spec, without rendering';
export const usage = 'eav compose <run-folder> [--json]';
export const options = { project: { type: 'boolean' }, global: { type: 'boolean' } };

export async function run(v, pos) {
  if (!pos[0]) throw new EavError('Usage: eav compose <run-folder>');
  const c = await composeRun(pos[0], v);
  if (!c.composed) return { result: { status: 'failed', errors: c.validation.errors }, text: ['Invalid spec:', ...formatIssues(c)].join('\n') };
  return { result: { status: 'done', ...c.composed }, text: `Composition ready: ${c.composed.index} (${c.composed.scenes} scenes, ${c.composed.captions} captions)` };
}
