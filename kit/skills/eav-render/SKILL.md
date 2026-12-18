---
name: eav-render
description: Renders the MP4 of an everything-as-video run in an isolated session, with no network, from video.spec.json. Use when the spec already passed eav spec validate.
---

# eav-render: isolated render

This session only needs the run folder. Do not open the network, do not download anything and do not read files outside the run.

1. Check the environment once per machine: `eav doctor` (if something is missing, run `eav setup` beforehand, with network, outside this session).
2. Render: `eav render <run> --offline`
   - With `voice` in the spec, the render generates the narration first (no network) and mixes the audio. The voice must match the video language (`.eav/voice/catalog.json`); without `voice.voice`, it uses the default voice for the language. If it fails at the `voice` step, run `eav setup --voice` (again, if the requested voice was not downloaded) or render with `--no-voice`.
   - `--offline` really blocks the network on Linux. Where that is not possible, the render still runs without accessing the network; `result.json` reports `networkIsolated`.
   - `--quality draft` for a quick draft, `delivery` for the final version.
   - With `format.variants` in the spec, the same video is rendered in every size listed: the main one in the run folder, each other in `formats/<name>/`. `--formats a,b` renders only those (placements, aspects or `WxH`; `eav formats` lists them). See skill `eav-social`.
3. Read `result.json`:
   - `done`: video in `video.mp4`, captions in `captions.srt`, contact sheet in `qa/contact-sheet.png`. With several sizes, `formats` lists each one with its folder, video, contact sheet and status.
   - `failed` at the `plan` step: the spec breaks a rule; fix it in the planning session (skill `eav-plan`).
   - `failed` at the `render` step: see `logs/render.log`.
   - `failed` at the `qa` step: see `qa/qa-report.json` (skill `eav-qa`).
