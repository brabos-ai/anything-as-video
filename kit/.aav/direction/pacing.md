# Pacing

## Rules

- **One idea per scene.** Each scene answers a single question. If the narration needs an "and also", it becomes another scene.
- **Something changes on screen every 3 to 6 seconds:** a highlight, a new item, a diagram step or a cut. A scene that stays still for more than 6 seconds gets tiring.
- **A scene lasts as long as the speech plus half a second to a second of breathing room.** The math uses about 2.6 words per second in pt-BR and 2.7 in English, which is a calm explaining pace.
- **Scene between 2 and 30 seconds.** Under 2 cannot be read; over 30 is almost always two ideas.
- **Total duration within the format's range** (see `formats.md`).
- **Quote, pause, explain.** In a clip breakdown, the original clip plays alone, with its own sound; the explanation comes in the next scene, narrated. Narration and original sound together cannot be understood.
- **Short quoted clip:** 4 to 15 s, at most 20. Cut at the end of a sentence in the transcript, not mid-speech.

## Word anchors

A number of seconds guesses when a word will be said; an anchor follows the voice. Where a time field accepts it, write `{"word": "e-mail", "sentence": 1, "occurrence": 1, "offset": -0.2}` instead of a number:

- `word` (required): a whole word or short phrase of the same scene's `narration`, as written. Case, accents, punctuation and hyphens do not count (`e-mail`, `email` and `e mail` are the same).
- `sentence` and `occurrence` (from 1): needed when the word is said more than once. `occurrence` counts inside the sentence when `sentence` is given. `aav spec validate` lists the options.
- `offset` (seconds): added to the moment the word starts. This also holds for `until`: to keep a highlight through the word, anchor `until` to a later word or add an offset.

The time is the voice's own for that word (estimated from the letters with no voice), kept inside the scene. Before the voice, an `until` that only the estimate puts at or before `at` is a warning; `aav render` checks it with the real times. `aav review` lists what each anchor resolved to. Fields: `UIDemoScene` `highlights` and `zoom` (`at`, `until`); `at` of `bullets`, code `steps`, flow `nodes`, log `events`, terminal `lines`, source `items` and clip `notes`; `BeforeAfterScene.afterAt`; `MediaScene.pauseAt`. Whiteboard and `MediaScene` steps use `sentence` or a number.

## Measured rules

| id | Level | What `aav qa` measures |
|---|---|---|
| `scene-duration` | error | duration of each scene between 2 and 30 s |
| `change-interval` | warning | longest stretch without a change in the scene (items, steps, nodes) above 6 s |
| `narration-fits` | warning | narration words divided by the speed, plus 0.5 s, fit in the scene |
| `one-idea-per-scene` | warning | narration with "and also" (or its pt-BR form "e também") |
| `quote-length` | warning | quoted clip (`mediaStart` to `mediaEnd`) longer than 20 s |
| `clip-audio-narration` | error | `MediaClipScene` with `audio: original` and narration in the same scene |
| `focus-dwell` | warning (error below 1.2 s) | time the camera stays on each whiteboard step (`MindMapScene`, `GraphScene`) before the next one: aim for 2.5 s, so the move ends and the viewer can read the node |
