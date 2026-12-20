# Adapter: topic (theory or subject with research)

`aav plan --topic "How does HTTP caching work?" [--draft]`, then `aav source add` for each source.

- Writes `inputs/topic/question.md`, an empty `research.md` for the agent's notes and `sources.json`.
- With `--draft`: format `explainer`, with placeholders the agent fills in after researching. The draft fails `spec validate` (`evidence-required`, `cited-sources`) until sources are added, on purpose.

## Recording sources

```bash
aav source add <run> https://example.org/page --title "Page title" \
  --claim "What the page supports" --quote "A short excerpt from the page" --check
aav source list <run>
```

- Only `https` addresses, with no user or password in them; the fragment is dropped.
- The quote is at most 400 characters and must be the page's own words. With `--check`, aav reads the page and refuses the source if the quote is not on it.
- Each source becomes `web` evidence with the day it was read (`ref.accessed`), a claim in `analysis.json` and an item in the video's `SourcesScene` (added before the closing scene when missing, up to 6 items).
- Adding the same address again updates it.

Behind a proxy, Node needs `NODE_USE_ENV_PROXY=1` for `--check` to reach the page.

## Rules it feeds

- `web-evidence` (warning): web evidence has an https url and `ref.accessed`.
- `cited-sources` (error for a researched topic): the video shows its sources in a `SourcesScene`.

## Example and test

- Valid spec with two web sources: `examples/specs/valid/adapters/`.
- Tests: `test/adapters.test.mjs` (source checks, refused quote, the SourcesScene added to the spec).
