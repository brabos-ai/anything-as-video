import path from 'node:path';
import { AavError } from '../lib/util.mjs';
import { check, voicedDirection } from '../lib/pipeline.mjs';
import { qaVideo } from '../lib/qa.mjs';
import { resolveEngine } from '../lib/engine.mjs';
import { textFit } from '../lib/text-fit.mjs';
import { backgroundContrast } from '../lib/bg-contrast.mjs';
import { hasAgentBackground } from '../lib/background.mjs';
import { formatIssues } from './spec.mjs';
import { exists } from '../lib/util.mjs';
import { specFormats } from '../lib/format.mjs';
import { validateSpec } from '../lib/spec.mjs';
import { renderedSpec } from '../lib/review.mjs';
import { specHash } from '../lib/voice.mjs';
import { quantizeSpec } from '../lib/timing.mjs';

export const summary = 'Checks a run: the spec\'s direction rules and, if there is a video, the file, frames, contact sheet and secrets';
export const usage = 'aav qa <run-folder|video.spec.json> [--spec-only] [--video file.mp4] [--formats a,b] [--json]';
export const details = 'Checks the spec\'s own size (video.mp4) and every other size rendered in formats/<name>/ (or only the ones in --formats). With a video, scene-boundaries checks that every scene starts on its frame (1 frame of tolerance) and speech-sync that it starts speaking on time (0.1 s).';
export const options = { specOnly: { type: 'boolean' }, video: { type: 'string' }, formats: { type: 'string' }, project: { type: 'boolean' }, global: { type: 'boolean' } };

export async function run(v, pos) {
  if (!pos[0]) throw new AavError('Usage: aav qa <run-folder>');
  const only = v.formats ? v.formats.split(',').map((x) => x.trim()).filter(Boolean) : null;
  const c = await check(pos[0], { ...v, formats: only });
  let targets = [];
  let spec = c.spec;
  if (c.validation.ok) {
    const main = specFormats(c.spec, c.kit)[0];
    // The spec's own size sits in the run folder; the others in formats/<name>/. --video checks one file as the main size.
    targets = (v.video ? [main] : c.formats ?? [main])
      .map((format) => ({ format, outDir: format.name === main.name ? c.runDir : path.join(c.runDir, 'formats', format.name) }))
      .map((t) => ({ ...t, video: path.resolve(v.video && t.format === main ? v.video : path.join(t.outDir, 'video.mp4')) }))
      .filter((t, i, all) => all.length === 1 || exists(t.video));
    // with a voice, the render stretched each scene to fit its speech: check the video against those durations
    const real = renderedSpec(c.spec, c.runDir);
    spec = real.spec;
    // the warnings too, in place of the estimated ones, if there is a video and this very spec made its timeline
    if (real.timeline && !real.errors.length && targets.some((t) => exists(t.video)) && real.timeline.specHash === specHash(quantizeSpec(c.spec))) {
      c.direction = voicedDirection(c, spec);
      const { warnings } = validateSpec(c.spec, { kit: c.kit, runDir: c.runDir, rendered: spec.scenes });
      c.validation.warnings = warnings.filter((w) => w.code !== 'anchor-until');
    }
  }
  if (!c.validation.ok || v.specOnly) {
    const ok = c.validation.ok && c.direction.ok;
    return {
      result: { status: ok ? 'done' : 'failed', step: 'qa', schema: c.validation, direction: c.direction },
      text: [ok ? `Direction ok (${c.direction.warnings.length} warnings)` : 'The spec breaks rules:', ...formatIssues(c)].join('\n'),
    };
  }
  const engine = resolveEngine({ project: v.project, global: v.global });
  const reports = [];
  for (const t of targets) {
    const fit = await textFit({ runDir: c.runDir, engine, compDir: path.join(t.outDir, 'composition'), zones: t.format.zones, warnZones: t.format.warnZones });
    const contrast = hasAgentBackground(spec) ? await backgroundContrast({ runDir: c.runDir, engine, compDir: path.join(t.outDir, 'composition'), fps: spec.format.fps ?? 30 }) : null;
    const report = qaVideo({ spec, runDir: c.runDir, video: t.video, direction: c.direction, kit: c.kit, textFit: fit, contrast, format: t.format, outDir: t.outDir });
    reports.push({ ...t, report });
  }
  const lines = [];
  for (const { format, video, report } of reports) {
    lines.push(`QA ${report.status === 'passed' ? 'passed' : 'failed'}: ${video}${reports.length > 1 ? ` (${format.label})` : ''}`);
    for (const ch of report.checks) lines.push(`  ${ch.ok ? 'ok' : ch.level === 'error' ? 'FAIL' : 'warning'} ${ch.id}: ${ch.detail}`);
  }
  lines.push(...formatIssues(c));
  const passed = reports.every((r) => r.report.status === 'passed');
  const first = reports[0];
  const result = { status: passed ? 'done' : 'failed', step: 'qa', report: path.join(first.outDir, 'qa', 'qa-report.json'), ...first.report };
  if (reports.length > 1) result.formats = reports.map((r) => ({ name: r.format.name, label: r.format.label, status: r.report.status, report: path.join(r.outDir, 'qa', 'qa-report.json') }));
  return { result, text: lines.join('\n') };
}
