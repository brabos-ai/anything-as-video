---
name: aav-social
description: Makes an anything-as-video video for social media in the right size for where it will be posted (Instagram Reels, Stories or feed, TikTok, YouTube Shorts, LinkedIn feed, X...), and renders the same video in several sizes from one spec. Use when the person names a network, a placement, an aspect ratio (9:16, 4:5, 1:1...) or a pixel size, or wants versions for more than one place.
---

# aav-social: one video, the sizes each place needs

Runs in the **planning session**, while writing `video.spec.json` (skill `aav-plan`), and again at the render. The size depends on **where** the video is shown, not on the network: Instagram alone has Reels and Stories (9:16), the feed (4:5, 3:4 or 1:1) and the profile grid that crops to 3:4.

## 1. Pick the size

Ask where the video goes only when the person did not say. Then:

- **A placement** when you know where it is posted: `"format": { "placement": "instagram-reels", "fps": 30 }`. A placement brings the size, the area the app's own interface covers (profile, caption, like and share buttons) and the length the platform takes. `aav formats` lists them; `aav formats instagram-reels` shows one with its safe area and sources.
- **An aspect** when the place is generic or not in the table: `"preset": "9:16"` (also `16:9`, `4:5`, `1:1`, `3:4`, or any `N:M` such as `2:3`). The old names `landscape`, `vertical`, `square` and `portrait` still work. An aspect has no safe area: keep text away from the edges yourself.
- **A free size** for anything else: `"width": 1080, "height": 1620`. Even numbers, 320 to 3840 px, at most 3:1.

| Place | Use |
|---|---|
| Instagram Reels, Facebook Reels | `instagram-reels`, `facebook-reels` (9:16, up to 3 min) |
| Instagram Stories | `instagram-stories` (9:16, 60 s per card) |
| Instagram feed | `instagram-feed` (4:5), `instagram-feed-3x4`, `instagram-feed-square` |
| TikTok | `tiktok` (9:16) |
| YouTube Shorts / YouTube | `youtube-shorts` (9:16, up to 3 min) / `youtube` (16:9) |
| LinkedIn | `linkedin-feed` (4:5), `linkedin-feed-square`, `linkedin-landscape`, `linkedin-vertical` |
| X, Pinterest | `x-feed` (16:9, 140 s), `pinterest-video` (2:3) |

The table lives in the kit (`.aav/formats/placements.json`) with the date it was checked and its sources. Platforms change these often; when a size or a safe area looks wrong, check the sources and update the table.

## 2. Several sizes from one spec

List the other sizes in `format.variants` (placements, aspects or sizes, as strings or objects):

```json
"format": { "placement": "instagram-reels", "fps": 30, "variants": ["instagram-feed", "linkedin-feed", "youtube"] }
```

`aav render <run>` renders the main size in the run folder and each variant in `formats/<name>/` (its own `video.mp4`, `captions.srt`, `qa/qa-report.json` and contact sheet). The narration is made once and shared. `aav render <run> --formats tiktok,1:1` renders only the sizes listed. `aav plan ... --draft --format instagram-reels --variants 4:5,16:9` writes the sizes into the draft.

Every scene lays itself out for each size: a wide frame puts things side by side, a tall one stacks them, and a whiteboard's camera frames each node for that size. Write the spec once; do not make one spec per size.

## 3. Write for the feed

- **Hook in the first 2 seconds:** the first scene says what the viewer gets ("Your API is slow for one reason"), not a logo or a long title. Keep the `TitleScene` short (2 to 3 s) or open on the first point.
- **Sound off by default:** most feeds start muted. The narration becomes burned-in captions, so every sentence must read well on its own. Keep sentences short. A word style holds attention better on a feed: `"captions": {"style": "karaoke"}` (or `highlight`, `pop`) lights each word the moment the voice says it.
- **Length:** stay inside the placement's limit (`aav formats <name>`; QA warns with `placement-length`). Short placements work best at 15 to 60 s: one idea, three supporting points at most.
- **Big, few words:** in 9:16 and 4:5 the frame is narrow; at most 3 items per scene, titles of up to 6 words, code of up to 44 characters per line (the lint checks every size the spec renders).
- **Safe area:** with a placement, aav keeps titles, chips and captions out of the area the app covers. Do not place text by hand near the top or the bottom of a Reel, Short or TikTok.

## 4. Check

```
aav spec validate <run>        # sizes known, variants not repeated
aav render <run>               # every size, each with its QA
aav qa <run>                   # checks every size already rendered
```

QA per size: `dimensions` (the file has the size of that format), `text-fit` (no text outside its box or the frame, none under the app's interface, a chip never on top of a title), `placement-length` (a warning when the video is longer than the placement takes). Open the contact sheet of each size before delivering: a layout that is correct can still look crowded in 9:16. The final visual review (`aav review <run>`, then `aav review <run> --formats <name>` for each other size; skill `aav-qa`) is required before delivering.

Never post anything yourself. Give the person the files, one per place.
