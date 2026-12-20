# Adapters

An adapter is a shortcut for one kind of input. The generic path always works: `aav plan` accepts any file, folder, URL or text, and the agent does the analysis.

| Adapter | Command | What it collects |
|---|---|---|
| `generic` | `aav plan <things>...` | copies the materials to `inputs/`, masks secrets in text, records URLs for the agent to open |
| `pr` | `aav plan --pr base..head --repo <folder>` | commits, files and diff of the range, with secrets masked, and initial claims per changed hunk |
| `log` | `aav plan app.log` or `--log a.log,b.log` | masked copy, events per level, first error and key events; draft `timeline` with `LogTimelineScene` |
| `doc` | `aav plan file.pdf data.xlsx` or `--doc ...` | text and tables through MarkItDown (`aav setup --docs`), CSV/TSV directly; draft `infographic` with `ChartScene` or `doc-summary` |
| `site` | `aav plan --site <url>` | title, headings, links, text and real screenshots; draft `site-tour` |
| `terminal` | `aav plan --terminal "cmd"` or `--tape demo.tape` | the real output of each command with its timing, or a VHS recording; draft `cli-demo` with `TerminalScene` |
| `topic` | `aav plan --topic "question"` + `aav source add` | the question and the sources the agent checked; draft `explainer` with `SourcesScene` |

Each adapter only improves an input that already works through the generic path. New adapters come in as a folder here, with a `README.md` saying what they collect and how it becomes `materials.json` and `analysis.json`, an example and a test.
