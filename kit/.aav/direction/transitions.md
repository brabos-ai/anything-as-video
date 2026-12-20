# Transitions

Closed vocabulary. Each scene's `transitionIn` only accepts these values; the validator rejects anything else.

| Value | When to use |
|---|---|
| `cut` | Default. Between scenes on the same subject, a hard cut. |
| `fade` | Only at the opening, the closing and a chapter change (`"chapter": true`). |
| `push-left` / `push-right` | Only when the direction means something, like before on the left and after on the right. |
| `zoom-in` | Only to enter a detail of the previous scene. |
| `zoom-out` | Only to come back from a detail to the wider view. |

## Diving into a node and coming back

A mind map or graph does not have to hold the whole video. To explain one node in depth:

1. The board scene (`MindMapScene` or `GraphScene`) explains the overview as usual.
2. The next scenes carry `"detailOf": { "scene": "<board scene id>", "node": "<node id>" }`. The board's camera flies into that node at the end of its scene and the node's color fills the screen; the detail scene opens out of that color. Detail scenes can be anything: a `MediaScene` with a photo or a paused video, a `BulletScene`, a chart, a title with animated text.
3. A board scene with `"props": { "continues": "<board scene id>" }` comes back: it opens inside the node, pulls back to the node and then to the board, already drawn (nothing is drawn again), and goes on with new steps. It can dive again into another node.

Several detail scenes in a row stay in the same node. Use this when one node needs more than one or two sentences; a short aside stays as a step of the board.

## Rules

- **No transition in the middle of code.** A diff or walkthrough scene does not end while a highlighted line is still being explained: the last highlight step starts at least 1.5 s before the end of the scene.
- No "decorative" transition: if nobody would notice it missing, it is a `cut`.

## Measured rules

| id | Level | What `aav qa` measures |
|---|---|---|
| `transition-vocabulary` | error | value outside the table above |
| `board-detail` | error | `detailOf` names a board scene or node that does not exist; warning when it is not right after the board or another detail of it |
| `fade-placement` | warning | `fade` outside the first scene, the last one or a scene with `chapter: true` |
| `no-cut-mid-code` | error | last step of a `CodeDiffScene` starts less than 1.5 s before the end |
