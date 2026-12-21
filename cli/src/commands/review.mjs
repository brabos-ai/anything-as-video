import path from 'node:path';
import { AavError, exists } from '../lib/util.mjs';
import { check } from '../lib/pipeline.mjs';
import { specFormats } from '../lib/format.mjs';
import { buildReview, renderedSpec } from '../lib/review.mjs';

export const summary = 'Exports frames of the rendered video, each with what the narration says at that instant, for the agent to review before delivering';
export const usage = 'aav review <run-folder> [--every 2] [--max 120] [--size 480] [--formats name] [--video file.mp4] [--json]';
export const details = [
  'Writes review/ next to the video: frames/ (one JPG per moment), sheets/ (one contact sheet per scene, each tile numbered with its time),',
  'review.json and review.md. The moments are every --every seconds plus the start, middle and end of each scene, each camera stop,',
  'each item that appears and each sentence. Each frame says what the narration is saying at that instant (the word being spoken),',
  'what the camera is doing and what just appeared. review.md also lists suspects the timings reveal (an item shown far from when',
  'the narration names it, a camera that zooms in and out in a row, long silences) and the checklist of the final review (skill aav-qa).',
  'Each new render reviewed counts as a round; the skill stops at 3.',
].join('\n');
export const options = {
  every: { type: 'string' },
  max: { type: 'string' },
  size: { type: 'string' },
  formats: { type: 'string' },
  video: { type: 'string' },
  project: { type: 'boolean' },
  global: { type: 'boolean' },
};

const num = (v, name, min, max, def) => {
  if (v === undefined) return def;
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) throw new AavError(`--${name} takes a number from ${min} to ${max}.`);
  return n;
};

export async function run(v, pos) {
  if (!pos[0]) throw new AavError('Usage: aav review <run-folder>');
  const every = num(v.every, 'every', 0.25, 30, 2);
  const max = Math.round(num(v.max, 'max', 4, 600, 120));
  const size = Math.round(num(v.size, 'size', 160, 1080, 480));
  const only = v.formats ? v.formats.split(',').map((x) => x.trim()).filter(Boolean) : null;
  const c = check(pos[0], { ...v, formats: only });
  if (!c.validation.ok) throw new AavError('the spec is invalid: run "aav spec validate" and fix it first.');
  const { spec } = renderedSpec(c.spec, c.runDir);
  const main = specFormats(c.spec, c.kit)[0];
  const targets = (v.video ? [main] : only ? c.formats : [main]).map((format) => {
    const outDir = format.name === main.name ? c.runDir : path.join(c.runDir, 'formats', format.name);
    return { format, outDir, video: path.resolve(v.video && format === main ? v.video : path.join(outDir, 'video.mp4')) };
  });
  const reviews = [];
  for (const t of targets) {
    if (!exists(t.video)) throw new AavError(`no video at ${t.video}: run "aav render ${pos[0]}" first.`);
    const r = buildReview({ spec, runDir: c.runDir, video: t.video, workDir: t.outDir, kit: c.kit, format: t.format, every, max, size });
    if (r.error) throw new AavError(`could not read ${t.video}: ${r.error}`);
    reviews.push({ ...t, review: r });
  }
  const lines = [];
  for (const { outDir, review: r } of reviews) {
    const dir = path.join(outDir, 'review');
    lines.push(`Review ready (round ${r.round} of ${r.maxRounds}): ${path.join(dir, 'review.md')}`);
    lines.push(`  ${r.frames.length} frames in ${path.join(dir, 'frames')}, ${r.sheets.length} sheets in ${path.join(dir, 'sheets')}`);
    if (!r.timingMatches) lines.push(`  warning: the video lasts ${r.videoSeconds}s and the spec ${r.specSeconds}s; render again before reviewing`);
    if (r.suspects.length) {
      lines.push(`  ${r.suspects.length} suspects to look at first:`);
      for (const s of r.suspects) lines.push(`    ${s.kind} at ${s.at}s, scene ${s.scene}: ${s.detail}`);
    } else lines.push('  no suspects in the timings; still look at every sheet');
    if (r.round > r.maxRounds) lines.push(`  round ${r.round}: past the limit of ${r.maxRounds}; deliver and say what is still wrong`);
  }
  lines.push('Next: open review.md and the sheets, go through the checklist, fix the spec and render again if anything fails (skill aav-qa).');
  const first = reviews[0];
  const result = {
    status: 'done',
    step: 'review',
    review: path.join(first.outDir, 'review', 'review.md'),
    reviewJson: path.join(first.outDir, 'review', 'review.json'),
    round: first.review.round,
    maxRounds: first.review.maxRounds,
    frames: first.review.frames.length,
    sheets: first.review.sheets.map((s) => path.join(first.outDir, s.file)),
    suspects: first.review.suspects,
    timingMatches: first.review.timingMatches,
  };
  if (reviews.length > 1) result.formats = reviews.map((r) => ({ name: r.format.name, review: path.join(r.outDir, 'review', 'review.md'), suspects: r.review.suspects.length, round: r.review.round }));
  return { result, text: lines.join('\n') };
}
