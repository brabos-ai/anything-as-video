# Effects

An effect has a job: show where to look. Continuous decorative motion on code or diagrams is out.

| Effect | Where | When |
|---|---|---|
| Line highlight (`steps` of `CodeDiffScene`) | Code | To point at the lines the narration is quoting. One window per step; the other lines are dimmed. |
| Step note (`steps[].note`) | Code | One short sentence that says what the line does. |
| Reveal diff line by line (`reveal: "lines"`) | Code | Only when the order of the lines matters. Default: `none` (the block enters whole). |
| Staggered reveal | Lists, flow, before and after | One item, node or side at a time, at the pace of the speech. |
| `fade` and `zoom-in` on a diagram (`effect`) | `DiagramScene` | `zoom-in` only when one part of the diagram matters more. |
| "simulation" badge | Any scene | Automatic when the scene or an asset it uses is `simulated`. |
| "real capture" badge | `UIDemoScene` | Automatic when the media came from `eav capture` (`provenance: captured`). |
| `click` highlight (`highlights[].kind`) | `UIDemoScene` | Frame, a ripple at the click point and a drawn cursor moving to it. Use it on the click the narration quotes. |
| `box` highlight | `UIDemoScene` | Only the frame, for a filled field or a result on screen. |
| "original clip" badge | `MediaClipScene` | Automatic when the media is the user's (`provenance: user` or `downloaded`). |
| Clip frame (`frame`) | `MediaClipScene` | `auto` picks a phone for vertical video and a window for the rest; `phone`, `window` or `none` force it. |
| Clip timestamp | `MediaClipScene` | Automatic: shows from which second to which second of the original media the clip runs, so the viewer can check. |
| Clip notes (`notes[]`) | `MediaClipScene` | Up to 4 short sentences that appear next to the clip at second `at`, pointing out what to watch. |
| Zoom (`zoom[]`) | `UIDemoScene` | Zooms into a box and back. One at a time, for a detail too small at full screen (error message, value). |

Highlight and zoom boxes are in pixels of the captured media; `eav capture` already returns the boxes of each click in `capture.json`. Animated code typing is left for later.

In pt-BR videos the badges read "simulação", "captura real" and "trecho original".

## Measured rules

| id | Level | What `eav qa` measures |
|---|---|---|
| `effect-vocabulary` | error | `reveal` other than `none`/`lines`, `effect` other than `none`/`fade`/`zoom-in`, highlight other than `click`/`box`, `MediaClipScene` `frame` other than `auto`/`phone`/`window`/`none` |
| `step-inside-scene` | error | highlight step with `at` after the end of the scene or a line that does not exist; `UIDemoScene` highlight or zoom outside the scene; `MediaClipScene` note after the end |
