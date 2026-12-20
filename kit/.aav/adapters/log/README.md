# Adapter: log

`aav plan <file.log> [--draft]` or `aav plan --log a.log,b.log [--draft]`

- Picks up `.log` files on its own, and `.txt`/`.out` files whose lines look like a log (timestamps and levels).
- Reads plain lines (`2026-12-17 10:02:01,480 INFO ...`, ISO 8601, syslog), JSON lines (`{"time":...,"level":...,"msg":...}`) and `level=... msg=...`. Stack traces and indented lines stay with the event above them.
- Masks secrets before anything is written: the shared patterns plus what logs often carry without quotes (`token=...`, `password: ...`, `Authorization: Bearer ...`, `?api_key=...`, `user:password@` in connection strings). The masked copy goes to `inputs/log/<id>/<name>`; the original never enters the run.
- Writes `inputs/log/<id>/events.json`: counts per level, the first warning and error, repeated message shapes and up to 6 key events (start, first warning, first error and what follows it).
- Adds one `log` claim per key event to `analysis.json`, pointing to its line in the masked copy.
- With `--draft`: format `timeline`, with a `LogTimelineScene` of the key events and the first error highlighted.

## Rules it feeds

- `log-provenance` (error): every event on screen points to a line of the source log that says what the event says.
- `log-events` (warning): up to 6 events on screen.

## Example and test

- Example log: `examples/adapters/checkout.log` (fake values only).
- Valid spec that uses it: `examples/specs/valid/adapters/`.
- Tests: `test/adapters.test.mjs` (masking, plan, draft and the provenance check).
