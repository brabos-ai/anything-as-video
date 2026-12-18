---
name: eav-qa
description: Checks an everything-as-video video before delivery (file, frames, text that fits its boxes, contact sheet, secrets and direction rules) and decides whether to deliver or fix the spec. Use after eav render.
---

# eav-qa: check before delivering

1. Run `eav qa <run>` (`eav render` already runs it once; run it again after any change). With several sizes (`format.variants`), it checks every size already rendered; each has its own report in `formats/<name>/qa/`.
2. Open `qa/contact-sheet.png` (and `formats/<name>/qa/contact-sheet.png` for each other size) and look at every frame: cut-off text, overlap, empty scene, captions over the code.
3. Read `qa/qa-report.json`:
   - `codec`, `pixel-format`, `dimensions`, `duration`, `decode`: the file is correct.
   - `frames-not-blank`: no scene came out empty.
   - `text-fit`: every text stays inside its box (a node, a card, a caption, a badge) with a small gap to the border, and inside the frame. Measured in Chromium on the composition, with the real fonts. An error names the scene, the text and how many pixels it runs past each side: shorten the text, break a file name at a dot or slash, or use fewer nodes, then render again. A text cut with an ellipsis on purpose is only a warning. Texts on a moving camera layer are checked against their own box, not the frame, so still look at those frames on the contact sheet. In a MindMapScene or GraphScene, each node's text is checked against the node's own shape (rectangle, ellipse, diamond...), and the camera is put at every step: the nodes in focus (everything drawn so far when the whole board shows) must sit inside the board. An error there ("past rect node", "past board at step 3") means a label too long for its node or a step that frames too much: shorten the label, regenerate the layout with `eav diagram --sketch`, or split the step.
   - With a placement (`format.placement`, skill `eav-social`), `text-fit` also fails a text that reaches into the area the app's interface covers ("in safe area (Instagram Reels: caption, profile name and bottom controls)"), warns on a band only some views crop (the 3:4 profile grid of a 4:5 post), and fails a source chip or badge that sits on top of another text. `placement-length` warns when the video is longer than the placement takes.
   - `secrets`: no token, password or key pattern in the spec, the composition, the captions or the log.
   - `direction`: the rules from the guides (each problem cites a rule and a guide). Adapter rules compare the scenes with what the run recorded: `log-provenance` (log lines), `terminal-provenance` (session output), `chart-data-source` (table values), `cited-sources` (sources shown). Fix the scene, never the recorded file.
   - `voice-language`: the voice that spoke matches the video language (catalog in `.eav/voice/catalog.json`). If it fails, change `voice.voice` to a voice for the `meta.language` language and render again.
   - `audio`, `audio-level`, `audio-sync`: the narration exists, has volume and ends together with the video.
4. If something fails, fix `video.spec.json` (not the generated composition) and render again.
5. When delivering, say: where the video is, how long it is, and which claims it makes with which proof. Point out any scene that is a simulation.
