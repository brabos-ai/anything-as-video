# Where the rules came from

The rules in these guides were written by us, in our own words, based on the specification in `docs/code-to-video-agent-spec.md` and on ideas from the reference projects in the table below. No code or text was copied from another project in this version.

| Topic | Inspiration (ideas only) | Reference license |
|---|---|---|
| PR script and explainer without a presenter | HyperFrames (heygen-com/hyperframes), pr-to-video and faceless-explainer guides | Apache-2.0 |
| Scene as a component with parameters, timing per scene | Remotion | Its own (we use neither code nor package) |
| Central idea and hook before drawing | manim-composer (adithya-s-k/manim_skill) | MIT |
| One main idea with 3 to 5 points | animated-infographic (iart-ai/data-animation-skills) | MIT |
| Diagram as a hypothesis to check against the code | GitDiagram | MIT |
| Steps with approval and QC with numbers | Anything2Explainer | PolyForm Noncommercial (nothing copied) |

Before copying any excerpt from a reference, check the license again at the pinned version and record authorship here and in `THIRD_PARTY_NOTICES.md`.

## User media: source and rights

Every video, image or audio the user provides as input enters the spec with `source`: where it came from (`file` or `url`), the sha256 of the received file, when and with which tool. A link is only downloaded with `aav ingest --rights-confirmed`, after the user says they may use that content, and through the `yt-dlp` they installed themselves; the URL is stored without tracking parameters. The final video quotes only short clips, with the source timestamp on screen.

Media has one of two roles. A **quote** (default) is a source the video analyzes: it appears in a `MediaClipScene` with the "original clip" badge and the timestamp, and its claims are evidence. **Material** (`aav ingest --role material`, `"role": "material"` on the asset) is the user's own logo, photos, prints or short videos used to illustrate: it appears in a `MediaScene`, a `TitleScene` logo or a scene `background`, with no badge and no evidence. Both keep the same provenance (`source` with origin, sha256 and date), and a print ingested this way can replace a capture in a `UIDemoScene` without running Playwright.

| id | Level | What `aav qa` measures |
|---|---|---|
| `media-provenance` | error | `user` or `downloaded` media without `source.sha256`; `downloaded` without a URL or without confirmed rights; `generated` media quoted in a `MediaClipScene`; the same checks for material in a `MediaScene`, logo or background |

## Evidence from adapters

Facts shown on screen must point to something the run recorded. The adapters record it, and `aav spec validate` and `aav qa` check it.

| id | Level | What is measured |
|---|---|---|
| `log-provenance` | error | each `LogTimelineScene` event has a `line` of the source log, and that line says what the event says |
| `terminal-provenance` | error | each `TerminalScene` line comes from `inputs/terminal/session.json`; anything else needs `"simulated": true` |
| `chart-data-source` | error | each value in a `ChartScene` matches the table in `props.source`, within 0.5% |
| `web-evidence` | warning | `web` evidence has an https url and the day it was read (`ref.accessed`) |
| `cited-sources` | warning, error for a researched topic | a video resting on `web` evidence shows a `SourcesScene` |

Web sources are recorded with `aav source add`: the quote must be the page's own words (checked with `--check`), at most 400 characters, and the video only paraphrases it or quotes a short part.

## Tools used by the adapters

| Tool | Used for | License | How it arrives |
|---|---|---|---|
| MarkItDown 0.1.10 (microsoft/markitdown) | PDF, Word, PowerPoint and Excel to Markdown | MIT | `aav setup --docs`, own virtual environment, pinned and hashed requirements |
| VHS (charmbracelet/vhs), tested with 2.0.1 | recording a terminal tape | MIT | installed by the user; aav never runs `vhs publish` |
| Playwright (playwright-core) | reading a site and its screenshots | Apache-2.0 | already installed by `aav setup` |
