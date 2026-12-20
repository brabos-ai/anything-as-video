# Adapter: pr

`aav plan --pr base..head --repo <folder> [--draft]`

- Uses the `git merge-base` of `base` and `head`, so it works with a branch, tag or commit.
- Writes `inputs/pr/diff.patch`, `inputs/pr/commits.json` and `inputs/pr/files.json`.
- Masks secrets in the diff and in commit messages before writing (`[REDACTED]`).
- Creates `analysis.json` with one `code` claim per changed hunk (file and lines on the new side).
- With `--draft`, writes a draft `video.spec.json` in the `pr-before-after` format (opening, commit summary, up to 3 code excerpts and tests). The draft comes out with `meta.draft: true` and needs the agent's review.

It does not read PRs from GitHub through the API yet: point it at a local clone with the branch.
