---
name: eav-qa
description: Confere um vídeo do everything-as-video antes de entregar (arquivo, quadros, folha de contato, segredos e regras de direção) e decide entre entregar ou corrigir o spec. Use depois de eav render.
---

# eav-qa: conferir antes de entregar

1. Rode `eav qa <run>` (o `eav render` já roda uma vez; repita depois de qualquer ajuste).
2. Abra `qa/contact-sheet.png` e olhe cada quadro: texto cortado, sobreposição, cena vazia, legenda em cima do código.
3. Leia `qa/qa-report.json`:
   - `codec`, `pixel-format`, `dimensions`, `duration`, `decode`: o arquivo está certo.
   - `frames-not-blank`: nenhuma cena saiu vazia.
   - `secrets`: nenhum padrão de token, senha ou chave no spec, na composição, nas legendas ou no log.
   - `direction`: as regras dos guias (cada problema cita regra e guia).
   - `voice-language`: a voz que falou é do idioma do vídeo (catálogo em `.eav/voice/catalog.json`). Se reprovar, troque `voice.voice` por uma voz do idioma de `meta.language` e renderize de novo.
   - `audio`, `audio-level`, `audio-sync`: a narração existe, tem volume e acaba junto com o vídeo.
4. Se algo reprovar, corrija o `video.spec.json` (não a composição gerada) e renderize de novo.
5. Ao entregar, diga: onde está o vídeo, quanto dura, e quais afirmações ele faz com qual prova. Avise se alguma cena é simulação.
