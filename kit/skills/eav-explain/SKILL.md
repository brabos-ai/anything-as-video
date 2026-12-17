---
name: eav-explain
description: Explains anything (PR, feature, log, theory, reel, spreadsheet, chat) in an MP4 video rendered locally with everything-as-video. Use when the person asks for a video explaining something, or says "explain this in a video".
---

# eav-explain: from request to video

You orchestrate two sessions. This one is the **planning session** (it may use the network, Playwright and tools). The render happens later, in an **isolated session** that only sees the run folder.

## Flow

1. **Understand the request.** What should the person know by the end of the video? Who is it for? If something essential is missing, ask once.
2. **Create the run** with everything they gave you (files, folders, URLs, text):
   - PR in a local repository: `eav plan --pr base..head --repo <folder> --title "..."`
   - Anything else: `eav plan <file|folder|URL|"text">... --title "..."`
   - Note the run folder the command prints (`--json` returns `run`).
3. **Analyze** following the `eav-analyze` skill: `analysis.json` with every claim tied to proof.
   - If the video needs to show a working system (format `demo`, or a PR that changes a screen), capture the real screens following the `eav-capture` skill before planning.
   - If the person gave a video, reel, image or audio (file or link), bring it in following the `eav-ingest-media` skill before planning. Links only with their confirmation that they may use the content.
4. **Plan** following the `eav-plan` skill: choose the format, write `plan.md` and `video.spec.json`.
5. **Show the plan** to the person in a few lines (format, length, scenes). Go ahead if they already asked for the video directly.
6. **Render** following the `eav-render` skill (isolated session, `eav render <run> --offline`).
7. **Check** following the `eav-qa` skill and deliver: path to `video.mp4`, length, and what the video claims with which proof.

## Rules

- Everything the video shows comes from a local file inside the run. A URL never goes into the spec; capture or ingest it first (`eav capture`, `eav ingest`), into `assets/`.
- Secrets never appear: `eav plan` masks what it finds, but check whatever you copy yourself.
- A simulation (mockup, sample data) gets `"simulated": true` and is never the only proof.
- Read the guides in `direction/` (installed with the kit, for example `~/.eav/direction/`) before writing the spec.
- If the render fails, read `result.json` and `qa/qa-report.json`, fix the spec and render again. Stop after 3 attempts and explain what is missing.
