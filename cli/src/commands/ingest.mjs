import fs from 'node:fs';
import path from 'node:path';
import { EavError, exists, readJson } from '../lib/util.mjs';
import { kitDir } from '../lib/paths.mjs';
import { addMaterial, clock, folderInputs, ingestMedia, isUrl, mergeIntoSpec, readInputList, ROLES } from '../lib/ingest.mjs';

export const summary = 'Ingests your video, image or audio into the run: provenance, transcript, cuts and keyframes (planning session)';
export const usage = 'eav ingest <file|url|folder>... --run <run-folder> [--list <list.txt|list.json>] [--role quote|material] [--description <text>] [--name <name>] [--transcript <file.srt>] [--no-transcribe] [--rights-confirmed] [--add-to-spec] [--json]';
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
scenes stay in media.json for the agent to pick and place.

Several files at once: pass several paths, a folder (its videos, images and audio, by name) or --list, a text
file with one path per line ("photos/logo.png  # the company logo") or JSON ([{ "file", "role", "description" }]).
--role says what the media is for:
  quote     (default) a source to quote: shown as a MediaClipScene with its source badge and evidence
  material  your logo, photos, prints or short videos that illustrate the explanation: the plan decides where
            they go (MediaScene, TitleScene logo, a scene background); a video gets one MediaScene suggestion
            per keyframe that plays the shot and pauses on that frame
--description tells the plan what the media shows (kept in the asset). --name only works with one file.`;
export const options = {
  run: { type: 'string' },
  name: { type: 'string' },
  transcript: { type: 'string' },
  noTranscribe: { type: 'boolean' },
  rightsConfirmed: { type: 'boolean' },
  addToSpec: { type: 'boolean' },
  list: { type: 'string' },
  role: { type: 'string' },
  description: { type: 'string' },
  language: { type: 'string' },
  threshold: { type: 'string' },
  project: { type: 'boolean' },
  global: { type: 'boolean' },
};

function inputs(v, pos) {
  const items = [];
  for (const p of pos) {
    if (!isUrl(p) && exists(p) && fs.statSync(p).isDirectory()) {
      const files = folderInputs(p);
      if (!files.length) throw new EavError(`No video, image or audio in folder: ${p}`);
      for (const input of files) items.push({ input });
    } else items.push({ input: p });
  }
  if (v.list) {
    if (!exists(v.list)) throw new EavError(`List not found: ${v.list}`);
    items.push(...readInputList(v.list));
  }
  return items;
}

export async function run(v, pos) {
  if (!pos.length && !v.list) throw new EavError(`Usage: ${usage}`);
  if (!v.run) throw new EavError('Pass --run <run-folder> (create the run with "eav plan").');
  const runDir = path.resolve(v.run);
  if (!exists(runDir)) throw new EavError(`Run folder does not exist: ${runDir}`);
  if (v.role !== undefined && !ROLES.includes(v.role)) throw new EavError(`--role ${v.role}: use ${ROLES.join(' or ')}.`);
  const items = inputs(v, pos);
  if (!items.length) throw new EavError(`Usage: ${usage}`);
  for (const it of items) if (!isUrl(it.input) && !exists(it.input)) throw new EavError(`File not found: ${it.input}`);
  if (v.name && items.length > 1) throw new EavError('--name works with one file; a list can give each item its own "name".');
  if (v.transcript && items.length > 1) throw new EavError('--transcript works with one file.');
  if (v.transcript && !exists(v.transcript)) throw new EavError(`Transcript not found: ${v.transcript}`);
  const kit = kitDir(v);
  const specFile = path.join(runDir, 'video.spec.json');
  const spec = readJson(specFile);
  if (v.addToSpec && !spec) throw new EavError(`--add-to-spec needs ${specFile}.`);
  const language = v.language ?? spec?.meta?.language ?? 'en-US';
  if (!['pt-BR', 'en-US'].includes(language)) throw new EavError(`--language ${language}: use pt-BR or en-US.`);
  const threshold = v.threshold ? Number(v.threshold) : 0.3;
  if (!(threshold > 0 && threshold < 1)) throw new EavError('--threshold ranges from 0 to 1 (default 0.3).');
  const logs = [];
  const done = [];
  for (const it of items) {
    const m = ingestMedia({
      input: it.input,
      runDir,
      kit,
      name: it.name ?? v.name,
      language,
      transcript: v.transcript ? path.resolve(v.transcript) : null,
      transcribe: !v.noTranscribe,
      rightsConfirmed: Boolean(v.rightsConfirmed),
      threshold,
      role: it.role ?? v.role ?? 'quote',
      description: it.description ?? v.description ?? null,
      opts: v,
      log: (x) => logs.push(x),
    });
    addMaterial(runDir, m);
    let merged = null;
    if (v.addToSpec) merged = mergeIntoSpec(specFile, m.suggested);
    done.push({ m, merged });
  }
  const lines = [];
  for (const { m, merged } of done) lines.push(...describe(m, merged));
  if (done.length === 1) {
    const { m, merged } = done[0];
    return { result: { ...m, merged, run: runDir }, text: lines.join('\n'), exit: 0 };
  }
  lines.push(`${done.length} file(s) ingested.`);
  return { result: { items: done.map(({ m, merged }) => ({ ...m, merged })), run: runDir }, text: lines.join('\n'), exit: 0 };
}

function describe(m, merged) {
  const a = m.asset;
  const lines = [`Media ingested: ${m.kind} ${m.source.name}${a.duration ? `, ${a.duration}s` : ''}${a.width ? `, ${a.width}x${a.height}` : ''}${m.kind !== 'image' ? (a.hasAudio ? ', with audio' : ', no audio') : ''}${m.role === 'material' ? ' (material)' : ''}`];
  lines.push(`  asset ${a.id}: ${a.path} (origin ${m.source.origin}, sha256 ${m.source.sha256.slice(0, 12)}…)`);
  if (m.description) lines.push(`  description: ${m.description}`);
  if (m.transcript) lines.push(`  transcript (${m.transcript.engine}): ${m.transcript.segments} segment(s) in ${m.transcript.srt}`);
  if (m.shots.length) lines.push(`  ${m.shots.length} shot(s); contact sheet: ${m.contactSheet ?? 'not generated'}`);
  if (m.role === 'material' && m.keyframes?.length) lines.push(`  ${m.keyframes.length} keyframe(s) to pause on: ${m.dir}/frames/`);
  if (m.role !== 'material' && m.passages.length) {
    lines.push('  passages to quote:');
    for (const p of m.passages.slice(0, 8)) lines.push(`    ${p.id} ${clock(p.start)} to ${clock(p.end)}${p.text ? `: ${p.text.slice(0, 70)}${p.text.length > 70 ? '…' : ''}` : ''}`);
  }
  lines.push(`  details and suggested scenes: ${m.file}`);
  if (merged) lines.push(`  spec: merged ${merged.assets} asset(s) and ${merged.evidence} evidence item(s)`);
  for (const w of m.warnings) lines.push(`  warning: ${w}`);
  return lines;
}
