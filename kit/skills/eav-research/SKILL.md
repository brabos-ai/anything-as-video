---
name: eav-research
description: Researches a theory or topic for an everything-as-video video and records each source with eav source add, so every fact on screen points to a page that was read and checked. Use after eav plan --topic, or whenever a video rests on facts from the web.
---

# eav-research: a topic with cited sources

Runs only in the **planning session**. The render has no network access and never opens a page.

## 1. Start the run

```bash
eav plan --topic "How does HTTP caching work?" --lang en-US --draft
```

It writes `inputs/topic/question.md`, an empty `research.md` and `sources.json`. The draft fails `eav spec validate` until sources are added: that is expected.

## 2. Research

- Prefer primary sources: the standard, the official documentation, the paper, the project's own README. Use secondary sources only to explain, never as the only proof of a fact.
- Read the page itself, not only a search snippet. Write what you learned in `research.md`, in your own words, with the page for each point.
- When sources disagree, say so in the video or leave the point out. Put what you could not confirm in `analysis.json` under `openQuestions`.

## 3. Record each source

```bash
eav source add <run> https://example.org/page --title "Page title" \
  --claim "What this page supports, in one sentence" \
  --quote "A short excerpt copied from the page" --check
eav source list <run>
```

- Only `https`, with no user or password in the address. Keep the query only when the page needs it; the fragment is dropped.
- `--quote` is the page's own words, at most 400 characters. `--check` reads the page and refuses the source when the quote is not there; always use it. Behind a proxy, set `NODE_USE_ENV_PROXY=1`.
- Each source becomes `web` evidence (with `accessed`, the day it was read), a claim in `analysis.json` and an item in the `SourcesScene`. Up to 6 sources go on screen; record the most important first.

## 4. Write the script

- Every scene that states a fact cites the `web` evidence in `evidenceIds`.
- Paraphrase. Quote on screen only a short part of a source, in quotes, with its title in the `SourcesScene`.
- Keep the `SourcesScene` before the closing scene (rule `cited-sources`, an error for a researched topic).
- Follow `eav-plan` for the rest (format `explainer` or `mechanism`).
