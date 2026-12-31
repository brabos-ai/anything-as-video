---
name: aav-render
description: Renders the MP4 of an anything-as-video run in an isolated session, with no network, from video.spec.json. Use when the spec already passed aav spec validate.
---

# aav-render: isolated render

This session only needs the run folder. Do not open the network, do not download anything and do not read files outside the run.

1. Check the environment once per machine: `aav doctor` (if something is missing, run `aav setup` beforehand, with network, outside this session).
2. Render: `aav render <run> --offline`
   - With `voice` in the spec, the render generates the narration first (no network) and mixes the audio. The voice must match the video language (`.aav/voice/catalog.json`); without `voice.voice`, it uses the default voice for the language. If it fails at the `voice` step, run `aav setup --voice` (again, if the requested voice was not downloaded) or render with `--no-voice`.
   - `--offline` really blocks the network on Linux. Where that is not possible, the render still runs without accessing the network; `result.json` reports `networkIsolated`.
   - `--quality draft` for a quick draft, `delivery` for the final version.
   - With `format.variants` in the spec, the same video is rendered in every size listed: the main one in the run folder, each other in `formats/<name>/`. `--formats a,b` renders only those (placements, aspects or `WxH`; `aav formats` lists them). See skill `aav-social`.
   - **Incremental.** Each scene is rendered to its own silent segment in `segments/<size>/`, keyed by a hash of what it renders (picture, text, captions, assets, fonts, theme, size, fps, quality, kit and HyperFrames versions; not its position). Rendering again only renders the scenes that changed and joins all of them, drawing the progress bar and adding the sound. The join only encodes what changed, and a render with no changes keeps the video as it is (`--no-cache` rebuilds everything). You never pick the cuts: fix the spec and render. Every scene lasts a whole number of frames.
   - `--scene <id>` renders only that scene, with its sound, to `preview/<id>.mp4`: a quick look while fixing it. It does not touch `video.mp4`, `result.json` or the timeline, and runs no QA; render the whole video before delivering.
   - `--no-cache` renders every scene again (use it if a reused scene looks wrong, for example after updating Chrome or FFmpeg).
3. Read `result.json`:
   - `scenes.rendered` and `scenes.reused`: which scenes were rendered now and which came from their segments (per size in `formats[].scenes`).
   - `renderSeconds` (total) and `timings` (seconds): `plan` (validation), `voice` and `audio` once, then `timings.formats[]`, one entry per size (also with a single size), with `name`, `compose`, `sceneSetup`, `sceneRender`, `join`, `textFit`, `backgroundContrast` (0 without an agent background), `qa` and `scenes[]` (`id`, `frames`, `rendered`, `setup`, `render`, in spec order). Use it to see which stage takes the time.
   - `done`: video in `video.mp4`, captions in `captions.srt`, contact sheet in `qa/contact-sheet.png`. With several sizes, `formats` lists each one with its folder, video, contact sheet and status. Not ready to deliver yet: the planning session runs the final visual review (`aav review <run>`, skill `aav-qa`). `aav review` also reads only the run folder.
   - `failed` at the `plan` step: the spec breaks a rule; fix it in the planning session (skill `aav-plan`).
   - `failed` at the `render` step: see `logs/render.log`.
   - `failed` at the `qa` step: see `qa/qa-report.json` (skill `aav-qa`).
