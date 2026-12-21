---
name: aav-capture
description: Captures real screens of a running system (screenshots, a recording of the flow and click positions) with aav capture, for use in UIDemoScene in an anything-as-video video. Use in the planning session when the video needs to show a working interface.
---

# aav-capture: real screens with Playwright

Runs only in the **planning session**. The render stays offline: it uses the files the capture left in `assets/capture/`.

## Before capturing

- **Isolated environment and test data.** Run the app locally (or a test environment). Never use production credentials or real people's data. Any value that must not end up in the script goes in an environment variable (`valueEnv`).
- **No frontend, or it cannot run?** Do not capture. Make an explanatory animation (`DataFlowScene`, `DiagramScene`) marked `"simulated": true` and say so in `meta.recipeReason`.
- Requires `aav setup` (installs `playwright-core` and uses the same Chromium as the render; it does not download another browser).

## 1. Write the script (`capture.json`)

Schema: `schemas/capture.schema.json`. Full example: `examples/demo-app/capture.json` in the repository.

```json
{
  "schemaVersion": 1,
  "name": "signup",
  "app": { "url": "http://localhost:{port}/", "start": { "command": "npm", "args": ["run", "dev"], "readyPath": "/" } },
  "viewport": { "width": 1280, "height": 720, "deviceScaleFactor": 1.5 },
  "steps": [
    { "action": "goto", "url": "/" },
    { "action": "screenshot", "id": "home", "label": "Home screen" },
    { "action": "type", "selector": "#email", "value": "ana@example.com", "label": "Email" },
    { "action": "type", "selector": "#password", "value": "test-password", "secret": true },
    { "action": "click", "selector": "#sign-in", "label": "Sign in" },
    { "action": "waitFor", "selector": "#dashboard", "label": "Dashboard open" },
    { "action": "wait", "ms": 2000 },
    { "action": "screenshot", "id": "dashboard", "highlight": ["#dashboard h1"] }
  ]
}
```

- `app.start` starts the app without a shell; the free port chosen goes in `PORT` and in the URL's `{port}`. Without `start`, the app must already be running.
- Fixed viewport: 1280x720 with `deviceScaleFactor` 1.5 gives 1920x1080 media.
- Network: by default only the app itself responds (`network: "local"`); whatever is blocked shows up in `capture.json`. Use `"open"` only when the screen depends on another address you trust.
- Masking: password fields and `[data-aav-mask]` are always hidden; steps with `"secret": true` and the `mask` selectors are too.
- Give a `label` to the steps the narration will mention: they become suggested labels and highlights. Leave a `wait` of 1.5 to 3 s after each result, so the scene has time to show it.

## 2. Capture

```
aav capture capture.json --run <run> --add-to-spec
```

Output: screenshots in `assets/capture/<name>-<id>.png`, the recording in `assets/capture/<name>-recording.mp4` and `capture/<name>/capture.json` with the time and the box (in media pixels) of each step, plus suggested assets, evidence (`observed`) and `UIDemoScene` scenes. `--add-to-spec` merges the assets and evidence into `video.spec.json`. If a step fails, the command shows the step and saves the screen to `capture/<name>/failure.png`: fix the selector and run it again.

## 3. Build the scenes

- `UIDemoScene` with `media` = id of the screenshot or the recording. For a recording, `mediaStart` is the second of the video where the scene starts; cut segments of 5 to 15 s.
- `highlights[].at` is relative to the scene start: `step.t - mediaStart`. `kind: "click"` for the click being mentioned (cursor and ripple), `"box"` for a field or result. Up to 4 labels per scene.
- `zoom` for small details (error message, value), one at a time, with `until` before the end of the scene. Two zooms in a row: leave out the first one's `until` (or set it to the next `at`), and the camera goes straight from one box to the next instead of zooming out and back in.
- Time each highlight and zoom to the word that names it. After the render, `aav review` shows when each word is said (skill `aav-qa`); move `at` there if the picture runs ahead of or behind the speech.
- Link each scene to the capture evidence. The "real capture" badge appears on its own; a capture never gets `simulated: true`.
- Check with `aav spec validate <run>` and `aav qa <run> --spec-only`.
