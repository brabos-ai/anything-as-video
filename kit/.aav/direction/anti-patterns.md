# What makes a video fail

Each item gives the mistake and the fix.

1. **Claim without proof.** Mistake: a scene that says "now it validates the email" without `evidenceIds`. Fix: link the scene to evidence in `analysis.json` (`code`, `observed`, `inference` or `web`). Rule `evidence-required`.
2. **Simulation passing as real.** Mistake: an animated mockup or sample data without a label. Fix: `"simulated": true` on the scene or the asset; the render adds the badge. A simulation is never the only evidence for a claim. Rule `simulated-marked`.
3. **Wall of code.** Mistake: 40 lines of a file on screen. Fix: up to 15 lines, only the quoted excerpt, with highlight steps. Rule `code-lines-visible`.
4. **Caption that repeats the slide.** Mistake: the on-screen text is the whole narration. Fix: keywords on screen, the full sentence in the narration.
5. **Two ideas in one scene.** Mistake: "this validates the email and also changes the database". Fix: two scenes. Rule `one-idea-per-scene`.
6. **Cut in the middle of a highlight.** Mistake: the diff scene ends while the highlighted line is still being explained. Fix: last step at least 1.5 s before the end. Rule `no-cut-mid-code`.
7. **Secret on screen.** Mistake: a token, password or internal URL shows up in the code, the spec or the log. Fix: the collector masks it (`[REDACTED]`), and `aav qa` fails if it finds a secret pattern.
8. **Published draft.** Mistake: a spec with `meta.draft: true` (generated without review). Fix: the agent reviews the script and narration and removes `draft`. Rule `draft-reviewed`.
9. **Made-up screen passing as a capture.** Mistake: `UIDemoScene` with a generated or downloaded screenshot, without a label. Fix: capture the running system with `aav capture` (the asset comes out with `provenance: captured` and the "real capture" badge), or use a print the user sent through `aav ingest` (it keeps `provenance: user` and its sha256); with no frontend or no environment, use an explanatory animation with `simulated: true`. A real capture never carries `simulated: true`. Rule `capture-provenance`.
10. **Media without a source.** Mistake: user video, image or audio in the spec without `source` (origin and sha256), or a downloaded video without rights confirmation. Fix: bring the media in with `aav ingest`, which records the source; for a link, only with `--rights-confirmed` after the user confirms they may use it. Generated media never enters as a third-party clip. Rule `media-provenance`.
11. **Narration over the quoted clip.** Mistake: `MediaClipScene` with original sound and narration at the same time, so nobody understands either. Fix: quote, pause and explain in the next scene; or use `"audio": "muted"` when the narration needs to talk about the image. Rule `clip-audio-narration`.
