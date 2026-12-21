---
name: aav-explain
description: Explains anything (PR, feature, log, theory, reel, spreadsheet, chat) in an MP4 video rendered locally with anything-as-video. Use when the person asks for a video explaining something, or says "explain this in a video".
---

# aav-explain: from request to video

You orchestrate two sessions. This one is the **planning session** (it may use the network, Playwright and tools). The render happens later, in an **isolated session** that only sees the run folder.

## Flow

1. **Understand the request.** What should the person know by the end of the video? Who is it for? If something essential is missing, ask once.
2. **Create the run** with everything they gave you (files, folders, URLs, text):
   - PR in a local repository: `aav plan --pr base..head --repo <folder> --title "..."`
   - Log: `aav plan app.log` (picked up on its own; masked copy, events and the first error).
   - Document or spreadsheet: `aav plan report.pdf data.xlsx` (needs `aav setup --docs` for PDF and Office files; CSV works without it).
   - Website: `aav plan --site <url>` (real screenshots and headings).
   - Command line: `aav plan --terminal "npm test" --cwd <folder>` records the real output; `--tape demo.tape` uses the VHS they installed. Follow the `aav-terminal` skill.
   - Theory or topic: `aav plan --topic "question"`, then research and record each source following the `aav-research` skill.
   - Anything else: `aav plan <file|folder|URL|"text">... --title "..."`
   - Add `--draft` to get a first script from the adapter; you still review all of it.
   - Note the run folder the command prints (`--json` returns `run`).
3. **Analyze** following the `aav-analyze` skill: `analysis.json` with every claim tied to proof.
   - If the video needs to show a working system (format `demo`, or a PR that changes a screen), capture the real screens following the `aav-capture` skill before planning.
   - If the person gave a video, reel, image or audio (file or link), bring it in following the `aav-ingest-media` skill before planning. Links only with their confirmation that they may use the content.
   - If the person gave material to use in the video (a logo, photos, prints of a system, short videos), ingest it with `--role material` (a folder or `--list` works) and let the plan decide where each piece goes. A print of a system can replace a capture, so `aav capture` is not needed for it.
4. **Plan** following the `aav-plan` skill: choose the form of each part (one video can mix a board, media, charts and text; dive into a node of a board and come back), write `plan.md` and `video.spec.json`. To explain (not demonstrate) a topic, the parts of a system or a flow, draw it on a whiteboard following the `aav-whiteboard` skill. For a video meant for social media (Reels, Shorts, TikTok, a feed) or in several sizes, follow the `aav-social` skill.
5. **Show the plan** to the person in a few lines (format, length, scenes). Go ahead if they already asked for the video directly.
6. **Render** following the `aav-render` skill (isolated session, `aav render <run> --offline`).
7. **Check and review** following the `aav-qa` skill: `aav qa`, then the final visual review with `aav review` (look at the frames, compare each one with what the narration says at that instant, fix the spec and render again, up to 3 rounds). Only then deliver: path to `video.mp4`, length, what the video claims with which proof, and what the review checked and fixed.

## Rules

- Everything the video shows comes from a local file inside the run. A URL never goes into the spec; capture or ingest it first (`aav capture`, `aav ingest`), into `assets/`.
- Secrets never appear: `aav plan` masks what it finds, but check whatever you copy yourself.
- A simulation (mockup, sample data) gets `"simulated": true` and is never the only proof.
- Read the guides in `direction/` (installed with the kit, for example `~/.aav/direction/`) before writing the spec.
- If the render fails, read `result.json` and `qa/qa-report.json`, fix the spec and render again. Stop after 3 attempts and explain what is missing.
- Never deliver a video you have not looked at: the final visual review (`aav review`, skill `aav-qa`) is part of every delivery, also for a small change.
