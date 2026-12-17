---
name: eav-analyze
description: Analyzes the materials of an everything-as-video run and writes analysis.json with every claim tied to evidence (code, observed, inference or web). Use after eav plan and before writing the script.
---

# eav-analyze: claims with proof

Input: the run folder created by `eav plan` (`materials.json`, `inputs/`, and an initial `analysis.json` when an adapter ran).

## Steps

1. Read `materials.json` and open each material. Adapters leave a summary to start from:
   - PR: `inputs/pr/commits.json`, `inputs/pr/files.json` and `inputs/pr/diff.patch`.
   - Log: `inputs/log/<id>/events.json` (counts, first error, key events) and the masked copy next to it. A claim about a log is `observed`, with `ref.path` and `ref.lines` in the masked copy.
   - Document or spreadsheet: `inputs/doc/<id>/<name>.md` and `tables.json`. A number in the video comes from a table in `tables.json`.
   - Site: `site/<id>/site.json` (headings, links) and `page.md`; screenshots in `assets/site/`.
   - Terminal: `inputs/terminal/session.json` (each line with its time and the exit code). Only lines from this file go on screen.
   - Topic: `inputs/topic/question.md`. Research and record each source with `eav source add` (skill `eav-research`).
2. For a URL or web app, use Playwright **in this session**: open it, take screenshots and save them in `assets/` (record the source). The render has no network access.
3. For user media (video, reel, audio, image), use `eav ingest` (skill `eav-ingest-media`) and read `ingest/<name>/media.json`: transcript, shots and passages. A claim about the media is `observed`, with `ref.material` and `ref.time` (`"start-end"` in seconds).
4. Write the claims in `analysis.json` (schema `schemas/analysis.schema.json`):
   - `type`: `code` (it is in the code, with `path` and `lines`), `observed` (you saw it running, in a log or in a screenshot), `inference` (your conclusion from cited proof) or `web` (external source with `url` and the day it was read, `accessed`; record it with `eav source add`, which checks the quote).
   - `refs`: point to the exact file and lines. Prefer the revision (`revision`) when there is one.
   - `confidence`: `high` only when the proof shows the claim without interpretation.
5. List in `openQuestions` what you could not prove. Do not make things up to close the story.
6. Remove `"draft": true` when you are done.

## Watch out

- One claim per item. "Validates and normalizes" is two.
- No secrets: if a material has a token, password or key, cite the file and say it contains a secret, without copying the value.
- `inference` must cite the proof it relies on.
