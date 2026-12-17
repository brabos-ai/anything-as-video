# Efeitos

Efeito tem função: mostrar onde olhar. Movimento decorativo contínuo em código ou diagrama não entra.

| Efeito | Onde | Quando |
|---|---|---|
| Destaque de linha (`steps` da `CodeDiffScene`) | Código | Para apontar as linhas que a narração está citando. Uma janela por passo; as outras linhas ficam esmaecidas. |
| Nota do passo (`steps[].note`) | Código | Uma frase curta que diz o que a linha faz. |
| Revelar diff linha a linha (`reveal: "lines"`) | Código | Só quando a ordem das linhas importa. Padrão: `none` (o bloco entra inteiro). |
| Revelação escalonada | Listas, fluxo, antes e depois | Um item, nó ou lado por vez, no ritmo da fala. |
| `fade` e `zoom-in` em diagrama (`effect`) | `DiagramScene` | `zoom-in` só quando há um trecho do diagrama que importa mais. |
| Selo "simulação" | Qualquer cena | Automático quando a cena ou um asset usado é `simulated`. |

Digitação de código, cursor e zoom em clique entram com as cenas de captura (fase 3).

## Regras medidas

| id | Nível | O que o `eav qa` mede |
|---|---|---|
| `effect-vocabulary` | erro | `reveal` fora de `none`/`lines`, `effect` fora de `none`/`fade`/`zoom-in` |
| `step-inside-scene` | erro | passo de destaque com `at` depois do fim da cena ou linha inexistente |
