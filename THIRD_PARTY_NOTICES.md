# Third-party notices

anything-as-video uses the packages below, with versions pinned in `package-lock.json` and in `kit/.aav/engine/package-lock.json`. The release zip carries only the aav code and the kit (which includes the fonts listed below); the render dependencies are downloaded by `aav setup` straight from the npm registry.

| Package | Version | License | Use |
|---|---|---|---|
| hyperframes | 0.10.46 | Apache-2.0 | HTML composition and MP4 rendering |
| shiki | 4.6.1 | MIT | syntax highlighting in code scenes |
| @mermaid-js/mermaid-cli | 12.2.0 | MIT | `aav diagram` (Mermaid to SVG); its `mermaid` package also lays out flowcharts for `aav diagram --sketch` |
| playwright-core | 1.66.0 | Apache-2.0 | `aav capture` (uses the HyperFrames Chromium; does not download its own browser or ffmpeg) |
| ajv | 8.20.0 | MIT | spec validation |
| ajv-formats | 3.0.1 | MIT | JSON Schema formats |
| esbuild | 0.28.2 | MIT | build of `dist/aav.mjs` (development only) |
| @fontsource/inter | 5.3.2 | OFL-1.1 | Inter font, embedded locally in the video |
| @fontsource/jetbrains-mono | 5.3.1 | OFL-1.1 | JetBrains Mono font, embedded locally in the video |
| roughjs | 4.6.6 | MIT | hand-drawn strokes and fills in `MindMapScene` and `GraphScene` |
| @fontsource/virgil | 5.2.2 | OFL-1.1 | Virgil handwriting font (Copyright (c) 2021 - Present, Ellinor Rapp, with Reserved Font Name Virgil), embedded locally in whiteboard scenes |
| chrome-headless-shell | downloaded by HyperFrames | BSD-3-Clause and others (Chromium) | headless browser for rendering |

## Fonts in the kit

The release zip carries the latin and latin-ext `.woff2` files of the families below, unmodified, in `kit/.aav/fonts/<family>/`, each folder with the family's `LICENSE` file (SIL Open Font License 1.1, with its copyright notice and Reserved Font Names). They come from the Fontsource packages listed. A video embeds only the families its theme uses.

| Package | Version | License | Family |
|---|---|---|---|
| @fontsource/roboto | 6.0.1 | OFL-1.1 | Roboto |
| @fontsource/dm-sans | 6.0.1 | OFL-1.1 | DM Sans |
| @fontsource/ibm-plex-sans | 6.0.1 | OFL-1.1 | IBM Plex Sans |
| @fontsource/source-sans-3 | 6.0.1 | OFL-1.1 | Source Sans 3 |
| @fontsource/lora | 6.0.1 | OFL-1.1 | Lora |
| @fontsource/merriweather | 6.0.1 | OFL-1.1 | Merriweather |
| @fontsource/playfair-display | 6.0.1 | OFL-1.1 | Playfair Display |
| @fontsource/space-grotesk | 6.0.1 | OFL-1.1 | Space Grotesk |
| @fontsource/montserrat | 6.0.1 | OFL-1.1 | Montserrat |
| @fontsource/oswald | 6.0.1 | OFL-1.1 | Oswald |
| @fontsource/ibm-plex-mono | 6.0.1 | OFL-1.1 | IBM Plex Mono |

Indirect dependencies with licenses that need attention, all used unmodified and not redistributed in the release zip:

- `@img/sharp-libvips-*` (LGPL-3.0-or-later), loaded dynamically by sharp.
- `elkjs` (EPL-2.0 OR GPL-3.0-or-later), used by Mermaid.

## Voice (optional, `aav setup --voice`)

`aav setup --voice` creates an isolated Python environment on the user's machine and installs the packages below from PyPI, with versions and hashes pinned in `kit/.aav/voice/requirements.lock.txt`. None of this goes into the release zip.

| Package | Version | License | Use |
|---|---|---|---|
| kokoro-onnx | 0.6.1 | MIT | speech synthesis with the Kokoro model |
| onnxruntime | 1.32.0 | MIT | running the ONNX model |
| numpy | 2.5.5 | BSD-3-Clause | audio and voice vectors |
| phonemizer | 3.6.0 | GPL-3.0 | text to phonemes |
| espeakng-loader | 0.2.4 | MIT (bundles espeak-ng, GPL-3.0) | espeak-ng library used by phonemizer |
| Kokoro-82M v1.0 (hexgrad/Kokoro-82M) | kokoro-onnx release model-files-v1.1, sha256 pinned | Apache-2.0 | model and voices in ONNX, downloaded from github.com/thewh1teagle/kokoro-onnx; fallback: onnx-community/Kokoro-82M-v1.0-ONNX on Hugging Face |
| uv (astral-sh/uv) | 0.14.0, sha256 pinned per platform | MIT OR Apache-2.0 | only when no Python 3.12 or 3.13 is installed and uv is not on PATH: downloaded from github.com/astral-sh/uv into `cache/uv`, where it installs a standalone Python (python-build-standalone, PSF and others) for the voice and document environments |
| Piper voice pt_BR-faber-medium (rhasspy/piper-voices v1.0.0) | archive vits-piper-pt_BR-faber-medium.tar.bz2 from the k2-fsa/sherpa-onnx tts-models release, sha256 pinned | training data CC0 (OHF-Voice/voice-datasets); fine-tuned from the Piper en_US lessac voice, whose data (Blizzard Challenge 2011) is licensed for research only, with no commercial use | optional (`aav setup --voice --piper`): downloaded to the user's cache, never shipped in the aav zip; run by `kit/.aav/voice/piper_tts.py` with onnxruntime and espeak-ng (piper-tts and sherpa-onnx are not installed) |
| misaki (hexgrad/misaki) | main branch, read on 2026-12-17 | Apache-2.0 | not installed: `kit/.aav/voice/kokoro_tts.py` reproduces the two phoneme replacement tables from `misaki/espeak.py` (EspeakG2P and EspeakFallback), so that Kokoro receives phonemes in the same format it was trained on |

phonemizer and espeak-ng are GPL-3.0: aav only calls them as programs the user installed, without copying or distributing their code.

The misaki tables in `kokoro_tts.py` are under the Apache License 2.0 (Copyright hexgrad), with their origin noted in the file itself; license text at https://www.apache.org/licenses/LICENSE-2.0. The full Apache License 2.0 text is also in [LICENSE](LICENSE) at the repository root (anything-as-video itself is licensed under Apache-2.0).

## Transcription (optional, `aav setup --transcribe`)

`aav setup --transcribe` installs, on the user's machine and outside the release zip, the package below from the npm registry (version and hash pinned in `kit/.aav/transcribe/package-lock.json`) and downloads the already converted Whisper model from the sherpa-onnx `asr-models` release on GitHub, with sha256 pinned in `kit/.aav/transcribe/transcribe.lock.json`.

| Package | Version | License | Use |
|---|---|---|---|
| sherpa-onnx-node (and the platform package, such as sherpa-onnx-linux-x64) | 2.0.4 | Apache-2.0 | local transcription, offline |
| onnxruntime (library inside the platform package) | the one bundled with sherpa-onnx 2.0.4 | MIT | running the ONNX model |
| Whisper small (openai/whisper), int8 in ONNX | k2-fsa/sherpa-onnx asr-models release, sha256 pinned | MIT | speech recognition model; `base` as a smaller option |

## Documents and spreadsheets (optional, `aav setup --docs`)

Installed in their own Python virtual environment from `kit/.aav/docs/requirements.lock.txt` (versions and hashes pinned). aav calls them as a program (`kit/.aav/docs/convert.py`) and does not distribute them. Licenses read from each package's metadata on 2026-12-17.

| Package | Version | License | Use |
|---|---|---|---|
| markitdown (microsoft/markitdown) | 0.1.10 | MIT | PDF, Word, PowerPoint and Excel to Markdown |
| pdfminer.six | 20260107 | MIT | PDF text |
| pdfplumber | 0.11.11 | MIT | PDF tables |
| pypdfium2 | 5.15.2 | BSD-3-Clause, Apache-2.0 (bundles PDFium) | PDF rendering used by pdfplumber |
| mammoth | 1.13.1 | BSD-2-Clause | Word to HTML |
| cobble | 0.1.4 | BSD-2-Clause | dependency of mammoth |
| python-pptx | 1.0.2 | MIT | PowerPoint |
| openpyxl | 3.1.5 | MIT | Excel (.xlsx) |
| et-xmlfile | 2.0.0 | MIT | dependency of openpyxl |
| xlsxwriter | 3.3.6 | BSD-2-Clause | dependency of python-pptx |
| pandas | 3.1.2 | BSD-3-Clause | tables from spreadsheets |
| numpy | 2.5.5 | BSD-3-Clause and others (0BSD, MIT, Zlib, CC0-1.0) | dependency of pandas |
| python-dateutil | 4.0.0 | BSD-3-Clause | dependency of pandas |
| tzdata | 2026.6 | Apache-2.0 | dependency of pandas |
| magika | 1.0.3 | Apache-2.0 | file type detection |
| onnxruntime | 1.32.0 | MIT | dependency of magika |
| flatbuffers | 26.12.11 | Apache-2.0 | dependency of onnxruntime |
| protobuf | 7.37.0 | BSD-3-Clause | dependency of onnxruntime |
| packaging | 26.4 | Apache-2.0 or BSD-2-Clause | dependency of onnxruntime |
| beautifulsoup4 | 4.15.0 | MIT | HTML to Markdown |
| soupsieve | 4.1.5 | MIT | dependency of beautifulsoup4 |
| markdownify | 1.2.4 | MIT | HTML to Markdown |
| lxml | 6.2.1 | BSD-3-Clause | XML |
| defusedxml | 0.7.1 | PSF-2.0 | safe XML parsing |
| charset-normalizer | 3.5.3 | MIT | text encoding detection |
| requests | 2.34.2 | Apache-2.0 | dependency of markitdown (aav converts local files only) |
| urllib3 | 2.8.1 | MIT | dependency of requests |
| idna | 3.22 | BSD-3-Clause | dependency of requests |
| certifi | 2026.11.20 | MPL-2.0 | dependency of requests |
| cryptography | 51.0.1 | Apache-2.0 or BSD-3-Clause | dependency of pdfminer.six |
| cffi | 2.1.1 | MIT-0 | dependency of cryptography |
| pycparser | 3.12 | BSD-3-Clause | dependency of cffi |
| pillow | 13.0.0 | MIT-CMU | images in documents |
| click | 8.5.1 | BSD-3-Clause | dependency of magika |
| typing-extensions | 4.16.0 | PSF-2.0 | dependency of several packages |

## Terminal recording (optional, user-installed)

`aav plan --tape` calls the [VHS](https://github.com/charmbracelet/vhs) the user installed themselves (MIT, tested with 2.0.1), which needs [ttyd](https://github.com/tsl0922/ttyd) (MIT) and FFmpeg. aav does not install or distribute them and never runs `vhs publish`.

## Video download by link (optional)

`aav ingest <url> --rights-confirmed` calls the `yt-dlp` the user installed themselves (Unlicense). aav does not install or distribute yt-dlp and only downloads after the user confirms they may use the content.

FFmpeg is not distributed: the user installs it through their system.

We do not use Remotion (its own license) or GSAP (non-OSI license). The video direction ideas and where they came from are in `kit/.aav/direction/sources.md`. Apart from the misaki tables mentioned above, no code from another project was copied in this version.
