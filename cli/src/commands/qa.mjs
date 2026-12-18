import path from 'node:path';
import { EavError } from '../lib/util.mjs';
import { check } from '../lib/pipeline.mjs';
import { qaVideo } from '../lib/qa.mjs';
import { resolveEngine } from '../lib/engine.mjs';
import { textFit } from '../lib/text-fit.mjs';
import { formatIssues } from './spec.mjs';

export const summary = 'Checks a run: the spec\'s direction rules and, if there is a video, the file, frames, contact sheet and secrets';
export const usage = 'eav qa <run-folder|video.spec.json> [--spec-only] [--video file.mp4] [--json]';
export const options = { specOnly: { type: 'boolean' }, video: { type: 'string' }, project: { type: 'boolean' }, global: { type: 'boolean' } };

export async function run(v, pos) {
  if (!pos[0]) throw new EavError('Usage: eav qa <run-folder>');
  const c = check(pos[0], v);
  if (!c.validation.ok || v.specOnly) {
    const ok = c.validation.ok && c.direction.ok;
    return {
      result: { status: ok ? 'done' : 'failed', step: 'qa', schema: c.validation, direction: c.direction },
      text: [ok ? `Direction ok (${c.direction.warnings.length} warnings)` : 'The spec breaks rules:', ...formatIssues(c)].join('\n'),
    };
  }
  const video = path.resolve(v.video ?? path.join(c.runDir, 'video.mp4'));
  const fit = await textFit({ runDir: c.runDir, engine: resolveEngine({ project: v.project, global: v.global }) });
  const report = qaVideo({ spec: c.spec, runDir: c.runDir, video, direction: c.direction, kit: c.kit, textFit: fit });
  const lines = [`QA ${report.status === 'passed' ? 'passed' : 'failed'}: ${video}`];
  for (const ch of report.checks) lines.push(`  ${ch.ok ? 'ok' : ch.level === 'error' ? 'FAIL' : 'warning'} ${ch.id}: ${ch.detail}`);
  lines.push(...formatIssues(c));
  return { result: { status: report.status === 'passed' ? 'done' : 'failed', step: 'qa', report: path.join(c.runDir, 'qa', 'qa-report.json'), ...report }, text: lines.join('\n') };
}
