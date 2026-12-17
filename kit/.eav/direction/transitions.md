# Transitions

Closed vocabulary. Each scene's `transitionIn` only accepts these values; the validator rejects anything else.

| Value | When to use |
|---|---|
| `cut` | Default. Between scenes on the same subject, a hard cut. |
| `fade` | Only at the opening, the closing and a chapter change (`"chapter": true`). |
| `push-left` / `push-right` | Only when the direction means something, like before on the left and after on the right. |
| `zoom-in` | Only to enter a detail of the previous scene. |

## Rules

- **No transition in the middle of code.** A diff or walkthrough scene does not end while a highlighted line is still being explained: the last highlight step starts at least 1.5 s before the end of the scene.
- No "decorative" transition: if nobody would notice it missing, it is a `cut`.

## Measured rules

| id | Level | What `eav qa` measures |
|---|---|---|
| `transition-vocabulary` | error | value outside the table above |
| `fade-placement` | warning | `fade` outside the first scene, the last one or a scene with `chapter: true` |
| `no-cut-mid-code` | error | last step of a `CodeDiffScene` starts less than 1.5 s before the end |
