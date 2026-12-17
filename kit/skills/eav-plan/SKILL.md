---
name: eav-plan
description: Escreve o roteiro (plan.md) e o video.spec.json de um run do everything-as-video seguindo os guias de direção (formatos, ritmo, transições, efeitos, texto). Use depois do analysis.json e antes do render.
---

# eav-plan: roteiro e spec

## 1. Escolha o formato

Leia `direction/formats.md` e escolha um `meta.recipe` (por exemplo `pr-antes-depois` para PR, `linha-do-tempo` para incidente em log, `mecanismo` para teoria). Escreva o motivo em `meta.recipeReason`. A duração total precisa caber na faixa do formato.

## 2. Roteiro em plan.md

Uma linha por cena: o que a cena responde, o que aparece, qual afirmação de `analysis.json` ela usa. Uma ideia por cena.

## 3. video.spec.json

Schema: `schemas/video.spec.schema.json`. Pontos que mais reprovam:

- **Cenas disponíveis:** `TitleScene`, `BulletScene`, `CodeDiffScene`, `DiagramScene`, `DataFlowScene`, `BeforeAfterScene`, `ResultScene`, `UIDemoScene`, `MediaClipScene`. Veja as props no schema e o exemplo em `examples/specs/valid/tour` do repositório.
- **Telas de um sistema:** `UIDemoScene` mostra print ou gravação vindos do `eav capture` (skill `eav-capture`), com `highlights` (`click` ou `box`) e `zoom` em caixas de pixels da mídia. Tela que não veio de captura só entra com `"simulated": true` (regra `capture-provenance`).
- **Mídia do usuário:** `MediaClipScene` cita um trecho de vídeo, áudio ou imagem que veio do `eav ingest` (skill `eav-ingest-media`), com `mediaStart`/`mediaEnd` em segundos da mídia original. Trecho com som original não tem `narration`: a explicação vem na cena seguinte (regra `clip-audio-narration`).
- **Prova:** toda cena menos `TitleScene` tem `evidenceIds` que existem em `evidence` (copie as afirmações do `analysis.json`).
- **Tempo:** cena entre 2 e 30 s; dura o tempo da fala (cerca de 2,6 palavras por segundo em pt-BR) mais 0,5 s; algo muda na tela a cada 3 a 6 s (itens, passos, nós).
- **Texto:** até 4 itens de apoio com cerca de 7 palavras; título com até 8 palavras; a narração completa vira legenda, então a tela mostra só palavras-chave.
- **Código:** até 15 linhas, só o trecho citado, com `steps` de destaque; o último passo pelo menos 1,5 s antes do fim da cena.
- **Transições:** `cut` (padrão), `fade` só na abertura, no fechamento ou em `chapter: true`, `push-left`/`push-right` com sentido de avanço, `zoom-in` para detalhe.
- **Diagramas:** escreva Mermaid num `.mmd` e gere o SVG com `eav diagram arquivo.mmd --run <run> --id nome`; adicione o asset que o comando imprime.
- **Assets:** caminho relativo ao run, sem URL; `provenance` sempre preenchida; simulação com `"simulated": true`.
- **Idioma:** `meta.language` é `pt-BR` ou `en-US`.
- **Voz:** para vídeo narrado, escolha a voz pelo idioma do vídeo em `.eav/voice/catalog.json` (regras em `.eav/voice/VOZES.md`): pt-BR usa `pm_alex` (padrão) ou `pf_dora` (feminina); en-US usa `af_heart` (padrão) ou `am_michael` (masculina). Nunca uma voz de outro idioma, nem `pm_santa`/`am_santa`. Exemplo: `"voice": {"engine": "kokoro", "voice": "pm_alex"}`. A `narration` de cada cena vira fala e legenda, e a cena cresce se a fala for mais longa. Precisa de `eav setup --voice` uma vez.
- **Pronúncia:** em pt-BR, todo termo em inglês, marca ou sigla da narração precisa soar como um brasileiro fala. O kit já cobre os termos comuns (`.eav/voice/lexicon.json`); para os outros, acrescente em `voice.lexicon` a grafia brasileira com a sílaba forte acentuada (`{"match": "Kubernetes", "say": "cubernétis", "ignoreCase": true}`). O `eav spec validate` lista em `voice-foreign-word` o que ainda falta. A legenda continua com a grafia original.

## 4. Confira antes do render

```
eav spec validate <run>
eav qa <run> --spec-only
```

Corrija todo erro (cada um cita a regra e o guia). Avisos você pode manter quando tiver motivo. Remova `meta.draft` só depois de revisar roteiro e narração.
