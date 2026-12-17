import path from 'node:path';
import { EavError, exists } from '../lib/util.mjs';
import { kitDir } from '../lib/paths.mjs';
import { requireEngine } from '../lib/engine.mjs';
import { addMaterial, loadCaptureScript, mergeIntoSpec, runCapture } from '../lib/capture.mjs';

export const summary = 'Captures the screen of a running system with Playwright: screenshots, recording and click boxes (planning session)';
export const usage = 'eav capture <script.json> --run <run-folder> [--add-to-spec] [--no-record] [--json]';
export const details = `Starts the script's app (app.start) or opens app.url, follows the steps in a local Chromium with a fixed viewport and writes:
  assets/capture/<name>-<id>.png         one screenshot per "screenshot" step
  assets/capture/<name>-recording.mp4    the whole flow (unless --no-record)
  capture/<name>/capture.json            steps, timings, click boxes and suggested assets, evidence and scenes
By default it only talks to the app itself (network: "local"); everything else is blocked and listed. Password fields,
[data-eav-mask], the "mask" selectors and steps with "secret" are masked in screenshots and in the recording.
Use test data; for a value that cannot stay in the script, use "valueEnv". Schema: schemas/capture.schema.json.
With --add-to-spec, merges the suggested assets and evidence into the run video.spec.json.`;
export const options = {
  run: { type: 'string' },
  addToSpec: { type: 'boolean' },
  noRecord: { type: 'boolean' },
  project: { type: 'boolean' },
  global: { type: 'boolean' },
};

export async function run(v, pos) {
  if (!pos[0]) throw new EavError(`Usage: ${usage}`);
  if (!exists(pos[0])) throw new EavError(`Script not found: ${pos[0]}`);
  if (!v.run) throw new EavError('Pass --run <run-folder> (create the run with "eav plan").');
  const runDir = path.resolve(v.run);
  if (!exists(runDir)) throw new EavError(`Run folder does not exist: ${runDir}`);
  const kit = kitDir(v);
  const engine = requireEngine(v);
  const { script, scriptFile, scriptDir } = loadCaptureScript(pos[0], kit);
  const logs = [];
  const cap = await runCapture({ script, scriptFile, scriptDir, runDir, engine, record: !v.noRecord, log: (m) => logs.push(m) });
  addMaterial(runDir, cap);
  let merged = null;
  const specFile = path.join(runDir, 'video.spec.json');
  if (v.addToSpec && cap.status === 'done') {
    if (!exists(specFile)) throw new EavError(`--add-to-spec needs ${specFile}.`);
    merged = mergeIntoSpec(specFile, cap.suggested);
  }
  const lines = [];
  if (cap.status === 'done') {
    lines.push(`Capture done: ${cap.screenshots.length} screenshot(s)${cap.recording ? `, ${cap.recording.duration}s recording` : ''} (${cap.media.width}x${cap.media.height})`);
    for (const s of cap.screenshots) lines.push(`  screenshot ${s.asset}: ${s.path}`);
    if (cap.recording) lines.push(`  recording ${cap.recording.asset}: ${cap.recording.path}`);
    lines.push(`  details and suggested scenes: ${path.join(cap.file)}`);
    if (merged) lines.push(`  spec: merged ${merged.assets} asset(s) and ${merged.evidence} evidence item(s)`);
  } else {
    lines.push(`Capture failed at step ${cap.failure.step + 1} (${cap.failure.action}${cap.failure.selector ? ` ${cap.failure.selector}` : ''}): ${cap.failure.message}`);
    if (cap.failure.screenshot) lines.push(`  screen at the moment of failure: ${cap.failure.screenshot}`);
  }
  for (const b of cap.network.blocked) lines.push(`  blocked (network): ${b.host} x${b.count}`);
  return { result: { ...cap, merged, run: runDir }, text: lines.join('\n'), exit: cap.status === 'done' ? 0 : 1 };
}
