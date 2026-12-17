import path from 'node:path';
import { EavError } from '../lib/util.mjs';
import { check } from '../lib/pipeline.mjs';
import { qaVideo } from '../lib/qa.mjs';
import { formatIssues } from './spec.mjs';

export const summary = 'Confere um run: regras de direção do spec e, se houver vídeo, arquivo, quadros, folha de contato e segredos';
export const usage = 'eav qa <pasta-do-run|video.spec.json> [--spec-only] [--video arquivo.mp4] [--json]';
export const options = { specOnly: { type: 'boolean' }, video: { type: 'string' }, project: { type: 'boolean' }, global: { type: 'boolean' } };

export async function run(v, pos) {
  if (!pos[0]) throw new EavError('Uso: eav qa <pasta-do-run>');
  const c = check(pos[0], v);
  if (!c.validation.ok || v.specOnly) {
    const ok = c.validation.ok && c.direction.ok;
    return {
      result: { status: ok ? 'done' : 'failed', step: 'qa', schema: c.validation, direction: c.direction },
      text: [ok ? `Direção ok (${c.direction.warnings.length} avisos)` : 'O spec quebra regras:', ...formatIssues(c)].join('\n'),
    };
  }
  const video = path.resolve(v.video ?? path.join(c.runDir, 'video.mp4'));
  const report = qaVideo({ spec: c.spec, runDir: c.runDir, video, direction: c.direction, kit: c.kit });
  const lines = [`QA ${report.status === 'passed' ? 'aprovado' : 'reprovado'}: ${video}`];
  for (const ch of report.checks) lines.push(`  ${ch.ok ? 'ok' : ch.level === 'error' ? 'FALHA' : 'aviso'} ${ch.id}: ${ch.detail}`);
  lines.push(...formatIssues(c));
  return { result: { status: report.status === 'passed' ? 'done' : 'failed', step: 'qa', report: path.join(c.runDir, 'qa', 'qa-report.json'), ...report }, text: lines.join('\n') };
}
