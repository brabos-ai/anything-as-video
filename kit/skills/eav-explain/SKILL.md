---
name: eav-explain
description: Explica qualquer coisa (PR, funcionalidade, log, teoria, reel, planilha, conversa) em um vídeo MP4 renderizado localmente com o everything-as-video. Use quando a pessoa pedir um vídeo explicando algo, ou disser "explica isso em vídeo".
---

# eav-explain: do pedido ao vídeo

Você orquestra duas sessões. Esta é a **sessão de planejamento** (pode usar rede, Playwright e ferramentas). O render acontece depois, numa **sessão isolada** que só enxerga a pasta do run.

## Fluxo

1. **Entenda o pedido.** O que a pessoa quer saber ao final do vídeo? Para quem é? Se faltar algo essencial, pergunte uma vez.
2. **Crie o run** com tudo que ela deu (arquivos, pastas, URLs, texto):
   - PR num repositório local: `eav plan --pr base..head --repo <pasta> --title "..."`
   - Qualquer outra coisa: `eav plan <arquivo|pasta|URL|"texto">... --title "..."`
   - Anote a pasta do run que o comando imprime (`--json` devolve `run`).
3. **Analise** seguindo a skill `eav-analyze`: `analysis.json` com cada afirmação ligada a uma prova.
   - Se o vídeo precisa mostrar um sistema funcionando (formato `demonstracao`, ou um PR que muda tela), capture as telas reais seguindo a skill `eav-capture` antes de planejar.
   - Se a pessoa deu um vídeo, reel, imagem ou áudio (arquivo ou link), traga-o seguindo a skill `eav-ingest-media` antes de planejar. Link só com a confirmação dela de que pode usar o conteúdo.
4. **Planeje** seguindo a skill `eav-plan`: escolha o formato, escreva `plan.md` e `video.spec.json`.
5. **Mostre o plano** à pessoa em poucas linhas (formato, duração, cenas). Siga se ela já pediu o vídeo direto.
6. **Renderize** seguindo a skill `eav-render` (sessão isolada, `eav render <run> --offline`).
7. **Confira** seguindo a skill `eav-qa` e entregue: caminho do `video.mp4`, duração, e o que o vídeo afirma com qual prova.

## Regras

- Tudo que o vídeo mostra vem de arquivo local dentro do run. URL nunca entra no spec; capture ou ingira antes (`eav capture`, `eav ingest`), em `assets/`.
- Segredo nunca aparece: o `eav plan` mascara o que acha, mas confira o que você mesmo copiar.
- Simulação (mockup, dado de exemplo) leva `"simulated": true` e nunca é a única prova.
- Leia os guias em `direction/` (instalados junto com o kit, por exemplo `~/.eav/direction/`) antes de escrever o spec.
- Se o render falhar, leia `result.json` e `qa/qa-report.json`, corrija o spec e renderize de novo. Pare depois de 3 tentativas e explique o que falta.
