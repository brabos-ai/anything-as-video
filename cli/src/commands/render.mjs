import path from 'node:path';
import { AavError } from '../lib/util.mjs';
import { renderRun } from '../lib/pipeline.mjs';

export const summary = 'Validates, composes, renders the MP4 and runs QA (no network; use --offline to truly isolate the network)';
export const usage = 'aav render <run-folder> [--formats instagram-reels,4:5,1080x1620] [--out video.mp4] [--quality draft|looks|delivery] [--offline] [--no-voice] [--force] [--json]';
export const details = 'Reads only the run folder. With voice in the spec, narrates each scene with local Kokoro (no network) and stretches the scene until the speech fits. Writes video.mp4, captions.srt, audio/, qa/qa-report.json, qa/contact-sheet.png and result.json. Then run aav review for the final look at the frames. The spec\'s format.variants (or --formats, a comma list of placements, aspects or WxH sizes) render the same video in more sizes, each in formats/<name>/ with its own video, captions and QA; the narration is made once. aav formats lists the sizes.';
export const options = {
  out: { type: 'string' },
  quality: { type: 'string' },
  offline: { type: 'boolean', env: 'AAV_OFFLINE' },
  force: { type: 'boolean' },
  noVoice: { type: 'boolean' },
  workers: { type: 'string' },
  formats: { type: 'string' },
  reviewed: { type: 'boolean' },
  project: { type: 'boolean' },
  global: { type: 'boolean' },
};

export async function run(v, pos) {
  if (!pos[0]) throw new AavError('Usage: aav render <run-folder>');
  if (v.quality && !['draft', 'looks', 'delivery', 'standard', 'high'].includes(v.quality)) throw new AavError('--quality accepts draft, looks or delivery.');
  const formats = v.formats ? v.formats.split(',').map((x) => x.trim()).filter(Boolean) : null;
  const result = await renderRun(pos[0], { ...v, formats, output: v.out, requireReviewed: v.reviewed });
  const lines = [];
  if (result.formats) {
    lines.push(`${result.status === 'done' ? 'Videos ready' : 'Render finished with failures'}: ${result.message} (${result.durationSeconds}s each, rendered in ${result.renderSeconds}s${result.voice ? `, voice ${result.voice.voice}` : ''})`);
    for (const f of result.formats) {
      lines.push(`  ${f.status === 'done' ? 'ok  ' : 'FAIL'} ${f.label.includes(`${f.width}x${f.height}`) ? f.label : `${f.label} ${f.width}x${f.height}`}: ${f.video ?? f.message}`);
      if (f.contactSheet) lines.push(`       contact sheet: ${f.contactSheet}`);
      for (const e of f.errors ?? []) lines.push(`       ${e}`);
      for (const w of f.warnings ?? []) lines.push(`       warning ${w}`);
    }
    for (const w of result.warnings ?? []) lines.push(`  warning [${w.rule}] ${w.scene ? `scene ${w.scene}: ` : ''}${w.message} (${w.guide})`);
    if (result.status === 'done') lines.push(`  next: aav review ${result.run} (final look at the frames before delivering)`);
  } else if (result.status === 'done') {
    lines.push(`Video ready: ${result.video} (${result.durationSeconds}s, rendered in ${result.renderSeconds}s${result.networkIsolated ? ', no network' : ''}${result.voice ? `, voice ${result.voice.voice}` : ''})`);
    lines.push(`  contact sheet: ${result.contactSheet}`, `  captions: ${result.captions}`, `  QA: ${result.qaReport}`, `  next: aav review ${result.run} (final look at the frames before delivering)`);
    for (const w of result.warnings ?? []) lines.push(`  warning [${w.rule}] ${w.scene ? `scene ${w.scene}: ` : ''}${w.message} (${w.guide})`);
  } else {
    lines.push(`Render ${result.status} at step ${result.step}: ${result.message}`);
    for (const e of result.errors ?? []) lines.push(typeof e === 'string' ? `  ${e}` : `  error${e.rule ? ` [${e.rule}]` : ''} ${e.scene ? `scene ${e.scene}: ` : e.path ? `${e.path}: ` : ''}${e.message}${e.guide ? ` (${e.guide})` : ''}`);
    if (result.next) lines.push(`  ${result.next}`);
  }
  lines.push(`  result: ${path.join(result.run, 'result.json')}`);
  return { result, text: lines.join('\n') };
}
