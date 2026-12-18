# Pacing

## Rules

- **One idea per scene.** Each scene answers a single question. If the narration needs an "and also", it becomes another scene.
- **Something changes on screen every 3 to 6 seconds:** a highlight, a new item, a diagram step or a cut. A scene that stays still for more than 6 seconds gets tiring.
- **A scene lasts as long as the speech plus half a second to a second of breathing room.** The math uses about 2.6 words per second in pt-BR and 2.7 in English, which is a calm explaining pace.
- **Scene between 2 and 30 seconds.** Under 2 cannot be read; over 30 is almost always two ideas.
- **Total duration within the format's range** (see `formats.md`).
- **Quote, pause, explain.** In a clip breakdown, the original clip plays alone, with its own sound; the explanation comes in the next scene, narrated. Narration and original sound together cannot be understood.
- **Short quoted clip:** 4 to 15 s, at most 20. Cut at the end of a sentence in the transcript, not mid-speech.

## Measured rules

| id | Level | What `eav qa` measures |
|---|---|---|
| `scene-duration` | error | duration of each scene between 2 and 30 s |
| `change-interval` | warning | longest stretch without a change in the scene (items, steps, nodes) above 6 s |
| `narration-fits` | warning | narration words divided by the speed, plus 0.5 s, fit in the scene |
| `one-idea-per-scene` | warning | narration with "and also" (or its pt-BR form "e também") |
| `quote-length` | warning | quoted clip (`mediaStart` to `mediaEnd`) longer than 20 s |
| `clip-audio-narration` | error | `MediaClipScene` with `audio: original` and narration in the same scene |
| `focus-dwell` | warning (error below 1.2 s) | time the camera stays on each whiteboard step (`MindMapScene`, `GraphScene`) before the next one: aim for 2.5 s, so the move ends and the viewer can read the node |
