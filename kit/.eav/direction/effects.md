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
| Selo "captura real" | `UIDemoScene` | Automático quando a mídia veio do `eav capture` (`provenance: captured`). |
| Destaque `click` (`highlights[].kind`) | `UIDemoScene` | Moldura, onda no ponto do clique e cursor desenhado indo até ele. Use no clique que a narração cita. |
| Destaque `box` | `UIDemoScene` | Só a moldura, para um campo preenchido ou um resultado na tela. |
| Zoom (`zoom[]`) | `UIDemoScene` | Aproxima numa caixa e volta. Um por vez, para o detalhe pequeno demais em tela cheia (mensagem de erro, valor). |

As caixas dos destaques e do zoom vêm em pixels da mídia capturada; o `eav capture` já devolve as caixas de cada clique em `capture.json`. Digitação de código animada fica para depois.

## Regras medidas

| id | Nível | O que o `eav qa` mede |
|---|---|---|
| `effect-vocabulary` | erro | `reveal` fora de `none`/`lines`, `effect` fora de `none`/`fade`/`zoom-in`, destaque fora de `click`/`box` |
| `step-inside-scene` | erro | passo de destaque com `at` depois do fim da cena ou linha inexistente; destaque ou zoom da `UIDemoScene` fora da cena |
