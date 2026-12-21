---
name: aav-whiteboard
description: Explains a topic, an architecture or a flow on a hand-drawn whiteboard (Excalidraw look) in an anything-as-video video, with MindMapScene (a Mermaid mind map that opens branch by branch) and GraphScene (a Mermaid flowchart with zoom on one part at a time). Use when the video explains rather than demonstrates: concepts, parts of a system, a pipeline, a decision flow.
---

# aav-whiteboard: mind maps and graphs drawn by hand

Runs in the **planning session**, after `analysis.json` and while writing `video.spec.json` (skill `aav-plan`). The board is drawn from Mermaid with hand-drawn strokes, the Virgil handwriting font and pastel fills; the camera zooms into the node the narration is talking about, dims the rest and circles it, then pulls back.

## Pick the scene

- **`MindMapScene`:** a topic and its parts (what a system is made of, the sides of a question). The root comes first and each step opens one branch.
- **`GraphScene`:** something that flows or depends (a pipeline, a request, a decision with branches). The graph is drawn in flow order, then the camera visits one part per sentence.
- Keep a board readable: up to 12 nodes in a graph and 24 in a mind map, up to 7 children per node, labels of up to 6 words. Split a bigger subject into two scenes (rule `diagram-size`).

## Mind map: Mermaid inline

```json
{
  "id": "parts",
  "type": "MindMapScene",
  "duration": 24,
  "evidenceIds": ["ev-parts"],
  "narration": "Anything as video has four parts. Inputs are what you want to explain. ...",
  "props": {
    "title": "The four parts",
    "mermaid": "mindmap\n  root((anything as video))\n    inputs[Inputs]\n      Code diff\n      Logs\n    plan[Plan]\n      Spec JSON",
    "steps": [
      { "focus": "inputs", "sentence": 2 },
      { "focus": "plan", "sentence": 3 },
      { "focus": "all", "sentence": 4 }
    ]
  }
}
```

- Give every node you will point at an id (`inputs[Inputs]`); nodes without one get an id from their label (`Code diff` becomes `code-diff`). `aav spec validate` lists the ids when a step names one that does not exist.
- Shapes follow Mermaid: `((circle))`, `(rounded)`, `[square]`, `))bang((`, `)cloud(`, `{{hexagon}}`. Each branch from the root gets its own color.

## Graph: Mermaid file laid out once

```bash
aav diagram flow.mmd --sketch --run <run> --id pipeline
```

- Writes `assets/pipeline.sketch.json` (the layout Mermaid computed: nodes, edges, labels, groups) and prints the asset to add to `assets` and the node ids. Uses the HyperFrames Chromium, so it runs where `aav setup` ran.
- Supports `flowchart`/`graph` with `subgraph`, edge labels, dotted and thick edges and the usual shapes (`[rect]`, `(round)`, `{diamond}`, `((circle))`, `([stadium])`, `[(cylinder)]`, `{{hexagon}}`). For other Mermaid diagrams use the plain `aav diagram` and a `DiagramScene`.
- The scene points to it with `"layout": "pipeline"`. A mind map can also use a layout file (`aav diagram map.mmd --sketch`) instead of inline `mermaid`.

```json
{
  "id": "flow",
  "type": "GraphScene",
  "duration": 22,
  "evidenceIds": ["ev-flow"],
  "narration": "Here is the path from input to video. The plan reads the input and writes a spec. ...",
  "props": {
    "title": "From input to video",
    "layout": "pipeline",
    "steps": [
      { "focus": ["input", "plan", "spec"], "sentence": 2 },
      { "focus": "lint", "sentence": 3 },
      { "focus": "all", "sentence": 4 }
    ]
  }
}
```

## Steps follow the narration

- One step per narration sentence: `sentence` is the number of the sentence (from 1) where the camera moves, so the zoom lands when the voice names the node. Without narration, use `at` (seconds into the scene).
- `focus` is a node id, a list of ids (the camera frames them together) or `"all"` (back to the whole board). End on `"all"` so the viewer sees the whole picture once more.
- Leave about 2.5 s on each step (rule `focus-dwell`): a short sentence that names one node is enough. Steps must go forward in time (rule `diagram-steps`).
- `GraphScene` `reveal`: `all` (default) draws the graph during the first sentence; `steps` draws each node only when a step reaches it, for a graph that should grow with the story. `reveal` on a step adds nodes without focusing them.
- `board`: `light` (default, a white board on the theme) or `dark`.

## Dive into a node and come back

The board does not have to hold the whole video. When one node needs more than a sentence (photos, a paused video, a list, a chart), take the viewer into it:

```json
{ "id": "map", "type": "MindMapScene", "props": { "mermaid": "...", "steps": [...] } },
{ "id": "logo-detail", "type": "MediaScene", "detailOf": { "scene": "map", "node": "logo" }, "props": { "media": "logo-photo" } },
{ "id": "logo-text", "type": "BulletScene", "detailOf": { "scene": "map", "node": "logo" }, "props": { "items": ["..."] } },
{ "id": "map-back", "type": "MindMapScene", "props": { "continues": "map", "steps": [{ "focus": "colors", "sentence": 1 }, { "focus": "all", "sentence": 3 }] } }
```

- At the end of `map` the camera flies into `logo` and its color fills the screen; `logo-detail` opens out of that color.
- `map-back` reuses the board of `map` (no `mermaid` or `layout`), opens inside `logo`, pulls back to the node and the board, and goes on. Its steps can dive again (another `detailOf` after it).
- Detail scenes can be any scene type. Keep them right after the board or after another detail of the same node (rule `board-detail`).

## Check

```
aav spec validate <run>
aav qa <run> --spec-only
```

`diagram-legibility` fails when a focused node would be drawn with text smaller than 24 px at 1080p: focus on fewer nodes at a time or shorten the labels. The render's QA check `text-fit` puts the camera at every step and fails if a node's text runs past its own shape or a node in focus runs past the board; its message names the scene, the text and the step. After the render, run `aav review <run>` (skill `aav-qa`): it takes a frame once the camera settles on each step, with the words being said at that instant. Check that each zoom lands on the node the sentence names while it is named, and that the camera does not go out and back in between two steps (`camera-bounce`).

A full example is in `examples/specs/valid/whiteboard` in the repository.
