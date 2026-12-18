# On-screen text and captions

## Rules

- **Short support text:** up to 4 items per scene, about 7 words each. The text sums up the speech, it never repeats the whole sentence.
- **Title with up to 8 words.**
- **Readable code:** at most 15 visible lines, ideally up to 80 characters per line (60 in vertical). Trim the excerpt to show only what the narration quotes.
- **Hierarchy:** one main element per frame; the accent color goes only on what the narration is quoting.
- **Contrast:** at least WCAG AA (4.5:1) between text and the theme background.
- **Captions always generated** from the narration, split by sentence, in their own band at the bottom, outside the code area. Also written to `captions.srt`.

## Measured rules

| id | Level | What `eav qa` measures |
|---|---|---|
| `support-lines` | error | more than 4 support items in a scene |
| `words-per-line` | warning (error above 12) | words per support item |
| `title-length` | warning | words in the title |
| `code-lines-visible` | error | lines of code in a `CodeDiffScene` |
| `code-line-length` | warning | characters per line of code |
| `contrast-aa` | error | contrast of the theme's text colors against the background |
| `diagram-legibility` | error | text of a focused node smaller than 24 px at 1080p (warning below 16 px on the overview) |
| `diagram-size` | warning | more than 12 nodes in a graph or 24 in a mind map, more than 7 children on a node, labels longer than 6 words |
