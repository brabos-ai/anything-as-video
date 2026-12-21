# On-screen text and captions

## Rules

- **Short support text:** up to 4 items per scene, about 7 words each. The text sums up the speech, it never repeats the whole sentence.
- **Title with up to 8 words.**
- **Readable code:** at most 15 visible lines, ideally up to 80 characters per line (60 in a narrow frame: 9:16, 4:5, 3:4; the lint checks every size in `format.variants`). Trim the excerpt to show only what the narration quotes.
- **Hierarchy:** one main element per frame; the accent color goes only on what the narration is quoting.
- **Contrast:** at least WCAG AA (4.5:1) between text and the theme background.
- **Captions always generated** from the narration, split by sentence, in their own band at the bottom, outside the code area. Also written to `captions.srt`. In a taller frame the band moves up, and with a placement (Reels, Shorts, TikTok) it sits above the area the app covers with its own caption and buttons.
- **Caption styles:** `captions.style` in the spec. `block` (default) shows up to 12 words of the sentence. `karaoke`, `highlight` and `pop` follow the speech word by word: the voice reports when each word is spoken (Kokoro's phoneme timings), so the highlight lands on the word being said; without a voice, each word gets a share of its caption by its letters. Word captions are short (6 words for karaoke, 4 for the others, `maxWords` to change it) and start anew at each sentence and pause. The styles live in `cli/src/captions/`, one module per style.
- **Safe area:** a placement (`format.placement`) keeps the content, the chips and the captions out of the parts of the frame the app's interface covers; QA fails any text found there (`text-fit`). See skill `aav-social`.

## Measured rules

| id | Level | What `aav qa` measures |
|---|---|---|
| `support-lines` | error | more than 4 support items in a scene |
| `words-per-line` | warning (error above 12) | words per support item |
| `title-length` | warning | words in the title |
| `code-lines-visible` | error | lines of code in a `CodeDiffScene` |
| `code-line-length` | warning | characters per line of code |
| `contrast-aa` | error | contrast of the theme's text colors against the background |
| `diagram-legibility` | error | text of a focused node smaller than 24 px at 1080p (warning below 16 px on the overview) |
| `diagram-size` | warning | more than 12 nodes in a graph or 24 in a mind map, more than 7 children on a node, labels longer than 6 words |
