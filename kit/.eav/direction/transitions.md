# Transições

Vocabulário fechado. `transitionIn` de cada cena só aceita estes valores; o validador recusa qualquer outro.

| Valor | Quando usar |
|---|---|
| `cut` | Padrão. Entre cenas do mesmo assunto, corte seco. |
| `fade` | Só na abertura, no fechamento e na troca de capítulo (`"chapter": true`). |
| `push-left` / `push-right` | Só quando a direção significa algo, como antes à esquerda e depois à direita. |
| `zoom-in` | Só para entrar num detalhe da cena anterior. |

## Regras

- **Nada de transição no meio de código.** Uma cena de diff ou walkthrough não termina enquanto uma linha destacada ainda está sendo explicada: o último passo de destaque começa pelo menos 1,5 s antes do fim da cena.
- Sem transição "decorativa": se ninguém notaria a falta dela, é `cut`.

## Regras medidas

| id | Nível | O que o `eav qa` mede |
|---|---|---|
| `transition-vocabulary` | erro | valor fora da tabela acima |
| `fade-placement` | aviso | `fade` fora da primeira cena, da última ou de cena com `chapter: true` |
| `no-cut-mid-code` | erro | último passo de uma `CodeDiffScene` começa a menos de 1,5 s do fim |
