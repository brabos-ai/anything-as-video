---
name: aav-qa
description: Checks an anything-as-video video before delivery (file, frames, text that fits its boxes, contact sheet, secrets and direction rules), then reviews the rendered video frame by frame against the narration (aav review) and fixes the spec until it is ready. Use after aav render, always before delivering.
---

# aav-qa: check before delivering

1. Run `aav qa <run>` (`aav render` already runs it once; run it again after any change). With several sizes (`format.variants`), it checks every size already rendered; each has its own report in `formats/<name>/qa/`.
2. Open `qa/contact-sheet.png` (and `formats/<name>/qa/contact-sheet.png` for each other size) and look at every frame: cut-off text, overlap, empty scene, captions over the code.
3. Read `qa/qa-report.json`:
   - `codec`, `pixel-format`, `dimensions`, `duration`, `decode`: the file is correct.
   - `frames-not-blank`: no scene came out empty.
   - `text-fit`: every text stays inside its box (a node, a card, a caption, a badge) with a small gap to the border, and inside the frame. Measured in Chromium on the composition, with the real fonts. An error names the scene, the text and how many pixels it runs past each side: shorten the text, break a file name at a dot or slash, or use fewer nodes, then render again. A text cut with an ellipsis on purpose is only a warning. Texts on a moving camera layer are checked against their own box, not the frame, so still look at those frames on the contact sheet. In a MindMapScene or GraphScene, each node's text is checked against the node's own shape (rectangle, ellipse, diamond...), and the camera is put at every step: the nodes in focus (everything drawn so far when the whole board shows) must sit inside the board. An error there ("past rect node", "past board at step 3") means a label too long for its node or a step that frames too much: shorten the label, regenerate the layout with `aav diagram --sketch`, or split the step.
   - With a placement (`format.placement`, skill `aav-social`), `text-fit` also fails a text that reaches into the area the app's interface covers ("in safe area (Instagram Reels: caption, profile name and bottom controls)"), warns on a band only some views crop (the 3:4 profile grid of a 4:5 post), and fails a source chip or badge that sits on top of another text. `placement-length` warns when the video is longer than the placement takes.
   - `secrets`: no token, password or key pattern in the spec, the composition, the captions or the log.
   - `direction`: the rules from the guides (each problem cites a rule and a guide). Adapter rules compare the scenes with what the run recorded: `log-provenance` (log lines), `terminal-provenance` (session output), `chart-data-source` (table values), `cited-sources` (sources shown). Fix the scene, never the recorded file.
   - `voice-language`: the voice that spoke matches the video language (catalog in `.aav/voice/catalog.json`). If it fails, change `voice.voice` to a voice for the `meta.language` language and render again.
   - `audio`, `audio-level`, `audio-sync`: the narration exists, has volume and ends together with the video.
4. If something fails, fix `video.spec.json` (not the generated composition) and render again.
5. Do the final visual review below. It is required: `aav qa` checks the file and the layout, not whether the video works when watched.
6. When delivering, say: where the video is, how long it is, which claims it makes with which proof, and what the visual review checked and fixed. Point out any scene that is a simulation.

## Final visual review (required before delivering)

The spec is a plan; the rendered video is what the person watches. A plan that reads well can still come out with the speech ahead of the picture, a highlight on the wrong thing or a camera that zooms in and out like a jolt. The person should not have to point these out: you look first.

1. Run `aav review <run>` after every render that passed `aav qa`. It writes `review/` next to the video:
   - `review.md`: the checklist, the **suspects** the timings already reveal and, per scene, one row per frame with the time, what the narration is saying at that instant (the spoken word in **bold**, `|` for a pause), what the camera is doing and what just appeared.
   - `sheets/`: one contact sheet per scene, each tile numbered with its time.
   - `frames/`: every frame at full review size (`--size`, 480 px by default), to open when a tile is too small.
   - `review.json`: the same data, structured.
   Frames are taken every `--every` seconds (2 by default) plus at the start, middle and end of each scene, at each camera stop, at each item that appears, at each sentence and at each suspect. A long video caps at `--max` frames (120); raise `--every` for a quick pass or lower it (down to 0.25 s) around a scene you doubt.
2. Read the suspects first, then open **every** sheet and go through every row of `review.md` against its tile. Check, for each scene:
   - **sync**: what is on screen is what the narration says at that instant. A zoom, a highlight, a focused node or an item appears when its name is said (within about 1 s), not seconds before or after. A suspect `out-of-sync` gives both times.
   - **highlight**: each box, ring, mark or focused node sits on the exact thing named, not next to it or on the previous one.
   - **camera**: each framing holds about 2 s or more. No zoom in, zoom out, zoom in in a row (`camera-bounce`), no move right after another (`camera-rush`), no framing that cuts what it wants to show.
   - **scene**: no sentence talks about something that already left the screen or has not appeared yet.
   - **legible**: text big enough at the real size, not cut, not under a caption or another element, with contrast.
   - **flow**: no empty or frozen stretch, no silence longer than 2 s (`silence`), the end does not cut a sentence or an animation.
3. Fix what fails in `video.spec.json` (never the composition), then `aav render` and `aav review` again. Typical fixes:
   - Something appears early or late: tie it to its sentence instead of a fixed time (`steps[].sentence` in media and board scenes, no `at` on bullets), or move `at` to the time `review.md` shows for the word (times with `+` are from the start of the scene, the unit `at` uses).
   - `UIDemoScene` zooms in and out in a row: drop the first zoom's `until` (or set it to the next zoom's `at`) so the camera goes from box to box, merge two boxes into one, or space the zooms 2 s apart. Same idea for a board: fewer steps, or longer sentences per step.
   - Silence: shorten the scene's `duration` or give the narration what is still on screen.
   - Text too small or cut: fewer words, a bigger zoom, or split the scene.
4. Each new render you review is one round (`review.json` counts them). Stop after **3 rounds**: deliver the best version and say plainly what is still not right and why.
5. Write `review/verdict.md` before delivering: the round, each checklist item with what you saw (ok, or what you fixed and how), and anything left. Base each line on frames you looked at, never on the suspects alone: the timings do not see the picture, and a scene with no suspect can still be wrong.
6. With several sizes (`format.variants`), review the main size with `aav review <run>`, then `aav review <run> --formats <name>` for each other size and look at least at its sheets: a layout that works in 16:9 can crowd in 9:16.
