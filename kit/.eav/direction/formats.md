# Formats

The content decides the format, not the input type. `eav-plan` starts here, picks a format, writes its id in `meta.recipe` and the reason in `meta.recipeReason`. When no format fits, use `explainer` and say so in the reason.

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

## Suggested scenes per format

- `pr-before-after`: `TitleScene`, `BeforeAfterScene`, `CodeDiffScene` (one per excerpt that matters), `DataFlowScene` when the flow changed, `ResultScene`.
- `walkthrough`: `TitleScene`, `DiagramScene` or `DataFlowScene` with the map, `CodeDiffScene` with only `ctx` lines and highlight steps, `ResultScene`.
- `diagram-build-up`: `TitleScene`, `DataFlowScene` (up to 6 blocks) or `DiagramScene` with a Mermaid SVG, `ResultScene`.
- `timeline`: `TitleScene`, `BulletScene` with the events in order (one per item), `CodeDiffScene` with the fix, `ResultScene`.
- `explainer`: `TitleScene`, `BulletScene` with the intuition, `DataFlowScene` with the mechanism, `ResultScene` with the summary.
- `demo`: `TitleScene`, `UIDemoScene` with the screenshot of the initial screen, `UIDemoScene` with the recording of the flow (highlight on each quoted click, zoom on a small result), `ResultScene`. The screens come from `eav capture` (skill `eav-capture`). With no frontend or no environment to run it, use `explainer` with scenes marked `simulated` and say so in `meta.recipeReason`.
- `clip-breakdown`: `TitleScene`, then pairs of `MediaClipScene` (the quoted clip, with original sound and no narration) and a narrated explanation scene (`BulletScene`, `DataFlowScene` or `BeforeAfterScene`) that explains the mechanics of that clip, `ResultScene` with the summary. Quote 2 to 4 clips of 4 to 15 s. The media comes from `eav ingest` (skill `eav-ingest-media`).
- The `mechanism` format depends on the mechanism animation planned for later phases. Until then, use the closest format and record that in `meta.recipeReason`.

## Measured rules

- `recipe-known` (warning): `meta.recipe` must be one of the ids above.
- `total-duration` (warning): the sum of the scenes stays within the format's range.
