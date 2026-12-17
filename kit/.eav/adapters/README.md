# Adapters

An adapter is a shortcut for one kind of input. The generic path always works: `eav plan` accepts any file, folder, URL or text, and the agent does the analysis.

| Adapter | Command | What it collects |
|---|---|---|
| `generic` | `eav plan <things>...` | copies the materials to `inputs/`, masks secrets in text, records URLs for the agent to open |
| `pr` | `eav plan --pr base..head --repo <folder>` | commits, files and diff of the range, with secrets masked, and initial claims per changed hunk |

New adapters (log, reel, spreadsheet, issue) come in as a folder here, with a `README.md` saying what they collect and how it becomes `materials.json` and `analysis.json`.
