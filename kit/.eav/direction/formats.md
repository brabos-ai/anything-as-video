# Formatos

O conteúdo decide o formato, não o tipo de entrada. O `eav-plan` começa por aqui, escolhe um formato, grava o id em `meta.recipe` e o motivo em `meta.recipeReason`. Quando nenhum formato serve, use `explainer` e diga isso no motivo.

| id (`meta.recipe`) | Conteúdo | Estrutura das cenas | Duração |
|---|---|---|---|
| `pr-antes-depois` | Mudança de código (PR, commit) | Problema, diff focado em poucas linhas, efeito no comportamento, resultado | 60 a 120 s |
| `walkthrough` | Código existente | Mapa do arquivo, caminho de uma chamada, linhas destacadas uma a uma | 60 a 180 s |
| `diagrama-que-se-monta` | Arquitetura ou fluxo | Um bloco por vez, setas na ordem do fluxo, zoom no trecho que importa | 45 a 120 s |
| `linha-do-tempo` | Erro, logs, incidente | O que se esperava, o que aconteceu em ordem, a causa, a correção | 45 a 90 s |
| `explainer` | Teoria, conceito, tema | Pergunta, intuição com analogia, mecanismo passo a passo, exemplo, resumo | 60 a 180 s |
| `demonstracao` | Produto ou sistema rodando | Tela real capturada, cursor, zoom no clique, chamada do resultado | 30 a 90 s |
| `infografico` | Dados ou números | Uma ideia principal, 3 a 5 números de apoio, revelação escalonada | 30 a 60 s |
| `decupagem` | Vídeo ou reel recebido | Trecho citado, pausa, explicação da mecânica, próximo trecho | 60 a 120 s |
| `mecanismo` | Algoritmo ou matemática | Estado inicial, um passo por vez, invariante destacada | 60 a 180 s |

## Cenas sugeridas por formato

- `pr-antes-depois`: `TitleScene`, `BeforeAfterScene`, `CodeDiffScene` (uma por trecho que importa), `DataFlowScene` quando o fluxo mudou, `ResultScene`.
- `walkthrough`: `TitleScene`, `DiagramScene` ou `DataFlowScene` com o mapa, `CodeDiffScene` só com linhas `ctx` e passos de destaque, `ResultScene`.
- `diagrama-que-se-monta`: `TitleScene`, `DataFlowScene` (até 6 blocos) ou `DiagramScene` com SVG do Mermaid, `ResultScene`.
- `linha-do-tempo`: `TitleScene`, `BulletScene` com os eventos em ordem (um por item), `CodeDiffScene` com a correção, `ResultScene`.
- `explainer`: `TitleScene`, `BulletScene` com a intuição, `DataFlowScene` com o mecanismo, `ResultScene` com o resumo.
- `demonstracao`: `TitleScene`, `UIDemoScene` com o print da tela inicial, `UIDemoScene` com a gravação do fluxo (destaque em cada clique citado, zoom no resultado pequeno), `ResultScene`. As telas vêm do `eav capture` (skill `eav-capture`). Sem frontend ou sem ambiente para rodar, use `explainer` com cenas marcadas `simulated` e diga isso em `meta.recipeReason`.
- `decupagem`: `TitleScene`, depois pares de `MediaClipScene` (o trecho citado, com o som original e sem narração) e uma cena de explicação narrada (`BulletScene`, `DataFlowScene` ou `BeforeAfterScene`) que diz a mecânica daquele trecho, `ResultScene` com o resumo. Cite de 2 a 4 trechos de 4 a 15 s. A mídia vem do `eav ingest` (skill `eav-ingest-media`).
- O formato `mecanismo` depende da animação de mecanismo das próximas fases. Até lá, use o formato mais próximo e registre isso em `meta.recipeReason`.

## Regras medidas

- `recipe-known` (aviso): `meta.recipe` precisa ser um dos ids acima.
- `total-duration` (aviso): a soma das cenas fica dentro da faixa do formato.
