# Contributing

Thanks for helping improve everything-as-video. Issues and pull requests are welcome.

## Before you start

- For a bug, open an issue with the steps to reproduce, the `eav doctor` output and your OS.
- For a new feature, recipe or scene type, open an issue first so we can agree on the shape before you write code.
- Never attach private code, credentials or media you do not have the rights to share.

## Development setup

Requirements: Node.js 22.19 or newer, ffmpeg on `PATH`. Voice (Kokoro) needs Python 3.12 or 3.13 and is optional for most changes.

```sh
npm ci
npx hyperframes browser ensure
npm run build
npm test
```

`npm test` runs the whole suite, including an end-to-end render. Some voice and transcription tests are skipped when the local models are not installed.

## Pull requests

- Keep each pull request focused on one change and explain the before and after in the description.
- Add or update tests in `test/` for any behavior change. CI must be green.
- Keep the rules in `kit/.eav/direction/` and the skills in `kit/skills/` in sync with the code they describe.
- Write code, comments, docs and messages in English. Portuguese is only for data that is Portuguese on purpose, such as the pt-BR pronunciation lexicon or pt-BR on-screen labels.
- Do not add dependencies that send data over the network at render time. Rendering must stay offline.
- Do not commit media: no videos, audio, raster images or model files. Rendered videos go to `demo-out/` (ignored), and media that a test or an example spec needs is drawn by `scripts/make-fixtures.mjs` when the tests start (`npm run fixtures` draws it by hand). `test/repo-hygiene.test.mjs` fails when such a file is tracked. SVG diagrams are text and are fine.

## Releases

`main` is where pull requests land. Every push to `main` refreshes the `main` pre-release (installed with `--main`).

A stable release goes out through the `production` branch:

1. On `main`, set `"version"` in `package.json` to the new version (`X.Y.Z`) in a pull request.
2. Open a pull request from `main` to `production`. It lists everything that goes into the release.
3. When it is merged, the `release` workflow reads the version from `package.json`, creates the tag `vX.Y.Z` on that commit and publishes the stable release with the zip and `SHA256SUMS`. The installers pick it up through `releases/latest`.

If the tag `vX.Y.Z` already exists, the workflow fails with "Version already released" and publishes nothing: bump the version on `main` and open a new pull request to `production`. Beta builds still come from a `vX.Y.Z-beta.N` tag.

## License

By contributing, you agree that your contributions are licensed under the [Apache License 2.0](LICENSE).
