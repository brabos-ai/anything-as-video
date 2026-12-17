---
name: eav-capture
description: Captura telas reais de um sistema rodando (prints, gravação do fluxo e posição dos cliques) com o eav capture, para usar em UIDemoScene num vídeo do everything-as-video. Use na sessão de planejamento quando o vídeo precisa mostrar uma interface funcionando.
---

# eav-capture: telas reais com Playwright

Roda só na **sessão de planejamento**. O render continua offline: ele usa os arquivos que a captura deixou em `assets/capture/`.

## Antes de capturar

- **Ambiente isolado e dados de teste.** Rode o app local (ou um ambiente de testes). Nunca use credencial de produção nem dado real de pessoa. Valor que não pode ficar no roteiro vai por variável de ambiente (`valueEnv`).
- **Não tem frontend ou não dá para rodar?** Não capture. Faça uma animação explicativa (`DataFlowScene`, `DiagramScene`) marcada com `"simulated": true` e diga isso em `meta.recipeReason`.
- Precisa de `eav setup` (instala o `playwright-core` e usa o mesmo Chromium do render; não baixa outro navegador).

## 1. Escreva o roteiro (`capture.json`)

Schema: `schemas/capture.schema.json`. Exemplo completo: `examples/demo-app/capture.json` no repositório.

```json
{
  "schemaVersion": 1,
  "name": "cadastro",
  "app": { "url": "http://localhost:{port}/", "start": { "command": "npm", "args": ["run", "dev"], "readyPath": "/" } },
  "viewport": { "width": 1280, "height": 720, "deviceScaleFactor": 1.5 },
  "steps": [
    { "action": "goto", "url": "/" },
    { "action": "screenshot", "id": "inicio", "label": "Tela inicial" },
    { "action": "type", "selector": "#email", "value": "ana@exemplo.com", "label": "E-mail" },
    { "action": "type", "selector": "#senha", "value": "senha-de-teste", "secret": true },
    { "action": "click", "selector": "#entrar", "label": "Entrar" },
    { "action": "waitFor", "selector": "#painel", "label": "Painel aberto" },
    { "action": "wait", "ms": 2000 },
    { "action": "screenshot", "id": "painel", "highlight": ["#painel h1"] }
  ]
}
```

- `app.start` sobe o app sem shell; a porta livre escolhida vai em `PORT` e no `{port}` da URL. Sem `start`, o app já precisa estar no ar.
- Viewport fixo: 1280x720 com `deviceScaleFactor` 1,5 dá mídia em 1920x1080.
- Rede: por padrão só o próprio app responde (`network: "local"`); o que for bloqueado aparece em `capture.json`. Use `"open"` só quando a tela depender de outro endereço que você confia.
- Máscara: campos de senha e `[data-eav-mask]` sempre saem escondidos; passos com `"secret": true` e os seletores de `mask` também.
- Dê `label` aos passos que a narração vai citar: viram etiquetas e destaques sugeridos. Deixe `wait` de 1,5 a 3 s depois de cada resultado, para a cena ter tempo de mostrar.

## 2. Capture

```
eav capture capture.json --run <run> --add-to-spec
```

Saída: prints em `assets/capture/<nome>-<id>.png`, a gravação em `assets/capture/<nome>-gravacao.mp4` e `capture/<nome>/capture.json` com o tempo e a caixa (em pixels da mídia) de cada passo, mais assets, evidências (`observed`) e cenas `UIDemoScene` sugeridos. `--add-to-spec` junta os assets e as evidências no `video.spec.json`. Se um passo falhar, o comando mostra o passo e salva a tela em `capture/<nome>/failure.png`: corrija o seletor e rode de novo.

## 3. Monte as cenas

- `UIDemoScene` com `media` = id do print ou da gravação. Para gravação, `mediaStart` é o segundo do vídeo em que a cena começa; corte trechos de 5 a 15 s.
- `highlights[].at` é relativo ao início da cena: `passo.t - mediaStart`. `kind: "click"` para o clique citado (cursor e onda), `"box"` para um campo ou resultado. Até 4 etiquetas por cena.
- `zoom` para detalhe pequeno (mensagem de erro, valor), um de cada vez, com `until` antes do fim da cena.
- Ligue cada cena à evidência da captura. O selo "captura real" aparece sozinho; captura nunca leva `simulated: true`.
- Confira com `eav spec validate <run>` e `eav qa <run> --spec-only`.
