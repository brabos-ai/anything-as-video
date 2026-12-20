# Adapter: site

`aav plan --site <url> [--draft]`

- Opens the page with the Playwright and Chromium that `aav setup` installed (the same browser the render uses), at 1280x720 with device scale 1.5.
- Reads the title, description, headings (with their position on screen), links and the text as Markdown. Takes up to 3 screenshots to `assets/site/` as `captured` assets.
- Password fields and anything matching the capture masks are hidden before each screenshot. The text is masked for secrets.
- The query string and fragment are dropped from every address it records (they often carry a session).
- Writes `site/<id>/site.json` and `site/<id>/page.md`, with the hosts the page loaded.
- With `--draft`: format `site-tour`, a `UIDemoScene` per screenshot with the headings highlighted.

Only open sites you are allowed to read. For your own app, prefer `aav capture` with a script: it can sign in with test data and record a flow.

## Rules it feeds

- `capture-provenance` (error): screenshots shown as real come from a capture.

## Example and test

- The sample app `examples/demo-app` (run `node examples/demo-app/server.mjs`).
- Tests: `test/adapters.test.mjs` (masked password, no query in the spec, valid draft).
