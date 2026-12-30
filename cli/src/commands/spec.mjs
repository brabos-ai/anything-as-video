import { AavError } from '../lib/util.mjs';
import { check } from '../lib/pipeline.mjs';

export const summary = 'Validates a video.spec.json (schema, ids, local files, voice and direction rules)';
export const usage = 'aav spec validate <run-folder|video.spec.json> [--json]';
export const options = { project: { type: 'boolean' }, global: { type: 'boolean' } };

export function formatIssues(c) {
  const lines = [];
  for (const e of c.validation.errors) lines.push(`  error ${e.path}: ${e.message}`);
  for (const w of c.validation.warnings) lines.push(`  warning ${w.path}: ${w.message}`);
  if (c.direction) {
    for (const e of c.direction.errors) lines.push(`  error [${e.rule}] ${e.scene ? `scene ${e.scene}: ` : ''}${e.message} (${e.guide})`);
    for (const w of c.direction.warnings) lines.push(`  warning [${w.rule}] ${w.scene ? `scene ${w.scene}: ` : ''}${w.message} (${w.guide})`);
  }
  return lines;
}

export async function run(v, pos) {
  const [sub, target] = pos;
  if (sub !== 'validate' || !target) throw new AavError('Usage: aav spec validate <run-folder|video.spec.json>');
  const c = await check(target, v);
  const ok = c.validation.ok && c.direction?.ok;
  const result = {
    status: ok ? 'done' : 'failed',
    spec: c.specFile,
    schema: { ok: c.validation.ok, errors: c.validation.errors, warnings: c.validation.warnings },
    direction: c.direction,
  };
  const head = ok ? `Valid spec: ${c.specFile} (${c.direction.totalSeconds}s, ${c.spec.scenes.length} scenes)` : `Spec has problems: ${c.specFile}`;
  return { result, text: [head, ...formatIssues(c)].join('\n') };
}
