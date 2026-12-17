import path from 'node:path';
import { EavError } from '../lib/util.mjs';
import { renderRun } from '../lib/pipeline.mjs';

export const summary = 'Valida, compõe, renderiza o MP4 e roda o QA (sem rede; use --offline para isolar a rede de verdade)';
export const usage = 'eav render <pasta-do-run> [--out video.mp4] [--quality draft|looks|delivery] [--offline] [--no-voice] [--force] [--json]';
export const details = 'Lê só a pasta do run. Com voice no spec, narra cada cena com o Kokoro local (sem rede) e alonga a cena até caber a fala. Escreve video.mp4, captions.srt, audio/, qa/qa-report.json, qa/contact-sheet.png e result.json.';
export const options = {
  out: { type: 'string' },
  quality: { type: 'string' },
  offline: { type: 'boolean', env: 'EAV_OFFLINE' },
  force: { type: 'boolean' },
  noVoice: { type: 'boolean' },
  workers: { type: 'string' },
  reviewed: { type: 'boolean' },
  project: { type: 'boolean' },
  global: { type: 'boolean' },
};

export async function run(v, pos) {
  if (!pos[0]) throw new EavError('Uso: eav render <pasta-do-run>');
  if (v.quality && !['draft', 'looks', 'delivery', 'standard', 'high'].includes(v.quality)) throw new EavError('--quality aceita draft, looks ou delivery.');
  const result = await renderRun(pos[0], { ...v, output: v.out, requireReviewed: v.reviewed });
  const lines = [];
  if (result.status === 'done') {
    lines.push(`Vídeo pronto: ${result.video} (${result.durationSeconds}s, render em ${result.renderSeconds}s${result.networkIsolated ? ', sem rede' : ''}${result.voice ? `, voz ${result.voice.voice}` : ''})`);
    lines.push(`  folha de contato: ${result.contactSheet}`, `  legendas: ${result.captions}`, `  QA: ${result.qaReport}`);
    for (const w of result.warnings ?? []) lines.push(`  aviso [${w.rule}] ${w.scene ? `cena ${w.scene}: ` : ''}${w.message} (${w.guide})`);
  } else {
    lines.push(`Render ${result.status} na etapa ${result.step}: ${result.message}`);
    for (const e of result.errors ?? []) lines.push(typeof e === 'string' ? `  ${e}` : `  erro${e.rule ? ` [${e.rule}]` : ''} ${e.scene ? `cena ${e.scene}: ` : e.path ? `${e.path}: ` : ''}${e.message}${e.guide ? ` (${e.guide})` : ''}`);
    if (result.next) lines.push(`  ${result.next}`);
  }
  lines.push(`  resultado: ${path.join(result.run, 'result.json')}`);
  return { result, text: lines.join('\n') };
}
