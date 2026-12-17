import path from 'node:path';
import { EavError, exists, readJson } from '../lib/util.mjs';
import { kitDir } from '../lib/paths.mjs';
import { addMaterial, clock, ingestMedia, isUrl, mergeIntoSpec } from '../lib/ingest.mjs';

export const summary = 'Ingests your video, image or audio into the run: provenance, transcript, cuts and keyframes (planning session)';
export const usage = 'eav ingest <file|url> --run <run-folder> [--name <name>] [--transcript <file.srt>] [--no-transcribe] [--rights-confirmed] [--add-to-spec] [--json]';
export const details = `Copies the media into the run and records what the plan needs to quote it:
  assets/ingest/<name>.mp4|.m4a|.png     the normalized media (video as MP4 H.264 30 fps, audio as AAC)
  ingest/<name>/media.json               origin, sha256, rights, shots, passages, suggested assets/evidence/scenes
  ingest/<name>/transcript.json|.srt     timed transcript (local, offline, after "eav setup --transcribe")
  ingest/<name>/contact-sheet.jpg        contact sheet, one frame per shot (video)
A local file is the preferred path. A URL goes through the yt-dlp you installed (on PATH) and only with
--rights-confirmed, which records that you have the right to reuse the video. The URL is stored in the spec without a query.
--transcript uses a ready caption file (.srt, .vtt, .json or .txt) instead of local transcription.
--language (pt-BR or en-US) sets the transcription language; default: the run spec's language, or en-US.
With --add-to-spec, merges the suggested asset and evidence into the run's video.spec.json. The suggested
MediaClipScene scenes stay in media.json for the agent to pick the passages.`;
export const options = {
  run: { type: 'string' },
  name: { type: 'string' },
  transcript: { type: 'string' },
  noTranscribe: { type: 'boolean' },
  rightsConfirmed: { type: 'boolean' },
  addToSpec: { type: 'boolean' },
  language: { type: 'string' },
  threshold: { type: 'string' },
  project: { type: 'boolean' },
  global: { type: 'boolean' },
};

export async function run(v, pos) {
  if (!pos[0]) throw new EavError(`Usage: ${usage}`);
  if (!v.run) throw new EavError('Pass --run <run-folder> (create the run with "eav plan").');
  const runDir = path.resolve(v.run);
  if (!exists(runDir)) throw new EavError(`Run folder does not exist: ${runDir}`);
  if (!isUrl(pos[0]) && !exists(pos[0])) throw new EavError(`File not found: ${pos[0]}`);
  if (v.transcript && !exists(v.transcript)) throw new EavError(`Transcript not found: ${v.transcript}`);
  const kit = kitDir(v);
  const specFile = path.join(runDir, 'video.spec.json');
  const spec = readJson(specFile);
  const language = v.language ?? spec?.meta?.language ?? 'en-US';
  if (!['pt-BR', 'en-US'].includes(language)) throw new EavError(`--language ${language}: use pt-BR or en-US.`);
  const threshold = v.threshold ? Number(v.threshold) : 0.3;
  if (!(threshold > 0 && threshold < 1)) throw new EavError('--threshold ranges from 0 to 1 (default 0.3).');
  const logs = [];
  const m = ingestMedia({
    input: pos[0],
    runDir,
    kit,
    name: v.name,
    language,
    transcript: v.transcript ? path.resolve(v.transcript) : null,
    transcribe: !v.noTranscribe,
    rightsConfirmed: Boolean(v.rightsConfirmed),
    threshold,
    opts: v,
    log: (x) => logs.push(x),
  });
  addMaterial(runDir, m);
  let merged = null;
  if (v.addToSpec) {
    if (!spec) throw new EavError(`--add-to-spec needs ${specFile}.`);
    merged = mergeIntoSpec(specFile, m.suggested);
  }
  const a = m.asset;
  const lines = [`Media ingested: ${m.kind} ${m.source.name}${a.duration ? `, ${a.duration}s` : ''}${a.width ? `, ${a.width}x${a.height}` : ''}${m.kind !== 'image' ? (a.hasAudio ? ', with audio' : ', no audio') : ''}`];
  lines.push(`  asset ${a.id}: ${a.path} (origin ${m.source.origin}, sha256 ${m.source.sha256.slice(0, 12)}…)`);
  if (m.transcript) lines.push(`  transcript (${m.transcript.engine}): ${m.transcript.segments} segment(s) in ${m.transcript.srt}`);
  if (m.shots.length) lines.push(`  ${m.shots.length} shot(s); contact sheet: ${m.contactSheet ?? 'not generated'}`);
  if (m.passages.length) {
    lines.push('  passages to quote:');
    for (const p of m.passages.slice(0, 8)) lines.push(`    ${p.id} ${clock(p.start)} to ${clock(p.end)}${p.text ? `: ${p.text.slice(0, 70)}${p.text.length > 70 ? '…' : ''}` : ''}`);
  }
  lines.push(`  details and suggested scenes: ${m.file}`);
  if (merged) lines.push(`  spec: merged ${merged.assets} asset(s) and ${merged.evidence} evidence item(s)`);
  for (const w of m.warnings) lines.push(`  warning: ${w}`);
  return { result: { ...m, merged, run: runDir }, text: lines.join('\n'), exit: 0 };
}
