---
name: eav-render
description: Renderiza o MP4 de um run do everything-as-video numa sessão isolada, sem rede, a partir do video.spec.json. Use quando o spec já passou em eav spec validate.
---

# eav-render: render isolado

Esta sessão só precisa da pasta do run. Não abra rede, não baixe nada e não leia arquivos fora do run.

1. Confira o ambiente uma vez por máquina: `eav doctor` (se faltar algo, `eav setup` roda antes, com rede, fora desta sessão).
2. Renderize: `eav render <run> --offline`
   - Com `voice` no spec, o render gera a narração antes (sem rede) e mistura o áudio. A voz precisa ser do idioma do vídeo (`.eav/voice/catalog.json`); sem `voice.voice`, usa a padrão do idioma. Se falhar na etapa `voice`, rode `eav setup --voice` (de novo, se a voz pedida não foi baixada) ou renderize com `--no-voice`.
   - `--offline` bloqueia a rede de verdade no Linux. Onde não dá, o render roda sem acessar a rede de qualquer forma; o `result.json` diz `networkIsolated`.
   - `--quality draft` para rascunho rápido, `delivery` para a versão final.
3. Leia `result.json`:
   - `done`: vídeo em `video.mp4`, legendas em `captions.srt`, folha de contato em `qa/contact-sheet.png`.
   - `failed` na etapa `plan`: o spec quebra uma regra; corrija na sessão de planejamento (skill `eav-plan`).
   - `failed` na etapa `render`: veja `logs/render.log`.
   - `failed` na etapa `qa`: veja `qa/qa-report.json` (skill `eav-qa`).
