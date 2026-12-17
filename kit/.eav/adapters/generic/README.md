# Adaptador: generic

`eav plan <arquivo|pasta|URL|"texto">... [--draft]`

- Arquivo: copiado para `inputs/` (texto com segredo mascarado).
- Pasta: copiada sem `.git`, `node_modules` e pastas de build, até 20 MB no total.
- URL: só registrada em `materials.json`; o agente abre com Playwright na sessão de planejamento e salva capturas em `assets/`.
- Texto solto: vira `inputs/<n>-pedido-*.txt`.
- Com `--draft`, escreve um spec rascunho com abertura, pontos tirados do texto e fechamento, para o agente reescrever.
