---
name: eav-ingest-media
description: Brings the user's videos, reels, images and audio into an everything-as-video run with eav ingest (recorded source, local transcription, shot cuts, keyframes and quotable passages), so the video can quote and explain that media. Use in the planning session when the person gives a media file or a video link as input.
---

# eav-ingest-media: the user's media as input

Runs only in the **planning session**. The render stays offline: it uses the files the ingestion left in `assets/ingest/`.

## Before ingesting

- **Local file first.** Ask for the file when you can. Images (`.png`, `.jpg`, `.webp`), video (`.mp4`, `.mov`, `.webm`, `.mkv`) and audio (`.mp3`, `.m4a`, `.wav`, `.ogg`, `.flac`) all work.
- **Links only with confirmation.** To download from a link, ask whether the person may use that content (it is theirs, licensed or authorized) and only then run with `--rights-confirmed`. The download uses the `yt-dlp` they installed themselves; eav does not install it or look for another way to download.
- **Local transcription.** `eav setup --transcribe` installs sherpa-onnx and the Whisper small model once (downloaded from GitHub, pinned sha256). Without it, pass the captions the person already has with `--transcript file.srt` (or `.vtt`, `.json`, `.txt`), or ingest without speech using `--no-transcribe`.

## 1. Ingest

```
eav ingest <file|url> --run <run> [--name name] [--transcript captions.srt] [--rights-confirmed] [--add-to-spec]
```

Output, per name:

- `assets/ingest/<name>.mp4` (normalized video: H.264, 30 fps, AAC sound), `.m4a` (audio) or the copied image.
- `ingest/<name>/media.json`: source (`source`: file or URL without tracking, sha256 of the original, rights, date, tool), transcript, shots (detected cuts), keyframes, contact sheet, quotable passages (`passages`) and warnings.
- `ingest/<name>/transcript.srt` and `transcript.json`, `ingest/<name>/contact-sheet.jpg` and `frames/` (keyframes).
- For audio, a waveform in `assets/ingest/<name>-waveform.png`, used as the scene image.
- `--add-to-spec` merges the asset and evidence into `video.spec.json`; the suggested scenes stay in `media.json` (`suggested.scenes`) for you to choose from.

## 2. Watch before you write

- Look at the contact sheet and read the whole transcript. Automatic transcription gets proper names and technical terms wrong: check the passage you will quote and fix the text in the scene's `transcript`.
- Write the claims about the media as `observed`, with `ref.material` = `ingest-<name>` and `ref.time` = `"start-end"` in seconds of the original media. `eav ingest` already suggests one per passage.
- A secret warning in the transcript: do not quote that passage.

## 3. Build the clip breakdown

Format `clip-breakdown` (`direction/formats.md`): quoted segment, pause, explanation, next segment.

- `MediaClipScene` with `media` = asset id, `mediaStart`/`mediaEnd` in seconds of the media, `audio: "original"`, no `narration`. Cut at the end of a sentence; 4 to 15 s (warning above 20).
- `notes` (up to 4, with `at` relative to the scene) to point out what to watch; `quote` to highlight a sentence; `transcript` (times relative to the scene) becomes the captions for the segment.
- After each segment, a narrated scene that explains the mechanics, with the same evidence.
- `frame: "auto"` puts a portrait video in a phone frame. The "original clip" badge and the timestamp appear on their own.
- Check with `eav spec validate <run>` and `eav qa <run> --spec-only`. Common errors: `media-provenance` (media without a source), `clip-audio-narration` (narration over the original sound; use `audio: "muted"` if you need to talk over the picture).
