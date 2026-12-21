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
| "real capture" badge | `UIDemoScene` | Automatic when the media came from `aav capture` (`provenance: captured`). |
| `click` highlight (`highlights[].kind`) | `UIDemoScene` | Frame, a ripple at the click point and a drawn cursor moving to it. Use it on the click the narration quotes. |
| `box` highlight | `UIDemoScene` | Only the frame, for a filled field or a result on screen. |
| "original clip" badge | `MediaClipScene` | Automatic when the media is the user's (`provenance: user` or `downloaded`). |
| Clip frame (`frame`) | `MediaClipScene` | `auto` picks a phone for a vertical clip and a window for the rest; `phone`, `window` or `none` force it. |
| Clip timestamp | `MediaClipScene` | Automatic: shows from which second to which second of the original media the clip runs, so the viewer can check. |
| Clip notes (`notes[]`) | `MediaClipScene` | Up to 4 short sentences that appear next to the clip at second `at`, pointing out what to watch. |
| Zoom (`zoom[]`) | `UIDemoScene` | Zooms into a box and back (after `until`, 2.5 s by default). One at a time, for a detail too small at full screen (error message, value). A zoom without `until` that the next one follows within 1.5 s holds until it, so the camera goes straight from box to box instead of zooming out and back in. |
| Whiteboard step (`steps[]`) | `MindMapScene`, `GraphScene` | The camera moves to the nodes in `focus`, draws what is still hidden and dims the rest; a hand-drawn ring marks the focus. One step per narration sentence (`sentence`), so the move lands when the voice names the node. `focus: "all"` pulls back to the whole board. |
| Media on screen (`MediaScene`) | The user's material | A photo, logo, print or short video that explains the narration, with no quote badge. `fit: contain` (default) or `cover`; `motion: drift` (default) moves a still picture slowly, `still` keeps it. |
| Media step (`MediaScene.steps[]`) | `MediaScene` | At a sentence (or `at`), zooms into a `box` of the media (pixels of the media), marks it (`mark: box` or `none`) and shows a short `label`. `scale` sets the zoom and is lowered when the whole box would not fit. One step per detail the narration names. |
| Pause on a frame (`pauseAt`) | `MediaScene` with a video | Plays from `mediaStart` for `pauseAt` seconds, then freezes on that frame with a pause mark so the narration can explain it. `aav ingest --role material` suggests one per keyframe. |
| Scene background (`background`) | Any scene | A photo or video from the user's material behind the scene, dimmed (`dim`, default 0.72) so the text stays readable. |
| Logo (`TitleScene.logo`) | `TitleScene` | The user's logo above the title. |
| Reveal on a graph (`reveal`) | `GraphScene` | `all` (default) draws the whole graph in flow order during the first sentence, then the camera visits each part; `steps` draws each node only when a step first touches it, so the graph grows with the explanation. |

Whiteboard scenes draw Mermaid with a hand-drawn look (strokes with `roughjs`, Virgil font, pastel hachure fills) on a light board (`board: "dark"` for a dark one). A mind map opens branch by branch from the root; a graph is built in flow order and the camera zooms in on one part and back out before moving on. Keep the board small enough to read: up to 12 nodes in a graph and 24 in a mind map, up to 7 children per node, labels of up to 6 words; split anything bigger into two scenes.

Highlight, zoom and media step boxes are in pixels of the media; `aav capture` already returns the boxes of each click in `capture.json`. Animated code typing is left for later.

In pt-BR videos the badges read "simulação", "captura real" and "trecho original".

## Measured rules

| id | Level | What `aav qa` measures |
|---|---|---|
| `effect-vocabulary` | error | `reveal` other than `none`/`lines`, `effect` other than `none`/`fade`/`zoom-in`, highlight other than `click`/`box`, `MediaClipScene` or `MediaScene` `frame` other than `auto`/`phone`/`window`/`none`, `MediaScene` step `mark` other than `box`/`none` |
| `step-inside-scene` | error | highlight step with `at` after the end of the scene or a line that does not exist; `UIDemoScene` highlight or zoom outside the scene; `MediaClipScene` note or `MediaScene` step after the end or outside the media |
| `background-dim` | warning | scene `background` with `dim` under 0.55 (text over a bright picture is hard to read) |
| `material-unused` | warning | an asset with `role: material` that no scene uses |
| `diagram-steps` | error | `MindMapScene`/`GraphScene` step that names a node that does not exist, a narration sentence the scene does not have, a time after the end, or steps out of order; warning when the scene is narrated but no step is tied to a sentence |
