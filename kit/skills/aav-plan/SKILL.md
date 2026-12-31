---
name: aav-plan
description: Writes the script (plan.md) and the video.spec.json of an anything-as-video run following the direction guides (formats, pacing, transitions, effects, text). Use after analysis.json and before the render.
---

# aav-plan: script and spec

## 1. Choose the form of each part

Read `direction/formats.md`. A format is a starting point, not a mold: first list the parts of the explanation, then pick for each part the form that explains it best (a map, a diagram, a photo or a paused video, a chart, code, a list). When everything fits one format, use its id in `meta.recipe` (for example `pr-before-after` for a PR, `timeline` for an incident in a log). When the parts take different forms, use `"recipe": "mixed"` and give a scene its own `recipe` when it follows a format. Write the reason in `meta.recipeReason`. The total length must fit the range.

Nothing forces a video to stay in one style. Some moves that work (examples, not a list to follow):

- A mind map or graph gives the overview, then dives into one node (`detailOf`), explains it with photos, a paused video or a few animated words, and comes back out to the board (`continues`) to zoom out or dive into the next node. See `direction/transitions.md`.
- A title with the user's logo, then a diagram, then the real screen from a print they sent.
- A list of numbers over a dimmed photo (`background`).

## 2. The look: colors, fonts, background

Choose the look from the subject and the people who will watch, not by habit. Ask: what is this about, who reads it, where is it posted? A payment incident for a finance team, a recipe for a family and a game mechanic for teenagers should not look alike. Say the choice and why in `plan.md`. Keeping the default theme is fine when nothing calls for another one, and a theme or colors the user asks for come first.

**Theme.** `theme` is a named theme (`"default"`, or a file in `themes/custom/`) or an inline object in the spec, with no file to create. Give only what you change; the rest comes from the default theme.

- `colors`: `bg`, `surface` (cards and code), `surface2`, `ink` (text), `muted`, `accent`, `accent2` (with `accent`, the progress bar), `good`, `bad`, `badge` and `badgeInk` (badge; also the spoken word of the captions), `captionBg`, `addBg`, `delBg`, `highlight`. Write them as `#RRGGBB` or `rgba(r, g, b, a)`. A light theme changes all the text and surface colors together, `captionBg` included.
- `fonts`: `display` and `mono`, any family listed by `aav fonts` (sans, serif, display and mono families, all embedded in the video).
- `textPairs`: extra `["text color", "background color"]` pairs to check.

`aav spec validate` rejects an invalid color, an unknown family and any text pair under 4.5:1, naming the field and what to change.

**Background.** `background` at the top of the spec goes behind every scene; `scene.background` replaces it for one scene. Each takes `css`, inline `svg`, or both (a scene may also use a photo or video with `media`). The contract:

- The layer fills the frame, behind the scene's content. In `css`, `:root`, `html` and `body` mean the layer itself, and no selector reaches the scene's content.
- Use the theme colors as `var(--bg)`, `var(--surface)`, `var(--ink)`, `var(--muted)`, `var(--accent)`, `var(--accent2)`, `var(--ok)`, `var(--warn)`, `var(--danger)`, `var(--badge)`, `var(--badgeInk)`, so the background follows the theme.
- Animate with CSS `@keyframes` only. Every animation starts when its scene starts. No JavaScript, no SMIL (`<animate>`, `<set>`).
- Zoom, move and turn in 2D: `transform`, `translate`, `rotate` and `scale` animations are drawn sharp at any size. A 3D transform on an element that has one of those animations is refused by `aav spec validate`, because the zoom would come out blurry: `translateZ`, `translate3d`, `perspective()`, `rotateX`, `rotateY`, `rotateZ`, `rotate3d`, `scaleZ`, `scale3d`, `matrix3d`, or a depth value in `translate`, `scale` or `rotate`. Write the 2D form instead: `translateZ(40px)` as `scale(1.04)`, `rotateY(180deg)` as `scaleX(-1)`, `rotateZ(30deg)` as `rotate(30deg)`. Do not put `backdrop-filter` on a shape that grows: it blurs the zoom too. A still 3D transform inside a growing group is accepted but comes out blurry, so keep the group in 2D.
- Allowed CSS: style rules, `@media`, `@supports`, `@container`, `@keyframes`; no nesting. SVG: shapes, text, gradients, patterns, masks, clip paths, filters and `<style>`. Give a full-frame `<svg>` a `viewBox` and `preserveAspectRatio="xMidYMid slice"`.
- Nothing from outside: no `url()` or `href` except `#id` of the same background, no `@import`, `@font-face`, images or `<foreignObject>`.
- At most 64 KB (65536 bytes) of `css` plus `svg` per background.
- Text must keep 4.5:1 against every pixel the background puts under it, at every instant. Render QA measures it (`background-contrast`). Keep the area behind text calm, or put a scrim over the pattern.

Some starting points, not a list to choose from. Draw what fits the subject.

A blueprint grid for architecture:

```json
"theme": { "colors": { "bg": "#08233F", "surface": "#0E2F52", "surface2": "#143C66", "accent": "#8FD3FF" }, "fonts": { "display": "IBM Plex Sans", "mono": "IBM Plex Mono" } },
"background": { "css": ":root{background-color:var(--bg);background-image:linear-gradient(rgba(143,211,255,0.08) 2px,transparent 2px),linear-gradient(90deg,rgba(143,211,255,0.08) 2px,transparent 2px);background-size:80px 80px}" }
```

A light editorial page for a story or an explanation for a wide audience:

```json
"theme": { "colors": { "bg": "#FBF7F0", "surface": "#FFFFFF", "surface2": "#F0E9DC", "ink": "#1F1B16", "muted": "#5A5248", "accent": "#8A3B12", "accent2": "#1D5C63", "good": "#1F6B33", "bad": "#A32020", "captionBg": "rgba(255,255,255,0.92)" }, "fonts": { "display": "Lora" } },
"background": { "css": ":root{background:radial-gradient(circle at 85% 10%,#F0E4CF,var(--bg) 60%)}" }
```

Slow shapes for a product or a launch:

```json
"theme": { "colors": { "bg": "#120B24", "accent": "#FF9ECF", "accent2": "#9BE8FF" }, "fonts": { "display": "Space Grotesk" } },
"background": {
  "css": ":root{background:var(--bg)} .orb{opacity:0.12;animation:float 9s ease-in-out infinite alternate} @keyframes float{to{transform:translate(80px,-60px)}}",
  "svg": "<svg viewBox=\"0 0 1920 1080\" preserveAspectRatio=\"xMidYMid slice\"><circle class=\"orb\" cx=\"1600\" cy=\"220\" r=\"260\" fill=\"var(--accent)\"/><circle class=\"orb\" cx=\"260\" cy=\"920\" r=\"320\" fill=\"var(--accent2)\"/></svg>"
}
```

## 3. The user's material

When the user hands over a logo, photos, prints or videos to use, ingest them as material (`aav ingest <files|folder> --run <run> --role material`, or `--list` with one file per line and what it shows; skill `aav-ingest-media`). Read each asset's `description` and the suggested scenes in `ingest/<name>/media.json`, then decide where each one explains something: `TitleScene.logo`, a `MediaScene` (zoom and label on a detail with `steps`, a video paused on a keyframe with `pauseAt`), a scene `background`, or a `UIDemoScene` for a print of a system (no need to run `aav capture`). Material is not quoted: no evidence, no badge. If some material does not fit anywhere, leave it out and say so in `plan.md` (rule `material-unused`).

## 4. Script in plan.md

One line per scene: what question the scene answers, what appears, which claim from `analysis.json` it uses. One idea per scene.

## 5. video.spec.json

Schema: `schemas/video.spec.schema.json`. The points that fail most often:

- **Available scenes:** `TitleScene`, `BulletScene`, `CodeDiffScene`, `DiagramScene`, `DataFlowScene`, `BeforeAfterScene`, `ResultScene`, `UIDemoScene`, `MediaClipScene`, `LogTimelineScene`, `ChartScene`, `TerminalScene`, `SourcesScene`, `MindMapScene`, `GraphScene`, `MediaScene`. See the props in the schema and the examples in `examples/specs/valid/tour`, `examples/specs/valid/adapters`, `examples/specs/valid/whiteboard` and `examples/specs/valid/mixed` in the repository.
- **Log:** `LogTimelineScene` has `props.source` (the masked log in `inputs/log/`) and up to 6 events, each with the `line` it came from and `highlight` on the one that matters (rule `log-provenance`).
- **Numbers:** `ChartScene` takes its values from a table: `props.source` is `{path, table, labelColumn, valueColumn}` pointing to `tables.json`; up to 8 items; `kind` is `bar` or `line` (rule `chart-data-source`).
- **Terminal:** `TerminalScene` has `props.source` (`inputs/terminal/session.json`) and replays its lines (`cmd`, `out`, `err`, `skip`); anything else needs `"simulated": true` (rule `terminal-provenance`).
- **Sources:** a video that rests on `web` evidence ends with a `SourcesScene` before the closing, listing each source (`aav source add` adds it for a topic) (rule `cited-sources`).
- **Screens of a system:** `UIDemoScene` shows a screenshot or recording from `aav capture` (skill `aav-capture`), with `highlights` (`click` or `box`) and `zoom` on boxes in media pixels. A print the user sent through `aav ingest` also goes in. Any other screen only goes in with `"simulated": true` (rule `capture-provenance`).
- **User material:** `MediaScene` shows a photo, logo, print or short video that illustrates the narration (`steps` with `box`, `scale`, `label` on details; `pauseAt` to freeze a video on a frame). Any scene can take a photo or video `background` (`{"media": "<asset>", "dim": 0.72}`). These scenes need no `evidenceIds` for the material itself.
- **User media:** `MediaClipScene` quotes a segment of video, audio or image that came from `aav ingest` (skill `aav-ingest-media`), with `mediaStart`/`mediaEnd` in seconds of the original media. A segment with its original sound has no `narration`: the explanation comes in the next scene (rule `clip-audio-narration`).
- **Look:** `theme` and `background` are described in section 2.
- **Proof:** every scene except `TitleScene` and `MediaScene` has `evidenceIds` that exist in `evidence` (copy the claims from `analysis.json`).
- **Timing:** each scene between 2 and 30 s; it lasts as long as the speech (about 2.6 words per second in pt-BR, 2.7 in en-US) plus 0.5 s; something changes on screen every 3 to 6 s (items, steps, nodes).
- **Word anchors:** when something must appear as a word is said, give the time as the word instead of seconds: `"at": {"word": "e-mail"}`, with optional `sentence` and `occurrence` (both from 1) when it is said more than once, and `offset` in seconds (`-0.2` = a little before). Fields: `UIDemoScene` `highlights`/`zoom` `at` and `until`, `at` of bullets, code `steps`, flow nodes, log events, terminal lines, sources and clip `notes`, `afterAt` and `pauseAt`. The word comes from the narration of the same scene as written (not the lexicon's pronunciation). See `direction/pacing.md`.
- **Text:** up to 4 supporting items of about 7 words; title of up to 8 words; the full narration becomes captions, so the screen shows only keywords.
- **Code:** up to 15 lines, only the quoted snippet, with highlight `steps`; the last step at least 1.5 s before the end of the scene.
- **Transitions:** `cut` (default), `fade` only at the opening, the closing or on `chapter: true`, `push-left`/`push-right` with a sense of moving forward, `zoom-in` for detail, `zoom-out` back to the wider view.
- **Diagrams:** write Mermaid in a `.mmd` file and generate the SVG with `aav diagram file.mmd --run <run> --id name`; add the asset the command prints.
- **Size:** `format` takes an aspect (`"preset": "16:9"`, `9:16`, `4:5`, `1:1`, `3:4`), a placement where the video is posted (`"placement": "instagram-reels"`, with its safe area) or `width` and `height`. For social media or several sizes from one spec (`format.variants`), follow skill `aav-social`; `aav formats` lists them.
- **Whiteboard:** to explain a topic or a flow on a hand-drawn board, use `MindMapScene` (Mermaid mind map inline, opens branch by branch) or `GraphScene` (layout from `aav diagram file.mmd --sketch`, zoom on one part per sentence), with `steps` tied to narration sentences. See skill `aav-whiteboard`.
- **Assets:** path relative to the run, no URL; `provenance` always filled in; simulation with `"simulated": true`.
- **Language:** `meta.language` is `pt-BR` or `en-US`. Use the language the user writes in or asks for; use `en-US` when unclear. Write the narration and the on-screen text in that language: the voice reads the text as written, and `aav spec validate` warns (`narration-language`) when the narration reads as the other language.
- **Voice:** for a narrated video, choose the voice by the video language in `.aav/voice/catalog.json` (rules in `.aav/voice/VOICES.md`): en-US uses `af_heart` (default) or `am_michael` (male); pt-BR uses `pm_alex` (default) or `pf_dora` (female); `piper_faber` (Piper, native Brazilian accent) only when the user asks for it, after `aav setup --voice --piper`, and never in a video for a client, an ad or paid content (non-commercial license; validate warns `voice-license`), with `"voice": {"engine": "piper", "voice": "piper_faber"}`. Never a voice from another language, and never `pm_santa`/`am_santa`. Example: `"voice": {"engine": "kokoro", "voice": "af_heart"}`. Each scene's `narration` becomes speech and captions, and the scene grows if the speech is longer. Requires `aav setup --voice` once.
- **Captions:** the default is a block of the sentence at a time. For captions that follow the speech word by word, add `"captions": {"style": "karaoke"}` (the phrase shows whole and each word lights up as it is said), `"highlight"` (a colored box jumps onto the word being said) or `"pop"` (each word pops in as it is said). With a voice, each word is timed by the voice itself; without one, by its letters. Optional: `maxWords` (words per caption), `highlight`, `color`, `boxText` (hex colors; the theme's by default) and `uppercase`. Use a word style when the person asks for it or for social media (skill `aav-social`).
- **Pronunciation:** in pt-BR, every English term, brand or acronym in the narration must sound the way a Brazilian says it. The kit already covers common terms (`.aav/voice/lexicon.json`); for the others, add to `voice.lexicon` the Brazilian spelling with the stressed syllable accented (`{"match": "Kubernetes", "say": "cubernétis", "ignoreCase": true}`, where `say` is a pt-BR respelling). `aav spec validate` lists under `voice-foreign-word` what is still missing. The captions keep the original spelling.

## 6. Check before the render

```
aav spec validate <run>
aav qa <run> --spec-only
```

Fix every error (each one cites the rule and the guide). You may keep warnings when you have a reason. Remove `meta.draft` only after reviewing the script and narration.
