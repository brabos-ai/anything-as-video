# Adapter: generic

`eav plan <file|folder|URL|"text">... [--draft]`

- File: copied to `inputs/` (text with secrets masked).
- Folder: copied without `.git`, `node_modules` and build folders, up to 20 MB in total.
- URL: only recorded in `materials.json`; the agent opens it with Playwright in the planning session and saves captures to `assets/`.
- Loose text: becomes `inputs/<n>-request-*.txt`.
- With `--draft`, writes a draft spec with an opening, points taken from the text and a closing, for the agent to rewrite.
