# Voices per language

The video language (`meta.language`) decides the voice. The list of voices, the default for each language and the reason for each choice are in `catalog.json`; this guide explains the rules and where the numbers came from.

## Rules

1. **The voice belongs to the video language.** en-US uses `af_heart` (default), `am_michael`, `am_fenrir`, `af_bella` or `am_puck`; pt-BR uses `pm_alex` (default) or `pf_dora`, and `piper_faber` (Piper, optional and non-commercial, see the end of this guide). Without `voice.voice`, the render uses the language's default.
2. **A voice from another language is an error.** `aav spec validate` reports `voice-language`, the render stops before generating speech and QA fails (`voice-language`). A pt-BR voice reading English comes out with the wrong accent, and the other way around too.
3. **Character voices (`pm_santa`, `am_santa`) stay out** of explainer videos: they trigger a `voice-avoid` warning.
4. **pt-BR video with an English term:** write the term the way a Brazilian says it. The kit already ships the common tech terms in `lexicon.json` (GitHub, Claude Code, pull request, merge, deploy, feedback, app...). For a new term, add it to the spec (the `say` value is a pt-BR spelling, so it stays in Portuguese):

   ```json
   "voice": { "engine": "kokoro", "voice": "pm_alex", "lexicon": [ { "match": "Kubernetes", "say": "cubernétis", "ignoreCase": true } ] }
   ```

   The caption and the screen keep "Kubernetes"; only the audio changes. Validate warns (`voice-foreign-word`) when the narration has a word that looks English or an acronym with no pronunciation in the lexicon.
5. **How to write the pronunciation in pt-BR:** use Brazilian spelling and put an accent on the stressed syllable (`guít rãb`, `púl ricuésti`, `diplói`). End with `i` when Brazilians say the "i" at the end (`prômpti`, `iscrípti`). A spelled-out acronym becomes the letters written out (`pê érre`, `cê éle i`). To check: `python -I kokoro_tts.py phonemes pt-br "text"` shows the phonemes.
6. **English video** barely needs a lexicon: espeak-ng in English already spells out acronyms like CI, CLI and PR. The en-us lexicon only has what it gets wrong (`aav`, `pt-BR`).
7. **The narration is written in the video language.** The voice reads the text as written, so switching a video from en-US to pt-BR means changing `meta.language`, the voice and the text (narration and on-screen text), and nothing else. Validate warns (`narration-language`) when the narration reads as the other language. `examples/specs/valid/tour` and `examples/specs/valid/tour-pt-br` are the same video in both languages.

## Why the pt-BR voice sounded European Portuguese and mixed with English

Measured on 2026-12-17, with a pt-BR video about going from phone to merge (voice `pf_dora`):

- **Phonemes outside the training format.** Kokoro was trained with misaki phonemes, which merge compound sounds into a single symbol (`dʒ` becomes `ʤ`, `tʃ` becomes `ʧ`, `aʊ` becomes `W`). kokoro-onnx on its own sends espeak-ng phonemes without that replacement: "Claude Code" reached the model as `klˈaʊdʒy kˈɔdʒy` instead of `klˈWʤy kˈɔʤy`. Precisely the "dji" and "tchi" sounds, which set Brazilian Portuguese apart from European Portuguese, arrived in a format the model had barely seen. `kokoro_tts.py` now redoes the misaki replacement (`g2p: misaki` in the catalog).
- **English terms read with Portuguese rules.** Without a lexicon, "feedback" becomes `fˌeedbˈak` and "workflow" becomes `woɾəkflˈow`. The pt-br lexicon covers common terms and the spec can add the video's own.
- **Limit of Kokoro's pt voices.** The three pt voices come out almost identical to the Spanish ones (`pf_dora` and `ef_dora` are 96% similar in the voice vector; `pm_alex` and `em_alex`, 97%). Timbre and rhythm come from there, and no phoneme tweak changes that.

### Numbers

Each sentence was generated on its own and run through Whisper small (sherpa-onnx, offline): Whisper gives the probability of the audio being in each language and transcribes it. The probability of "English" on Portuguese audio measures how foreign the voice sounds; Whisper does not tell a Brazilian accent from a European one.

| Configuration (17 sentences in pt-BR) | English probability, mean | pt probability, worst sentence | Transcription error |
|---|---|---|---|
| pf_dora, as it was (kokoro-onnx phonemes) | 3.3% | 85% | 11.8% |
| pf_dora, misaki phonemes | 2.8% | 91% | 13.7% |
| pm_alex, as it was | 2.1% | 92% | 12.3% |
| pm_alex, misaki phonemes + new lexicon | 2.4% | 87% | 11.8% |
| af_heart (en-US voice) reading Portuguese | 11.7% | 88% | n/a |
| Piper `pt-br-edresson-low` (comparison only) | 0.4% | 94% | high (low-quality voice) |

| Configuration (8 sentences in English) | English probability, mean | Transcription error |
|---|---|---|
| af_heart | 99.9% | 1.7% |
| am_michael | 99.9% | 0% |
| am_fenrir | 99.9% | 0% |
| af_bella | 99.5% | 0.8% |
| am_puck | 99.9% | 0.8% |

The pt transcription error counts lexicon words as errors (Whisper writes "ép" where the caption says "app"), so it is useful for comparing rows, not as an absolute score. The differences between the Kokoro pt rows are small; the phoneme replacement follows the model's training and is worth keeping, but whether it sounds Brazilian is for the ear to decide.

## piper_faber: Piper voice for pt-BR (optional, non-commercial)

Piper is a local, offline engine whose pt-BR voices were trained on recordings of Brazilians. In the 2026-12-17 measurement the only Piper pt-BR voice then reachable (`pt-br-edresson-low`, 16 kHz) already sounded much more native than Kokoro: 0.4% English probability, against 2.4%. `piper_faber` (`pt_BR-faber-medium`, 22 kHz, male) is the medium-quality Piper voice for pt-BR.

**Install:** `aav setup --voice --piper` (about 70 MB). The voice comes as one archive from the `tts-models` release of k2-fsa/sherpa-onnx on GitHub, which repackages the official Piper voices; the archive, the model, its config and its model card are all checked against the sha256 in `voice.lock.json`. It runs through `piper_tts.py` on the packages the Kokoro voice already installs (onnxruntime, numpy, phonemizer, espeak-ng): neither `piper-tts` (GPL-3.0) nor `sherpa-onnx` is installed.

**Use:** `"voice": {"engine": "piper", "voice": "piper_faber"}` in a pt-BR spec. The lexicon, the caption styles and the word timings work as with Kokoro: Piper does not report timings, but its graph computes how many audio frames each phoneme lasts, and `piper_tts.py` reads that tensor (the model file on disk is not changed).

**License: not for commercial videos.** The model card says the training data is CC0, but the voice was fine-tuned from Piper's en_US `lessac` voice, whose data (Blizzard Challenge 2011, Lessac Technologies) is licensed for research only and excludes commercial use, voice synthesis products included. The Piper maintainer leaves the judgment to the user (rhasspy/piper discussion 271). So `catalog.json` marks it `commercialUse: false`, validate warns `voice-license`, and `pm_alex` stays the pt-BR default. The other good Piper pt-BR voices have the same limit: `cadu` and `jeff` are also fine-tuned from lessac, and `dii` and `miro` are CC BY-NC-SA 4.0.

**Check (2026-12-21):** the same pt-BR sentence, with the kit lexicon, transcribed by Whisper small. Kokoro `pm_alex`: "o Cloud Code abre um pool ricoeste no GitHub. O say roda os testes ... o merg só sai". `piper_faber`: "o Cloud could abre um pulo request no GitHub, o CI roda os testes ... o Merge só sai". Whisper does not measure accent; the samples are for the ear to decide.
