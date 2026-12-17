---
name: eav-analyze
description: Analisa os materiais de um run do everything-as-video e escreve analysis.json com cada afirmação ligada a uma evidência (code, observed, inference ou web). Use depois de eav plan e antes de escrever o roteiro.
---

# eav-analyze: afirmações com prova

Entrada: a pasta do run criada por `eav plan` (`materials.json`, `inputs/`, e `analysis.json` inicial quando houve adaptador).

## Passos

1. Leia `materials.json` e abra cada material. Para PR, comece por `inputs/pr/commits.json`, `inputs/pr/files.json` e `inputs/pr/diff.patch`.
2. Para URL ou app web, use Playwright **nesta sessão**: abra, tire screenshots e salve em `assets/` (registre a origem). O render não acessa rede.
3. Para mídia do usuário (vídeo, reel, áudio, imagem), use `eav ingest` (skill `eav-ingest-media`) e leia `ingest/<nome>/media.json`: transcrição, planos e trechos. A afirmação sobre a mídia é `observed`, com `ref.material` e `ref.time` (`"início-fim"` em segundos).
4. Escreva as afirmações em `analysis.json` (schema `schemas/analysis.schema.json`):
   - `type`: `code` (está no código, com `path` e `lines`), `observed` (você viu rodando, num log ou num print), `inference` (conclusão sua a partir de provas citadas) ou `web` (fonte externa com `url`).
   - `refs`: aponte o arquivo e as linhas exatas. Prefira a revisão (`revision`) quando houver.
   - `confidence`: `high` só quando a prova mostra a afirmação sem interpretação.
5. Liste em `openQuestions` o que não deu para provar. Não invente para fechar a história.
6. Remova `"draft": true` quando terminar.

## Cuidados

- Uma afirmação por item. "Valida e normaliza" são duas.
- Nada de segredo: se um material tiver token, senha ou chave, cite o arquivo e diga que há um segredo, sem copiar o valor.
- `inference` precisa citar as provas em que se apoia.
