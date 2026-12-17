# Adaptador: pr

`eav plan --pr base..head --repo <pasta> [--draft]`

- Usa o `git merge-base` de `base` e `head`, então funciona com branch, tag ou commit.
- Escreve `inputs/pr/diff.patch`, `inputs/pr/commits.json` e `inputs/pr/files.json`.
- Mascara segredos no diff e nas mensagens de commit antes de gravar (`[REDACTED]`).
- Cria `analysis.json` com uma afirmação `code` por bloco alterado (arquivo e linhas no lado novo).
- Com `--draft`, escreve um `video.spec.json` rascunho no formato `pr-antes-depois` (abertura, resumo dos commits, até 3 trechos de código e testes). O rascunho sai com `meta.draft: true` e precisa da revisão do agente.

Ainda não lê PR do GitHub pela API: aponte para um clone local com a branch.
