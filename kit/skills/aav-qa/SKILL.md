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
   - `scene-boundaries`: every scene starts on its frame in the final video (1 frame of tolerance), checked against the scene segments. A failure names the scene and how many frames off it is: render again with `--no-cache`; if it persists, tell the person.
   - `speech-sync`: each scene starts speaking when `audio/timeline.json` says (0.1 s of tolerance), measured in the audio of the final file (also the sound of a clip with no narration). A failure names the scene and the seconds: render again.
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
   - `review.md`: the checklist, the **suspects** (what the timings, the capture and the frame scan already point to), a table of every **pointing effect** and, per scene, one row per frame with the time, why the frame was taken, what the narration is saying at that instant (the spoken word in **bold**, `|` for a pause), what the camera is doing and what is on screen.
   - `sheets/`: one contact sheet per scene, each tile numbered with its time.
   - `frames/`: every frame at review size (`--size`, 480 px by default), to open when a tile is too small.
   - `targets/`: one **target map** per scene with pointing effects: the source screenshot or media with every highlight, click, zoom and media step box in orange (`#n +time`) and, when the media came from `aav capture`, every element the capture recorded in green with its label.
   - `scan/`: a strip of the frames around each finding of the **frame scan**, frame by frame.
   - `review.json`: the same data, structured.
   After a partial render (some scenes reused), `review.md` has a **Partial render** section: the scenes rendered again (also marked on their headings) and every **splice** between scenes, each with the last frame before it and the first frame after. Reviewing the redone scenes is still required.
   The frames are taken where things happen, not only on a clock: the start, middle and end of each scene; each sentence; each element **starting to come in, fully in, starting to leave and gone** (read from the composition, so every title, item, box, label, picture and card counts); each camera move; and, for each pointing effect, its start, its peak, its end and the instant the narration names it. On top of that, a frame every `--every` seconds (2 by default). Moments closer than 0.2 s share one frame, which lists them all, so the same instant is never exported twice.
   The **frame scan** decodes every frame of the video at a small size and finds what no interval catches: a blink of one to three frames (something that flashes or vanishes for an instant), a move that shakes (`jitter`: during a pan or a zoom, frames step back toward an earlier position instead of gliding), a flat frame (black, white, one color) inside a scene, an abrupt jump inside a scene, a move cut halfway by the scene's end.
   Look closer at a part you doubt with `--every 0.5` (any fraction, down to 0.1) and `--from`/`--to` (seconds of the video): `aav review <run> --every 0.25 --from 12 --to 16`. An explicit `--every` is never thinned; without it, a long video caps at `--max` frames (120) by thinning the plain interval frames only.
2. Read the suspects first, open each scan strip and each target map, then open **every** sheet and go through every row of `review.md` against its tile. Check, for each scene:
   - **sync**: what is on screen is what the narration says at that instant. A zoom, a highlight, a click, a focused node or an item appears when its name is said (within about 1 s), not seconds before or after. For each pointing effect, compare its "starts" frame with its "narration says" frame. A suspect `out-of-sync` gives both times.
   - **target**: each highlight, click (the cursor goes to it), zoom, mark or focused node sits exactly on the thing named, not next to it or on the previous one. Check it on the target map (orange on the right green box) and on the effect's "at its peak" frame. A suspect `off-target` names the box and where the capture found the element.
   - **elements**: each element comes in, stays and goes out cleanly (its four frames): nothing half drawn, cut, overlapping or covering another.
   - **camera**: each framing holds about 2 s or more. No zoom in, zoom out, zoom in in a row (`camera-bounce`), no move right after another (`camera-rush`), no framing that cuts what it wants to show.
   - **scene**: no sentence talks about something that already left the screen or has not appeared yet.
   - **legible**: text big enough at the real size, not cut, not under a caption or another element, with contrast.
   - **flow**: no unwanted `flash`, `jitter`, `blank` or `jump` from the frame scan (open its strip), no empty or frozen stretch, no silence longer than 2 s (`silence`), the end does not cut a sentence or an animation.
3. Fix what fails in `video.spec.json` (never the composition), then `aav render` and `aav review` again. Typical fixes:
   - A box off its target: move it onto the element (the green box on the target map is where the capture found it; its numbers are in `capture/<name>/capture.json`). The cursor follows the click highlights, so a click on the wrong place is fixed the same way.
   - Something appears early or late: tie it to its sentence instead of a fixed time (`steps[].sentence` in media and board scenes, no `at` on bullets) or anchor it to the word (`"at": {"word": "..."}`, `direction/pacing.md`), or move `at` to the time `review.md` shows for the word (times with `+` are from the start of the scene, the unit `at` uses).
   - `UIDemoScene` zooms in and out in a row: drop the first zoom's `until` (or set it to the next zoom's `at`) so the camera goes from box to box, merge two boxes into one, or space the zooms 2 s apart. Same idea for a board: fewer steps, or longer sentences per step.
   - Silence: shorten the scene's `duration` or give the narration what is still on screen.
   - A blink or a jump the scan found: open its strip, find the element or move that causes it and fix that scene (an exit cut by the scene's end, an animation that restarts, media that does not load).
   - Text too small or cut: fewer words, a bigger zoom, or split the scene.
4. Each new render you review is one round (`review.json` counts them). Stop after **3 rounds**: deliver the best version and say plainly what is still not right and why.
5. Write `review/verdict.md` before delivering: the round, each checklist item with what you saw (ok, or what you fixed and how), each pointing effect (on target and in sync, or what you fixed), and anything left. Base each line on frames you looked at, never on the suspects alone: the checks do not see everything in the picture, and a scene with no suspect can still be wrong.
6. With several sizes (`format.variants`), review the main size with `aav review <run>`, then `aav review <run> --formats <name>` for each other size and look at least at its sheets: a layout that works in 16:9 can crowd in 9:16.
