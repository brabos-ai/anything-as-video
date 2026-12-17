---
name: eav-ingest-media
description: Traz vídeos, reels, imagens e áudios do usuário para um run do everything-as-video com o eav ingest (origem registrada, transcrição local, cortes, quadros-chave e trechos citáveis), para o vídeo citar e explicar essa mídia. Use na sessão de planejamento quando a pessoa der um arquivo de mídia ou um link de vídeo como insumo.
---

# eav-ingest-media: a mídia do usuário como insumo

Roda só na **sessão de planejamento**. O render continua offline: ele usa os arquivos que a ingestão deixou em `assets/ingest/`.

## Antes de ingerir

- **Arquivo local primeiro.** Peça o arquivo quando der. Imagem (`.png`, `.jpg`, `.webp`), vídeo (`.mp4`, `.mov`, `.webm`, `.mkv`) e áudio (`.mp3`, `.m4a`, `.wav`, `.ogg`, `.flac`) servem.
- **Link só com confirmação.** Para baixar de um link, pergunte se a pessoa pode usar aquele conteúdo (é dela, tem licença ou autorização) e só então rode com `--rights-confirmed`. O download usa o `yt-dlp` que ela mesma instalou; o eav não instala nem procura outro jeito de baixar.
- **Transcrição local.** `eav setup --transcribe` instala uma vez o sherpa-onnx e o modelo Whisper small (baixado do GitHub, sha256 fixado). Sem isso, passe a legenda que a pessoa já tem com `--transcript arquivo.srt` (ou `.vtt`, `.json`, `.txt`), ou ingira sem fala com `--no-transcribe`.

## 1. Ingira

```
eav ingest <arquivo|url> --run <run> [--name nome] [--transcript legenda.srt] [--rights-confirmed] [--add-to-spec]
```

Saída, por nome:

- `assets/ingest/<nome>.mp4` (vídeo normalizado: H.264, 30 fps, som AAC), `.m4a` (áudio) ou a imagem copiada.
- `ingest/<nome>/media.json`: origem (`source`: arquivo ou URL sem rastreio, sha256 do original, direitos, data, ferramenta), transcrição, planos (cortes detectados), quadros-chave, folha de contato, trechos citáveis (`passages`) e avisos.
- `ingest/<nome>/transcript.srt` e `transcript.json`, `ingest/<nome>/folha-de-contato.jpg` e `quadros/`.
- Para áudio, uma forma de onda em `assets/ingest/<nome>-onda.png`, usada como imagem da cena.
- `--add-to-spec` junta asset e evidências no `video.spec.json`; as cenas sugeridas ficam em `media.json` (`suggested.scenes`) para você escolher.

## 2. Assista antes de escrever

- Olhe a folha de contato e leia a transcrição inteira. A transcrição automática erra nome próprio e termo técnico: confira o trecho que vai citar e corrija o texto na `transcript` da cena.
- Escreva as afirmações sobre a mídia como `observed`, com `ref.material` = `ingest-<nome>` e `ref.time` = `"início-fim"` em segundos da mídia original. O `eav ingest` já sugere uma por trecho.
- Aviso de segredo na transcrição: não cite aquele trecho.

## 3. Monte a decupagem

Formato `decupagem` (`direction/formats.md`): trecho citado, pausa, explicação, próximo trecho.

- `MediaClipScene` com `media` = id do asset, `mediaStart`/`mediaEnd` em segundos da mídia, `audio: "original"`, sem `narration`. Corte no fim de uma frase; de 4 a 15 s (aviso acima de 20).
- `notes` (até 4, com `at` relativo à cena) para apontar o que observar; `quote` para destacar uma frase; `transcript` (tempos relativos à cena) vira a legenda do trecho.
- Depois de cada trecho, uma cena narrada que explica a mecânica, com a mesma evidência.
- `frame: "auto"` põe vídeo em pé numa moldura de celular. O selo "trecho original" e a marca de tempo aparecem sozinhos.
- Confira com `eav spec validate <run>` e `eav qa <run> --spec-only`. Erros comuns: `media-provenance` (mídia sem origem), `clip-audio-narration` (narração por cima do som original; use `audio: "muted"` se precisar falar sobre a imagem).
