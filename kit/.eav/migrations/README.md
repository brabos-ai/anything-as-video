# Migrações

Mudanças de formato entre versões viram arquivos numerados `NNNN-descricao.mjs` que exportam `export async function up(ctx)`. O `eav install`/`eav update` roda cada migração uma vez e registra o id em `manifest.json` (`migrations`). Ainda não há migrações.
