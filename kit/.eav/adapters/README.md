# Adaptadores

Adaptador é um atalho para um tipo de entrada. O caminho genérico sempre funciona: `eav plan` aceita qualquer arquivo, pasta, URL ou texto e o agente faz a análise.

| Adaptador | Comando | O que coleta |
|---|---|---|
| `generic` | `eav plan <coisas>...` | copia os materiais para `inputs/`, mascara segredo em texto, registra URLs para o agente abrir |
| `pr` | `eav plan --pr base..head --repo <pasta>` | commits, arquivos e diff do intervalo, com segredo mascarado, e afirmações iniciais por bloco alterado |

Novos adaptadores (log, reel, planilha, issue) entram como pasta aqui, com um `README.md` dizendo o que coletam e como viram `materials.json` e `analysis.json`.
