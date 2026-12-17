# Avisos de terceiros

O everything-as-video usa os pacotes abaixo, com versões fixadas no `package-lock.json` e em `kit/.eav/engine/package-lock.json`. O zip do release leva só o código do eav e o kit; as dependências de render são baixadas pelo `eav setup` direto do registro do npm.

| Pacote | Versão | Licença | Uso |
|---|---|---|---|
| hyperframes | 0.10.46 | Apache-2.0 | composição HTML e render do MP4 |
| shiki | 4.6.1 | MIT | realce de sintaxe nas cenas de código |
| @mermaid-js/mermaid-cli | 12.2.0 | MIT | `eav diagram` (Mermaid para SVG) |
| playwright-core | 1.66.0 | Apache-2.0 | `eav capture` (usa o Chromium do HyperFrames; não baixa navegador nem ffmpeg próprios) |
| ajv | 8.20.0 | MIT | validação do spec |
| ajv-formats | 3.0.1 | MIT | formatos do JSON Schema |
| esbuild | 0.28.2 | MIT | build do `dist/eav.mjs` (só desenvolvimento) |
| @fontsource/inter | 5.3.2 | OFL-1.1 | fonte Inter, embutida localmente no vídeo |
| @fontsource/jetbrains-mono | 5.3.1 | OFL-1.1 | fonte JetBrains Mono, embutida localmente no vídeo |
| chrome-headless-shell | baixado pelo HyperFrames | BSD-3-Clause e outras (Chromium) | navegador headless do render |

Dependências indiretas com licenças que pedem atenção, todas usadas sem modificação e sem redistribuição no zip do release:

- `@img/sharp-libvips-*` (LGPL-3.0-or-later), carregada dinamicamente pelo sharp.
- `elkjs` (EPL-2.0 OR GPL-3.0-or-later), usada pelo Mermaid.

## Voz (opcional, `eav setup --voice`)

O `eav setup --voice` cria um ambiente Python isolado na máquina do usuário e instala os pacotes abaixo do PyPI, com versões e hashes fixados em `kit/.eav/voice/requirements.lock.txt`. Nada disso vai no zip do release.

| Pacote | Versão | Licença | Uso |
|---|---|---|---|
| kokoro-onnx | 0.6.1 | MIT | síntese de voz com o modelo Kokoro |
| onnxruntime | 1.32.0 | MIT | execução do modelo ONNX |
| numpy | 2.5.5 | BSD-3-Clause | áudio e vetores de voz |
| phonemizer | 3.6.0 | GPL-3.0 | texto para fonemas |
| espeakng-loader | 0.2.4 | MIT (traz o espeak-ng, GPL-3.0) | biblioteca do espeak-ng usada pelo phonemizer |
| Kokoro-82M v1.0 (hexgrad/Kokoro-82M) | release model-files-v1.1 do kokoro-onnx, sha256 fixado | Apache-2.0 | modelo e vozes em ONNX, baixados de github.com/thewh1teagle/kokoro-onnx; alternativa: onnx-community/Kokoro-82M-v1.0-ONNX no Hugging Face |

| misaki (hexgrad/misaki) | branch main, lida em 2026-12-17 | Apache-2.0 | não é instalado: `kit/.eav/voice/kokoro_tts.py` reproduz as duas tabelas de troca de fonemas de `misaki/espeak.py` (EspeakG2P e EspeakFallback), para entregar ao Kokoro os fonemas no mesmo formato do treino |

O phonemizer e o espeak-ng são GPL-3.0: o eav só os chama como programas instalados pelo próprio usuário, sem copiar nem distribuir código deles.

As tabelas do misaki em `kokoro_tts.py` estão sob a Apache License 2.0 (Copyright hexgrad), com a origem anotada no próprio arquivo; texto da licença em https://www.apache.org/licenses/LICENSE-2.0.

## Transcrição (opcional, `eav setup --transcribe`)

O `eav setup --transcribe` instala, na máquina do usuário e fora do zip do release, o pacote abaixo do registro do npm (versão e hash fixados em `kit/.eav/transcribe/package-lock.json`) e baixa o modelo Whisper já convertido do release `asr-models` do sherpa-onnx no GitHub, com sha256 fixado em `kit/.eav/transcribe/transcribe.lock.json`.

| Pacote | Versão | Licença | Uso |
|---|---|---|---|
| sherpa-onnx-node (e o pacote da plataforma, como sherpa-onnx-linux-x64) | 2.0.4 | Apache-2.0 | transcrição local, sem rede |
| onnxruntime (biblioteca dentro do pacote da plataforma) | a que vem com o sherpa-onnx 2.0.4 | MIT | execução do modelo ONNX |
| Whisper small (openai/whisper), int8 em ONNX | release asr-models do k2-fsa/sherpa-onnx, sha256 fixado | MIT | modelo de reconhecimento de fala; `base` como opção menor |

## Download de vídeo por link (opcional)

`eav ingest <url> --rights-confirmed` chama o `yt-dlp` que o próprio usuário instalou (licença Unlicense). O eav não instala nem distribui o yt-dlp e só baixa depois de o usuário confirmar que pode usar o conteúdo.

FFmpeg não é distribuído: o usuário instala pelo sistema.

Não usamos Remotion (licença própria) nem GSAP (licença não OSI). As ideias de direção de vídeo e de onde vieram estão em `kit/.eav/direction/sources.md`. Fora as tabelas do misaki citadas acima, nenhum trecho de outro projeto foi copiado nesta versão.
