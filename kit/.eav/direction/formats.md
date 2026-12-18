# Formats

The content decides the format, not the input type. `eav-plan` starts here, picks a format, writes its id in `meta.recipe` and the reason in `meta.recipeReason`. When no format fits, use `explainer` and say so in the reason.

A format is a starting point, not a mold. Each part of the explanation can take the form that explains it best, so one video can mix several: a mind map that dives into one node, a photo or a paused video that shows the real thing, a diagram, a few numbers, and back to the map. When the video mixes forms, use `mixed` as `meta.recipe` and give a scene its own `recipe` when it follows one of the formats below (for example `"recipe": "clip-breakdown"` on the scenes that quote a clip). The lint then checks each part against its own format and the whole against the video's.

| id (`meta.recipe`) | Content | Scene structure | Duration |
|---|---|---|---|
| `pr-before-after` | Code change (PR, commit) | Problem, diff focused on a few lines, effect on behavior, result | 60 to 120 s |
| `walkthrough` | Existing code | Map of the file, path of one call, lines highlighted one by one | 60 to 180 s |
| `diagram-build-up` | Architecture or flow | One block at a time, arrows in flow order, zoom on the part that matters | 45 to 120 s |
| `timeline` | Error, logs, incident | What was expected, what happened in order, the cause, the fix | 45 to 90 s |
| `explainer` | Theory, concept, topic | Question, intuition with an analogy, step-by-step mechanism, example, summary | 60 to 180 s |
| `demo` | Product or system running | Real captured screen, cursor, zoom on the click, callout of the result | 30 to 90 s |
| `infographic` | Data or numbers | One main idea, 3 to 5 supporting numbers, staggered reveal | 30 to 60 s |
| `clip-breakdown` | Received video or reel | Quoted clip, pause, explanation of the mechanics, next clip | 60 to 120 s |
| `mechanism` | Algorithm or math | Initial state, one step at a time, highlighted invariant | 60 to 180 s |
| `doc-summary` | Document, report or slides | What the document is, its sections, the points that matter, what to do with it | 45 to 120 s |
| `site-tour` | Website or page | Real screenshots, one section at a time, highlight on what the page offers | 30 to 90 s |
| `cli-demo` | Command line session | Each command with its real output, the result that matters, the exit code | 30 to 90 s |
| `mixed` | Anything that needs more than one form | Each part in the form that explains it: map, detail, media, data, back to the map | 30 to 300 s |

## Suggested scenes per format

- `pr-before-after`: `TitleScene`, `BeforeAfterScene`, `CodeDiffScene` (one per excerpt that matters), `DataFlowScene` when the flow changed, `ResultScene`.
- `walkthrough`: `TitleScene`, `DiagramScene` or `DataFlowScene` with the map, `CodeDiffScene` with only `ctx` lines and highlight steps, `ResultScene`.
- `diagram-build-up`: `TitleScene`, `GraphScene` (Mermaid flowchart drawn by hand, built node by node with zoom on the part that matters), `DataFlowScene` (up to 6 blocks) or `DiagramScene` with a static Mermaid SVG, `ResultScene`.
- `timeline`: `TitleScene`, `LogTimelineScene` with the key events of the log (adapter `log`, up to 6, the error highlighted) or `BulletScene` with the events in order when there is no log, `CodeDiffScene` with the fix, `ResultScene`.
- `explainer`: `TitleScene`, `BulletScene` or `MindMapScene` (opens the topic branch by branch) with the intuition, `GraphScene` or `DataFlowScene` with the mechanism, `SourcesScene` with the sources the facts rest on, `ResultScene` with the summary. A researched topic (adapter `topic`) records each source with `eav source add` before the script is final.
- `infographic`: `TitleScene`, `ChartScene` with the values of one table (`props.source` points to it, up to 8 bars or points), `BulletScene` with 3 to 5 supporting numbers, `ResultScene`.
- `doc-summary`: `TitleScene`, `BulletScene` with the sections, `BulletScene` or `ChartScene` with the points that matter, `ResultScene`. The text and tables come from adapter `doc`.
- `site-tour`: `TitleScene`, `UIDemoScene` with each screenshot from adapter `site` (highlight on the heading being described), `ResultScene`.
- `cli-demo`: `TitleScene`, `TerminalScene` per command with the lines recorded by `eav plan --terminal`, or `MediaClipScene` with a VHS recording (`--tape`), `ResultScene`.
- `demo`: `TitleScene`, `UIDemoScene` with the screenshot of the initial screen, `UIDemoScene` with the recording of the flow (highlight on each quoted click, zoom on a small result), `ResultScene`. The screens come from `eav capture` (skill `eav-capture`). With no frontend or no environment to run it, use `explainer` with scenes marked `simulated` and say so in `meta.recipeReason`.
- `clip-breakdown`: `TitleScene`, then pairs of `MediaClipScene` (the quoted clip, with original sound and no narration) and a narrated explanation scene (`BulletScene`, `DataFlowScene` or `BeforeAfterScene`) that explains the mechanics of that clip, `ResultScene` with the summary. Quote 2 to 4 clips of 4 to 15 s. The media comes from `eav ingest` (skill `eav-ingest-media`).
- `mixed`: no fixed list. Typical moves: a `MindMapScene` or `GraphScene` with the overview, then scenes with `detailOf` that dive into one node (zoom in through the node, explain it with a `MediaScene`, a `BulletScene`, a chart or text), then a board scene with `continues` that comes back out of that node and zooms out (see transitions.md). The user's own material (logo, photos, prints, short videos ingested with `--role material`) goes where it explains something: `TitleScene.logo`, a `MediaScene`, or a scene `background`.
- The `mechanism` format depends on the mechanism animation planned for later phases. Until then, use the closest format and record that in `meta.recipeReason`.

## Measured rules

- `recipe-known` (warning): `meta.recipe` and each scene `recipe` must be one of the ids above.
- `total-duration` (warning): the sum of the scenes stays within the format's range.
