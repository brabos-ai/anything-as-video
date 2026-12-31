import path from 'node:path';
import { AavError, exists } from '../lib/util.mjs';
import { check } from '../lib/pipeline.mjs';
import { specFormats } from '../lib/format.mjs';
import { buildReview, renderedSpec } from '../lib/review.mjs';
import { resolveEngine } from '../lib/engine.mjs';

export const summary = 'Exports frames of the rendered video, each with what the narration says at that instant, for the agent to review before delivering';
export const usage = 'aav review <run-folder> [--every 2] [--from 10 --to 15] [--max 120] [--size 480] [--no-scan] [--formats name] [--video file.mp4] [--json]';
export const details = [
  'Writes review/ next to the video: frames/ (one JPG per moment), sheets/ (one contact sheet per scene, each tile numbered with its time),',
  'targets/ (the source media with every highlight, click, zoom and media step box in orange and every element the capture found in green),',
  'scan/ (strips with the frames around each finding of the frame scan), review.json and review.md.',
  'Moments: every --every seconds (2 by default; any fraction, down to 0.1) plus the start, middle and end of each scene, each sentence,',
  'each element starting to come in, fully in, starting to leave and gone (read from the composition), each camera move, and the start,',
  'peak and end of each pointing effect with the moment the narration names it. Moments closer than 0.2 s share one frame.',
  'Frame scan: every frame of the video is decoded at a small size to find blinks of one to three frames, moves that shake (jitter:',
  'frames stepping back during a pan or a zoom), flat frames and abrupt jumps',
  'inside a scene (--no-scan skips it). --from/--to keep only a stretch (seconds of the video), to look closer at one part with a small --every.',
  'Without an explicit --every, a long video caps at --max frames by thinning the plain interval frames; an explicit --every is never thinned.',
  'Each frame says the word being spoken at that instant, the camera and what is on screen. review.md lists the suspects (out of sync,',
  'off target, camera bounce, blink, jitter, flat frame, jump, silence) and the checklist of the final review (skill aav-qa).',
  'After a partial render (scenes reused), it also lists the scenes rendered again and takes the frame before and after every splice.',
  'Each new render reviewed counts as a round; the skill stops at 3.',
].join('\n');
export const options = {
  every: { type: 'string' },
  from: { type: 'string' },
  to: { type: 'string' },
  noScan: { type: 'boolean' },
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
  const every = num(v.every, 'every', 0.1, 30, 2);
  const max = Math.round(num(v.max, 'max', 4, 2000, 120));
  const from = num(v.from, 'from', 0, 36000, 0);
  const to = num(v.to, 'to', 0, 36000, Infinity);
  if (to <= from) throw new AavError('--to must come after --from.');
  const size = Math.round(num(v.size, 'size', 160, 1080, 480));
  const only = v.formats ? v.formats.split(',').map((x) => x.trim()).filter(Boolean) : null;
  const c = await check(pos[0], { ...v, formats: only });
  // the review only reads: a spec that does not validate (a missing asset, say) still has its scenes and times
  if (!c.validation.ok && !c.spec?.scenes?.length) throw new AavError('the spec has no scenes: run "aav spec validate" and fix it first.');
  const { spec } = renderedSpec(c.spec, c.runDir);
  const main = specFormats(c.spec, c.kit)[0];
  const targets = (v.video ? [main] : only ? c.formats : [main]).map((format) => {
    const outDir = format.name === main.name ? c.runDir : path.join(c.runDir, 'formats', format.name);
    return { format, outDir, video: path.resolve(v.video && format === main ? v.video : path.join(outDir, 'video.mp4')) };
  });
  const engine = resolveEngine({ project: v.project, global: v.global });
  const reviews = [];
  for (const t of targets) {
    if (!exists(t.video)) throw new AavError(`no video at ${t.video}: run "aav render ${pos[0]}" first.`);
    const r = await buildReview({ spec, runDir: c.runDir, video: t.video, workDir: t.outDir, kit: c.kit, format: t.format, engine, compDir: path.join(t.outDir, 'composition'), every, explicit: v.every !== undefined, from, to, max, size, scan: !v.noScan, notes: c.validation.ok ? [] : [`the spec does not validate (${c.validation.errors.length} errors, see aav spec validate); scenes that depend on what is missing are reviewed from the frames only`] });
    if (r.error) throw new AavError(`could not read ${t.video}: ${r.error}`);
    reviews.push({ ...t, review: r });
  }
  const lines = [];
  for (const { outDir, review: r } of reviews) {
    const dir = path.join(outDir, 'review');
    lines.push(`Review ready (round ${r.round} of ${r.maxRounds}): ${path.join(dir, 'review.md')}`);
    lines.push(`  ${r.frames.length} frames in ${path.join(dir, 'frames')}, ${r.sheets.length} sheets in ${path.join(dir, 'sheets')}${r.targetMaps.length ? `, ${r.targetMaps.length} target maps in ${path.join(dir, 'targets')}` : ''}`);
    lines.push(`  ${r.elements.length} element entrances, exits and moves, ${r.effects.length} pointing effects${r.scan && !r.scan.error ? `, ${r.scan.frames} frames scanned` : ''}`);
    if (r.incremental) lines.push(`  partial render: look first at the scenes rendered again (${r.incremental.rendered.join(', ')}) and at the ${r.incremental.splices.length} splices (review.md, "Partial render")`);
    for (const n of r.notes) lines.push(`  note: ${n}`);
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
    effects: first.review.effects.length,
    elements: first.review.elements.length,
    scannedFrames: first.review.scan?.frames ?? null,
    targetMaps: first.review.targetMaps.map((m) => path.join(first.outDir, m.file)),
    notes: first.review.notes,
    incremental: first.review.incremental ?? null,
  };
  if (reviews.length > 1) result.formats = reviews.map((r) => ({ name: r.format.name, review: path.join(r.outDir, 'review', 'review.md'), suspects: r.review.suspects.length, round: r.review.round }));
  return { result, text: lines.join('\n') };
}
