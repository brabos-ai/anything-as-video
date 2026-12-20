---
name: aav-terminal
description: Records a real command line session (aav plan --terminal) or a VHS tape (aav plan --tape) for an anything-as-video video, so the TerminalScene shows exactly what the commands printed. Use when the video explains a CLI, a build, a test run or any terminal output.
---

# aav-terminal: real terminal output

Runs only in the **planning session**.

## Record the commands

```bash
aav plan --terminal "npm test" --terminal "npm run build" --cwd <project> --timeout 60 --draft
```

- The commands run with the user's permissions, in order, in `--cwd`. Run only what they asked for or what is safe to run on their machine (tests, builds, `--help`, read-only commands). Never a command that deletes, publishes, deploys or sends anything.
- Each line is recorded with its time, its stream and the exit code in `inputs/terminal/session.json`. Colors are removed, secrets masked, the run folder becomes `./` and the home folder `~`.
- The draft has one `TerminalScene` per command. Shorten with `skip` lines (`⋯ n`), highlight the line that matters, and keep the rest exactly as recorded: a line that is not in the session fails `terminal-provenance`.
- To show a terminal that did not run (an idea, a future command), mark the scene `"simulated": true` and say so in the narration.

## VHS tape (optional)

```bash
aav plan --tape demo.tape --draft
```

- Uses the VHS the user installed (`vhs` on PATH or `AAV_VHS`; it needs ttyd and ffmpeg). aav never installs it.
- aav replaces every `Output` line with `assets/terminal/<name>.mp4` and runs `vhs <tape>`. Never run `vhs publish`: it uploads the recording.
- The recording is a `captured` asset for a `MediaClipScene`. Check the tape before running it: it types and runs commands.

## Then

Follow `aav-plan` (format `cli-demo`), `aav-render` and `aav-qa`.
