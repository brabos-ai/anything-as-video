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

O pedido e a análise acontecem numa sessão com rede. O render acontece numa sessão separada, que lê só o spec e os assets locais e pode rodar com a rede bloqueada.

## Instalação

Precisa de Node.js 22.19 ou mais novo e do FFmpeg. O repositório é privado, então os downloads usam um token do GitHub (nesta ordem: `EAV_TOKEN`, `GITHUB_TOKEN`, `GH_TOKEN` ou `gh auth token`). O token só é usado nos downloads e nunca é gravado.

Linux e macOS:

```sh
curl -fsSL -H "Authorization: Bearer $(gh auth token)" \
  https://raw.githubusercontent.com/xmaiconx/everything-as-video/main/install.sh | sh -s -- --providers claude,codex
```

Windows (PowerShell):

```powershell
$h = @{ Authorization = "Bearer $(gh auth token)" }
& ([scriptblock]::Create((irm -Headers $h https://raw.githubusercontent.com/xmaiconx/everything-as-video/main/install.ps1))) -Providers claude,codex
```

Sem terminal (agente ou CI) o instalador nunca pergunta nada: sem `--providers` ele sai com código 1 e diz qual flag falta. Outras opções: `--project` (instala em `./.eav` e nas pastas de skills do projeto), `--version X.Y.Z`, `--channel beta`, `--main`, `--ref <branch>` (compila na hora, precisa de npm), `--zip <arquivo>` (zip local), `--force` e `--json`.

Depois de instalar:

```sh
eav setup     # baixa e fixa as dependências de render (uma vez, com rede)
eav setup --voice   # opcional: narração com Kokoro (Python 3.12 ou 3.13, baixa o modelo do release do kokoro-onnx no GitHub; Hugging Face como alternativa)
                    # vozes por idioma e pronúncia: kit/.eav/voice/VOZES.md
eav setup --transcribe  # opcional: transcrição local de vídeo e áudio (sherpa-onnx + Whisper small, baixado do GitHub)
eav doctor    # confere Node, FFmpeg, Chromium, fontes, instalação e .gitignore
```

As skills `eav-explain`, `eav-analyze`, `eav-plan`, `eav-capture`, `eav-ingest-media`, `eav-render` e `eav-qa` vão para `~/.claude/skills` (Claude Code) e `~/.agents/skills` (Codex). Toda pasta criada pelo eav ganha um `.gitignore` com `*`, para nada ir parar no git sem querer.

## Uso

No agente, peça o vídeo com a skill `/eav-explain`. Pelo terminal, o fluxo é:

```sh
eav plan --pr main..minha-branch --repo . --draft   # cria o run com o diff, a análise e um spec rascunho
eav diagram fluxo.mmd --run <pasta-do-run> --id fluxo  # diagrama Mermaid vira SVG local
eav capture roteiro.json --run <pasta-do-run> --add-to-spec  # sobe o app, segue os cliques, grava e tira prints
eav ingest meu-reel.mp4 --run <pasta-do-run> --add-to-spec  # traz vídeo, imagem ou áudio com origem, transcrição e cortes
eav spec validate <pasta-do-run>                    # schema, evidências e regras de direção
eav render <pasta-do-run> --offline                 # compõe, renderiza sem rede e roda o QA
```

Com `"voice": {"engine": "kokoro", "voice": "pf_dora"}` no spec, o vídeo sai narrado (vozes pt-BR: `pf_dora`, `pm_alex`, `pm_santa`). Siglas que a voz lê errado, como CI, QA e JSON, ganham pronúncia própria em `kit/.eav/voice/lexicon.json`, sem mudar as legendas; `eav render --no-voice` ignora a voz. O render entrega `video.mp4` (H.264, yuv420p), `captions.srt`, `qa/contact-sheet.png`, `qa/qa-report.json` e `result.json`. Qualquer entrada sem adaptador próprio (arquivo, pasta, URL ou texto) também funciona: `eav plan notas.md "explique o deploy" --draft`.

### Captura de tela

`eav capture` abre o sistema num Chromium local com o Playwright, segue um roteiro de passos (abrir, clicar, digitar, esperar, tirar print) e grava o fluxo inteiro em MP4, com viewport fixo. O roteiro segue `kit/.eav/schemas/capture.schema.json`; o exemplo completo é `examples/demo-app/capture.json`. Por padrão o navegador só fala com o próprio app e bloqueia o resto. Campos de senha, `[data-eav-mask]` e passos com `"secret": true` saem mascarados nos prints e na gravação, e o valor nunca vai para os arquivos do run. Use dados de teste; para um valor que não pode ficar no roteiro, use `"valueEnv"`.

A captura entra no vídeo pela cena `UIDemoScene`, que mostra o print ou um trecho da gravação numa moldura de navegador, com destaque dos cliques, zoom e cursor. Telas capturadas levam o selo "captura real"; um mockup precisa vir marcado como simulação, e o QA reprova a cena que mostra tela gerada como se fosse real. Para ver tudo junto, `npm run demo:ui` captura o app de exemplo e renderiza um vídeo narrado.

### Mídia do usuário

`eav ingest` traz para o run um vídeo, reel, imagem ou áudio que a pessoa deu como insumo. O vídeo é normalizado em `assets/ingest/` (H.264, 30 fps, som AAC) e `ingest/<nome>/media.json` guarda a origem (arquivo ou link, sha256 do original, data e ferramenta), a transcrição, os cortes de plano, os quadros-chave, uma folha de contato e os trechos que dá para citar, com cenas e evidências sugeridas. A transcrição roda na máquina, sem serviço externo, depois de `eav setup --transcribe`; quem já tem legenda passa `--transcript legenda.srt`. Link só é baixado com `--rights-confirmed`, depois de a pessoa confirmar que pode usar o conteúdo, e pelo `yt-dlp` que ela mesma instalou; a URL fica guardada sem parâmetros de rastreio.

A mídia entra no vídeo pela cena `MediaClipScene`: o trecho toca com o som original, numa moldura de celular (vídeo em pé) ou janela, com o selo "trecho original", a marca de tempo da origem, notas e a fala como legenda. O formato `decupagem` alterna trecho citado e explicação narrada. O QA reprova mídia sem origem registrada e narração por cima do som original. Para ver tudo junto, `npm run demo:media` cria um reel de exemplo, ingere e renderiza uma decupagem narrada.

## Desenvolvimento

```sh
PUPPETEER_SKIP_DOWNLOAD=1 npm ci
npx hyperframes browser ensure
npm test              # instalador, schema, direção, compose, plan, captura, ingestão, segredos e render sem rede
npm run demo          # gera o vídeo de exemplo do PR em demo-out/pr-demo
npm run demo:ui       # captura o app de exemplo e gera o vídeo em demo-out/ui-demo
npm run demo:media    # reel de exemplo ingerido e explicado em demo-out/media-demo (precisa de voz e transcrição)
npm run build         # dist/eav.mjs
npm run pack:release  # zip do release com SHA256SUMS
```

Pastas: `cli/` (o comando eav), `kit/` (o que é instalado: schemas, guias de direção, tema, skills), `examples/` (specs válidos, inválidos e que quebram a direção), `test/` e `scripts/`.

## Documento de referência


A especificação técnica do agente está em [docs/especificacao-agente-code-to-video.md](docs/especificacao-agente-code-to-video.md). Ela descreve restrições, arquitetura, pipeline, contratos de arquivos e critérios de aceite, com foco inicial em transformar código e PRs em vídeo.

## Status

Na main: fases 0 a 2 do plano (MVP: instaladores, CLI `eav`, spec com schema e regras de direção, render com HyperFrames sem rede, QA e o adaptador de PR), fase 3 (captura de tela com o Playwright, `eav capture`, a cena `UIDemoScene` e a skill `eav-capture`) e fase 4 (ingestão de mídia com `eav ingest`, transcrição local, a cena `MediaClipScene`, o formato `decupagem` e a skill `eav-ingest-media`). A fase 5, voz e legenda, está quase pronta: com `voice` no spec e `eav setup --voice` feito, o render gera a narração sem rede com a voz certa para o idioma, ajusta a duração das cenas à fala, sincroniza as legendas e o QA confere o áudio. Falta a fase 6, com mais adaptadores (logs, documentos e planilhas, sites e terminal).

### Recursos desejáveis

Fora das fases, entram quando houver um uso real:

- **Modo sem interação.** No uso normal o eav já roda dentro de um agente (Claude Code ou Codex), pelas skills. Um modo sem interação só faz sentido quando ninguém está conversando com o agente, como o CI gerar o vídeo de cada PR aberto ou um script agendado: algo chama o agente com `claude -p` ou `codex exec` e lê o `result.json` no formato de `kit/.eav/schemas/result.schema.json` (`done`, `stopped`, `needs-approval` ou `failed`).
- **Correção automática.** Não depende do modo sem interação e pode entrar nas skills `eav-render` e `eav-qa`: corrigir o que o QA reprovar e renderizar de novo, com até 2 tentativas, registrando a causa quando a falha continuar.

## Licenças de terceiros

Veja [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
