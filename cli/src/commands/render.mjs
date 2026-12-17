import path from 'node:path';
import { EavError } from '../lib/util.mjs';
import { renderRun } from '../lib/pipeline.mjs';

export const summary = 'Validates, composes, renders the MP4 and runs QA (no network; use --offline to truly isolate the network)';
export const usage = 'eav render <run-folder> [--out video.mp4] [--quality draft|looks|delivery] [--offline] [--no-voice] [--force] [--json]';
export const details = 'Reads only the run folder. With voice in the spec, narrates each scene with local Kokoro (no network) and stretches the scene until the speech fits. Writes video.mp4, captions.srt, audio/, qa/qa-report.json, qa/contact-sheet.png and result.json.';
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
  if (!pos[0]) throw new EavError('Usage: eav render <run-folder>');
  if (v.quality && !['draft', 'looks', 'delivery', 'standard', 'high'].includes(v.quality)) throw new EavError('--quality accepts draft, looks or delivery.');
  const result = await renderRun(pos[0], { ...v, output: v.out, requireReviewed: v.reviewed });
  const lines = [];
  if (result.status === 'done') {
    lines.push(`Video ready: ${result.video} (${result.durationSeconds}s, rendered in ${result.renderSeconds}s${result.networkIsolated ? ', no network' : ''}${result.voice ? `, voice ${result.voice.voice}` : ''})`);
    lines.push(`  contact sheet: ${result.contactSheet}`, `  captions: ${result.captions}`, `  QA: ${result.qaReport}`);
    for (const w of result.warnings ?? []) lines.push(`  warning [${w.rule}] ${w.scene ? `scene ${w.scene}: ` : ''}${w.message} (${w.guide})`);
  } else {
    lines.push(`Render ${result.status} at step ${result.step}: ${result.message}`);
    for (const e of result.errors ?? []) lines.push(typeof e === 'string' ? `  ${e}` : `  error${e.rule ? ` [${e.rule}]` : ''} ${e.scene ? `scene ${e.scene}: ` : e.path ? `${e.path}: ` : ''}${e.message}${e.guide ? ` (${e.guide})` : ''}`);
    if (result.next) lines.push(`  ${result.next}`);
  }
  lines.push(`  result: ${path.join(result.run, 'result.json')}`);
  return { result, text: lines.join('\n') };
}
