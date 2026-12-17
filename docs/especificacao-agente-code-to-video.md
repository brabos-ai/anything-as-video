# Especificação técnica — Agente autônomo Code-to-Video

**Objetivo:** implementar um recurso que converta Pull Requests, alterações de código, módulos e funcionalidades em vídeos explicativos profissionais, gerados por código e renderizados localmente.

## 1. Missão do agente implementador

Analise o repositório existente, suas convenções, arquitetura, ferramentas e ambiente de execução. Projete e implemente uma solução funcional de geração de vídeos técnicos. Não se limite a elaborar um plano ou produzir um roteiro: implemente o pipeline, execute os testes e entregue pelo menos um MP4 de demonstração produzido localmente.

O agente deverá ser capaz de conduzir o processo completo: interpretar o código, identificar o comportamento real, definir a narrativa, criar cenas animadas, renderizar e revisar o resultado. Não exigir que o usuário escreva manualmente o roteiro, desenhe cenas ou edite o vídeo.

## 2. Restrições obrigatórias

- Nenhuma dependência operacional de serviços externos de geração de vídeo, incluindo HeyGen SaaS, ferramentas de avatar, Runway ou similares.
- Nenhum envio de código, diffs, screenshots, áudio ou dados do projeto a serviços de produção de mídia externos.
- Renderização local, preferencialmente em CPU, com GPU local opcional caso disponível. Não provisionar infraestrutura paga.
- A solução deve funcionar com o código disponível no workspace e utilizar ferramentas locais. Uma URL de PR pode ser resolvida via Git/`gh` somente com acesso autorizado; a geração do vídeo não depende do GitHub quando o diff e o contexto já estão disponíveis localmente.
- Não exigir APIs de TTS, imagens, música ou geração de vídeo. Narração é opcional: usar voz local se um mecanismo adequado estiver disponível e aprovado; caso contrário, produzir vídeo autossuficiente com textos e legendas.
- O agente de desenvolvimento existente pode realizar a análise semântica e escrever as cenas. Não confundir renderização local com garantia de inferência local do próprio agente; não adicionar chamadas remotas de modelos ao pipeline.
- Dependências podem ser obtidas na fase de setup autorizada. Após isso, o pipeline de mídia deve funcionar sem rede, com fontes, scripts e assets locais. Fixar versões e revisar licenças e scripts antes de instalar.
- Não publicar vídeos, comentar PRs remotamente, alterar permissões nem executar ações destrutivas por padrão.

## 3. Recursos existentes na Skills & Tools Library

Todos os recursos abaixo estavam com status **Proposed** na consulta ao Notion de 17/12/2026. São candidatos a avaliação, não certificações de segurança, instalação ou interoperabilidade. Os links apontam para os registros da biblioteca e suas fontes upstream quando conhecidas; conferir a versão real dos arquivos SKILL.md e documentação antes de implementar.

| Recurso | Papel | Fonte |
|---|---|---|
| pr-to-video — HeyGen | Adaptar análise de PR e narrativa de alteração de código para renderização local | [Notion](https://app.notion.com/p/433e0000aeae815c855fd94afd13deef) · [Skill](https://www.skills.sh/heygen-com/hyperframes/pr-to-video) |
| HyperFrames — HeyGen | Motor principal candidato: composição HTML/CSS/JS, preview, lint e renderização | [Notion](https://app.notion.com/p/433e0000aeae81488491f4c5d51239c8) · [GitHub](https://github.com/heygen-com/hyperframes) |
| hyperframes-creative | Direção artística, hierarquia, ritmo e identidade visual | [Notion](https://app.notion.com/p/433e0000aeae819081affc9edf0ec48e) · [Skill](https://www.skills.sh/heygen-com/hyperframes/hyperframes-creative) |
| faceless-explainer | Estrutura de vídeo didático sem apresentador | [Notion](https://app.notion.com/p/433e0000aeae81a9bf0ad31f891bf8e5) · [Skill](https://www.skills.sh/heygen-com/hyperframes/faceless-explainer) |
| Design to Motion | Animação de telas e mockups; avaliar exportação local | [Notion](https://app.notion.com/p/433e0000aeae81859811ff73de9db47c) |
| Remotion | Motor alternativo React/TypeScript, não obrigatório junto com HyperFrames | [Notion](https://app.notion.com/p/430e0000aeae81e58ff2f00e477002cd) |
| manim-composer / manimce-best-practices | Planejamento e animação didática de algoritmos e diagramas com Manim | [Composer](https://app.notion.com/p/433e0000aeae81508a01f8aec72f2418) · [Manim CE](https://app.notion.com/p/433e0000aeae813a9a71f6e5892353cb) |
| animated-infographic | Referência para fluxogramas e infográficos animados | [Notion](https://app.notion.com/p/433e0000aeae816cb6fbc07dace49b29) |
| video-shotcraft | Referência para cenas de demonstração de produto | [Notion](https://app.notion.com/p/433e0000aeae818cbef0cc99cd86f4cc) |
| explainer-video | Candidato de animação programática com Three.js e Canvas | [Notion](https://app.notion.com/p/437e0000aeae811eb426f1e2d0b2ca6a) |
| Anything2Explainer | Referência conceitual de roteiro e QA; não incorporar código em uso comercial sem autorização, devido à licença não comercial registrada | [Notion](https://app.notion.com/p/433e0000aeae81a8a333e4f6dcde551c) |
| GitDiagram | Referência de arquitetura; NÃO usar serviço hospedado ou MCP remoto neste projeto. Substituir por inspeção local e diagramas próprios | [Skill](https://app.notion.com/p/434e0000aeae81f591a1dbda324ba15c) · [Serviço](https://app.notion.com/p/434e0000aeae8100a672d5a905e03f8a) |

### 3.1 Stack mínima recomendada

- **Análise:** agente existente, Git, leitura de arquivos, testes e busca local (`rg` ou equivalente).
- **Roteiro:** abordagem `pr-to-video` e `faceless-explainer` adaptada para entradas locais.
- **Direção visual:** `hyperframes-creative`.
- **Composição:** HyperFrames local como primeira opção. Remotion como alternativa se o ambiente existente ou o benchmark justificar. Não manter dois motores sem necessidade.
- **Gráficos:** HTML/CSS, SVG, Canvas e opcionalmente Three.js; Mermaid local se útil. Manim apenas para cenas que realmente precisem de animação matemática ou algorítmica.
- **Demonstrações de UI:** captura de uma instância local com navegador/Playwright, se disponível e apropriado. Design to Motion para animações de mockups, nunca como prova de comportamento real.
- **Pós-produção e verificação:** FFmpeg e ffprobe locais.

### 3.2 Relacionamentos existentes no Knowledge Graph

| Relação | Evidência cadastrada | Aplicação |
|---|---|---|
| [pr-to-video DEPENDS_ON HyperFrames](https://app.notion.com/p/433e0000aeae81be8468e703f666845f) | Documented | Base candidata para produção por código |
| [GitDiagram FEEDS_INTO pr-to-video](https://app.notion.com/p/434e0000aeae81aeba6fff22f3a17caa) | Proposed | Reproduzir a ideia com análise local, sem serviço hospedado |
| [Design to Motion FEEDS_INTO HyperFrames](https://app.notion.com/p/433e0000aeae81d298c2cfc236b1c4f5) | Proposed | Avaliar formatos de clipes locais |
| [pr-to-video COMPLEMENTS faceless-explainer](https://app.notion.com/p/433e0000aeae81e8ae5dfeb08086b317) | Proposed | Adaptar técnicas de narrativa didática |

Essas relações foram consultadas no Notion, não testadas neste ambiente. A integração proposta deve ser validada pelo implementador.

## 4. Modos de entrada

A solução deve aceitar ao menos três modalidades:

1. **PR/diff:** comparação explícita entre base e head (commits, branches ou arquivo de diff). URL de PR é conveniência opcional, não requisito.
2. **Feature:** descrição curta, caminhos ou identificador da funcionalidade. O agente rastreia a implementação e seus testes no workspace.
3. **Código/arquitetura:** módulo, função, diretório ou repositório; explicar responsabilidades, dependências e fluxo de execução.

Registrar os SHAs e arquivos utilizados. Diferenciar alterações não commitadas e arquivos não rastreados quando explicitamente incluídos. Nunca assumir que a branch padrão é a base correta; resolver a base com evidência ou pedir somente quando a ambiguidade impedir uma análise fiel. Aceitar público-alvo, idioma, duração e formato como opções, com defaults sensatos.

## 5. Arquitetura proposta

```mermaid
flowchart TD
 A[PR, diff, feature ou código local] --> B[Coleta e análise com evidências]
 B --> C[Modelo técnico e roteiro]
 C --> D[Storyboard e plano de cenas]
 D --> E[Assets locais: SVG, código, UI, diagramas]
 E --> F[Composição HyperFrames ou Remotion]
 F --> G[Preview e render local]
 G --> H[QA técnico e audiovisual]
 H -->|Ajustes| D
 H -->|Aprovado| I[MP4 + fontes + relatório]
```

Separar análise, roteiro, composição e QA por contratos de arquivos. Não é necessário implementar múltiplos agentes ou um servidor dedicado no MVP. Um agente existente pode executar as etapas sequencialmente. O motor de renderização deve apenas consumir uma composição preparada; não deve precisar de acesso a um modelo de IA.

## 6. Pipeline de execução

### 6.1 Análise e rastreabilidade

- Inspecionar `git status`, commits, diff, arquivos alterados e dependências relevantes; não modificar o código original para facilitar a filmagem.
- Ler implementações, chamadas, testes e configuração, seguindo o fluxo de entrada, processamento, persistência e saída.
- Identificar problema, comportamento anterior, mudança introduzida, comportamento atual, impacto, restrições e possíveis falhas.
- Construir `analysis.json` com afirmações e referências a caminho, linha e revisão. Diferenciar fatos do código, resultados observados em execução e inferências.
- Evitar expor segredos, tokens, URLs internas, dados de clientes e payloads reais. Utilizar fixtures sintéticas.
- Se não houver ambiente executável, explicar com diagramas e exemplos fiéis, rotulando demonstrações simuladas. Nunca fingir que um teste foi executado.

### 6.2 Roteiro e storyboard

Produzir `storyboard.json` com duração, título, público, cenas, texto na tela, narração opcional, descrição visual e referências ao `analysis.json`. Estimar tempo de leitura e ajustar para evitar excesso de informação. Default: PT-BR, 60–120 segundos, paisagem 16:9, 1920×1080, 30 fps. Permitir vídeos mais longos quando a complexidade justificar.

Estrutura de exemplo para uma feature:

| Tempo ilustrativo | Cena | Conteúdo |
|---|---|---|
| 0–7s | Abertura | Nome da feature e benefício |
| 7–20s | Antes | Problema ou fluxo anterior |
| 20–40s | Mudança | Arquivos relevantes e diff seletivo |
| 40–65s | Como funciona | Fluxo animado de dados e decisões |
| 65–85s | Demonstração | UI real local ou simulação identificada |
| 85–100s | Resultado | Impacto e limitações relevantes |

### 6.3 Biblioteca de cenas reutilizáveis

Criar componentes parametrizáveis em vez de gerar um vídeo como uma única gravação estática:

- `TitleScene`: abertura e título.
- `BeforeAfterScene`: contraste entre comportamento anterior e novo.
- `CodeDiffScene`: linhas adicionadas/removidas e destaques com sintaxe legível.
- `CodeWalkthroughScene`: realce progressivo de funções, parâmetros e retornos.
- `ArchitectureScene`: módulos, fronteiras e dependências.
- `DataFlowScene`: nós, setas animadas, estados e payloads sanitizados.
- `SequenceScene`: frontend, API, serviços, banco e respostas ao longo do tempo.
- `UIDemoScene`: captura local, cursor, zoom e chamadas explicativas.
- `ResultScene`: comportamento final, benefícios e limites.

Usar timeline determinística, animações por frame ou tempo controlado, paleta consistente, tipografia local e transições discretas. Evitar blocos gigantes de código e texto pequeno. As cenas devem explicar relações causais, não apenas mostrar arquivos passando pela tela. Para APIs ou backend, preferir diagramas, exemplos de requisição/resposta e estados a UI fictícia.

### 6.4 Captura opcional de interface

Se o projeto puder ser iniciado com segurança, usar ambiente de desenvolvimento isolado, dados de teste, viewport fixo e navegador local. Automatizar o fluxo real com Playwright ou tecnologia existente. Gravar screenshots ou vídeo e destacar ações relevantes. Não usar credenciais de produção. Se não houver frontend ou a execução falhar, gerar animação explicativa com indicação de simulação.

### 6.5 Renderização e áudio

Gerar a composição com o motor escolhido e renderizar localmente com dependências compatíveis. Não depender de fontes CDN, imagens remotas ou scripts externos. Exportar MP4 H.264 com pixel format amplamente compatível (ex.: yuv420p) e AAC quando houver áudio. Garantir que duração das cenas, áudio e legendas sejam consistentes.

A narração não pode bloquear a entrega: preferir TTS local previamente disponível, com licença e qualidade PT-BR verificadas. Se não houver, utilizar textos na tela e legendas suficientes para compreender o vídeo sem som. Música e efeitos são opcionais e devem ser locais e licenciados.

### 6.6 QA e correção autônoma

- Verificar toda afirmação relevante contra as evidências coletadas.
- Executar lint/validação da composição e conferir assets ausentes.
- Inspecionar frames do início, final e cada transição/cena, incluindo uma folha de contato.
- Verificar legibilidade, cortes, contraste, sobreposição, duração, sincronia e ausência de frames vazios inesperados.
- Usar ffprobe para conferir codec, dimensões, duração e streams; FFmpeg para checar erros de decodificação.
- Corrigir e renderizar novamente de forma autônoma, com limite configurável de tentativas (sugestão: 2 re-renderizações). Se persistir uma falha, registrar causa e preservar os artefatos úteis; não declarar sucesso falso.

## 7. Contratos de arquivos sugeridos

Adaptar os caminhos às convenções do projeto. Exemplo de saída por execução:

```text
artifacts/code-to-video/<run-id>/
  manifest.json
  analysis.json
  storyboard.json
  assets/
  composition/
  preview/
  captions.srt          # opcional
  video.mp4
  contact-sheet.png
  qa-report.json
  render.log
```

Exemplo de storyboard (formato proposto, não API nativa do HyperFrames):

```json
{
  "schemaVersion": 1,
  "language": "pt-BR",
  "width": 1920,
  "height": 1080,
  "fps": 30,
  "scenes": [
    {
      "id": "flow",
      "type": "DataFlowScene",
      "durationSeconds": 12,
      "title": "Como os dados percorrem o sistema",
      "onScreenText": ["Entrada", "Validação", "Persistência"],
      "narration": null,
      "evidenceIds": ["ev-001"],
      "visual": {"nodes": ["input", "validation", "storage"]}
    }
  ]
}
```

O manifesto deve registrar versões do motor, revisões Git, parâmetros, modo de entrada, duração, arquivos de saída e status. Não persistir credenciais ou dados sensíveis em logs.

## 8. Interface de operação

Começar com uma skill/comando do agente e uma CLI local reproduzível, sem exigir uma interface web dedicada. Os exemplos abaixo são contratos propostos a serem implementados, não comandos existentes:

```bash
code-to-video pr --base <base-sha> --head <head-sha> --lang pt-BR
code-to-video feature --description "Novo fluxo de cadastro" --path src/features/signup
code-to-video explain --path src/services/notifications --audience developer
```

Permitir revisão opcional de roteiro, modo sem áudio, duração, formato, render de preview e re-renderização da composição existente. O modo padrão deve percorrer todas as etapas sem aprovações intermediárias redundantes, dentro das permissões existentes. Para automação futura, permitir que CI entregue os artefatos localmente ou em armazenamento já aprovado, sem publicar automaticamente. Não presumir que um runner de CI tem acesso ao agente sem uma integração autorizada.

## 9. Setup e avaliação das skills

Os comandos de referência abaixo foram obtidos da biblioteca; não foram executados nem revalidados nesta consulta:

```bash
npx skills add heygen-com/hyperframes --skill pr-to-video
npx skills add heygen-com/hyperframes --skill hyperframes
npx skills add heygen-com/hyperframes --skill hyperframes-creative
npx skills add heygen-com/hyperframes --skill faceless-explainer
```

Antes de instalar: verificar upstream, versão fixada, licença, scripts e acesso à rede; usar mecanismos aprovados do projeto. O registro HyperFrames menciona Node 22.19+ e FFmpeg; confirmar os requisitos da versão escolhida. Examinar se qualquer skill tenta usar serviços de mídia remotos e desabilitar/substituir esse trecho. Não usar chamadas externas como fallback silencioso. Se a versão selecionada não funcionar offline, avaliar Remotion ou composição local equivalente antes de propor mudanças de requisito. Revisar termos de licença do motor, fontes e assets, inclusive condições comerciais de Remotion quando aplicáveis.

## 10. Plano de implementação e testes

1. Inventariar projeto e ferramentas disponíveis, decidir motor principal e registrar a justificativa.
2. Fazer prova de conceito local com uma cena de código e uma de fluxo; validar render sem rede após setup.
3. Implementar coleta local de diff/feature e formato de evidências.
4. Implementar storyboard validável, componentes visuais e composição determinística.
5. Implementar render, tratamento de falhas, logs e QA.
6. Integrar ao comando/skill do agente, com parâmetros e instruções reutilizáveis.
7. Executar casos de teste: PR simples, feature com interface (se aplicável) e módulo sem frontend. Testar ambiente sem rede, ausência de TTS, dados sensíveis e erro de render.
8. Documentar uso e entregar MP4 real, fontes da composição, instruções de reprodução e relatório de execução.

## 11. Critérios de aceite

- [ ] Gera pelo menos um MP4 real explicando uma alteração ou feature representativa com evidências rastreáveis.
- [ ] A produção do vídeo funciona sem rede após setup, sem endpoints de vídeo/TTS/imagens remotos e sem API keys de mídia.
- [ ] O agente cria roteiro e animações sem trabalho manual obrigatório do usuário.
- [ ] Existe suporte a diff local e análise de caminhos/feature, sem obrigatoriedade de URL de PR.
- [ ] O vídeo demonstra o que mudou e explica como funciona, usando código legível, diagramas ou interface quando pertinente.
- [ ] Capturas reais e simulações são claramente distinguíveis.
- [ ] O vídeo permanece compreensível sem áudio; narração local opcional não impede execução.
- [ ] O arquivo final decodifica corretamente e atende aos parâmetros solicitados; relatório de QA e contact sheet foram gerados.
- [ ] Fontes editáveis e manifesto permitem reproduzir a renderização sem nova análise semântica.
- [ ] Não há vazamento de informações sensíveis nem alteração indevida do código-fonte.
- [ ] Falhas são reportadas com status real; não há afirmação de geração bem-sucedida sem arquivo verificado.

## 12. Prompt de ativação para uso cotidiano

> Analise esta feature/PR/módulo utilizando o workflow Code-to-Video. Inspecione o código real, seus testes e as alterações, explique o problema, a solução, a arquitetura, o fluxo de dados e o resultado. Crie um roteiro didático em PT-BR, cenas animadas de código e diagramas, e uma demonstração da interface quando viável. Use HyperFrames local ou o motor local escolhido pelo projeto, com composição programática e FFmpeg. Não utilize serviços externos de geração de mídia, APIs de voz ou avatares. Use apenas assets locais; se não houver TTS local, entregue um vídeo compreensível sem áudio. Valide as afirmações e a qualidade visual, corrija problemas e entregue o MP4, as fontes editáveis e o relatório de QA. Execute as etapas autonomamente, respeitando permissões e dados sensíveis.

## 13. Decisões e limites desta especificação

A prioridade é um MVP acionado pelo agente, com CLI local e componentes reutilizáveis. A interface web, integração CI, múltiplos motores, áudio e animações 3D são opcionais, não requisitos do primeiro release. A escolha de HyperFrames como primeira opção deriva dos registros consultados no Notion; não houve execução de código, teste de render, inspeção do repositório de destino ou revalidação upstream nesta elaboração. Os nomes de comandos, schemas JSON e componentes são propostas de implementação. O implementador deverá ajustar os detalhes à realidade do projeto e verificar compatibilidade, licenças e funcionamento offline antes de afirmar que a solução está pronta.
