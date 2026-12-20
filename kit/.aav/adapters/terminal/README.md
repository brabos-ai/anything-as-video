# Adapter: terminal

`aav plan --terminal "npm test" [--terminal "..."] [--cwd <folder>] [--timeout <s>] [--draft]`
`aav plan --tape demo.tape [--draft]`

## --terminal: record real output

- Runs each command you name, in order, in `--cwd` (default: the current folder), with a timeout per command (default 30 s, up to 600). Only run commands you would run yourself: they run with your permissions.
- Records every line with its time and stream (stdout or stderr) and the exit code in `inputs/terminal/session.json`. Colors are removed, secrets masked, the run folder becomes `./` and your home folder becomes `~`.
- With `--draft`: format `cli-demo`, one `TerminalScene` per command that replays those exact lines (long output is cut in the middle with a `⋯ n` line).

## --tape: VHS recording

- Uses the [VHS](https://github.com/charmbracelet/vhs) you installed (MIT, tested with 2.0.1; it needs ttyd and ffmpeg). aav does not install or bundle it. Point to it with `AAV_VHS` or keep `vhs` on PATH.
- Copies the tape into `inputs/terminal/`, replaces every `Output` with `assets/terminal/<name>.mp4` and runs `vhs <tape>`. It never runs `vhs publish`: nothing is uploaded.
- The recording becomes a `captured` asset for `MediaClipScene`.

## Rules it feeds

- `terminal-provenance` (error): a `TerminalScene` only shows lines from the recorded session; anything else needs `"simulated": true`.

## Example and test

- Example tape: `examples/adapters/version.tape`.
- Tests: `test/adapters.test.mjs` (real output, home folder hidden, provenance check, a fake VHS that proves `publish` is never called).
