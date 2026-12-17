# everything-as-video

Uma base de skills e ferramentas para que uma LLM consiga explicar qualquer coisa e, no final, entregar um vídeo.

A entrada pode ser praticamente qualquer conteúdo: um Pull Request, uma funcionalidade, uma análise de logs, uma teoria, um reel do Instagram ou o que mais o usuário quiser entender.

## Como funciona

1. **Pedido:** o usuário pede um vídeo explicando um determinado conteúdo.
2. **Análise com evidências:** a LLM analisa o material fornecido em detalhe, reunindo evidências para tudo o que será dito.
3. **Plano de vídeo:** a partir da análise, a LLM monta um plano pensado para ser simples de entender por quem vai assistir.
4. **Coleta de assets:** ainda no planejamento, o agente pode abrir o Playwright, tirar screenshots, buscar imagens e reunir os assets necessários.
5. **Spec do vídeo:** o plano vira uma especificação estruturada (por exemplo, em JSON), que descreve cenas, textos, assets, efeitos e tempos. É, na prática, o vídeo descrito em JSON.
6. **Renderização isolada:** uma sessão separada lê essa spec e gera o vídeo usando as skills e ferramentas deste repositório.

## Documento de referência

A especificação técnica do agente está em [docs/especificacao-agente-code-to-video.md](docs/especificacao-agente-code-to-video.md). Ela descreve restrições, arquitetura, pipeline, contratos de arquivos e critérios de aceite, com foco inicial em transformar código e PRs em vídeo.

## Status

Repositório em fase inicial. Ainda não há código implementado.
