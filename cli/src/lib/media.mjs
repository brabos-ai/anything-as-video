import fs from 'node:fs';
import path from 'node:path';
import { run } from './util.mjs';

export const VIDEO_EXT = new Set(['.mp4', '.webm', '.mov']);
export const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.svg']);
export const AUDIO_EXT = new Set(['.mp3', '.wav', '.m4a', '.ogg', '.oga', '.aac', '.flac', '.opus']);
/** Extensions that eav ingest accepts as input (video becomes a normalized .mp4). */
export const INGEST_VIDEO_EXT = new Set(['.mp4', '.webm', '.mov', '.mkv', '.m4v', '.avi']);

export function mediaKind(file) {
  const ext = path.extname(file).toLowerCase();
  if (VIDEO_EXT.has(ext)) return 'video';
  if (IMAGE_EXT.has(ext)) return 'image';
  if (AUDIO_EXT.has(ext)) return 'audio';
  return null;
}

function pngSize(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const b = Buffer.alloc(24);
    fs.readSync(fd, b, 0, 24, 0);
    if (b.toString('ascii', 12, 16) !== 'IHDR') return null;
    return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  } finally {
    fs.closeSync(fd);
  }
}

/** Width, height, duration and whether it has audio, for a local image, video or audio file (ffprobe, with direct PNG reading as a fallback). */
export function probeMedia(file) {
  const kind = mediaKind(file);
  const out = { kind, width: null, height: null, duration: null, hasAudio: false };
  const r = run('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,width,height:format=duration', '-of', 'json', file]);
  if (r.status === 0) {
    try {
      const j = JSON.parse(r.stdout);
      const v = (j.streams ?? []).find((s) => s.codec_type === 'video');
      out.width = v?.width ?? null;
      out.height = v?.height ?? null;
      out.hasAudio = (j.streams ?? []).some((s) => s.codec_type === 'audio');
      const d = Number(j.format?.duration);
      if ((kind === 'video' || kind === 'audio') && Number.isFinite(d)) out.duration = d;
    } catch {}
  }
  if (kind === 'audio') {
    out.width = null;
    out.height = null;
  }
  if (!out.width && path.extname(file).toLowerCase() === '.png') Object.assign(out, pngSize(file) ?? {});
  return out;
}

/** Extracts a frame from a video as JPEG. Returns true on success. */
export function extractFrame(video, at, out) {
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const r = run('ffmpeg', ['-v', 'error', '-nostdin', '-y', '-ss', String(Math.max(0, at)), '-i', video, '-frames:v', '1', '-q:v', '3', out]);
  return r.status === 0 && fs.existsSync(out);
}
