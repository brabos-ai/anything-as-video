# Avisos de terceiros

O everything-as-video usa os pacotes abaixo, com versões fixadas no `package-lock.json` e em `kit/.eav/engine/package-lock.json`. O zip do release leva só o código do eav e o kit; as dependências de render são baixadas pelo `eav setup` direto do registro do npm.

| Pacote | Versão | Licença | Uso |
|---|---|---|---|
| hyperframes | 0.10.46 | Apache-2.0 | composição HTML e render do MP4 |
| shiki | 4.6.1 | MIT | realce de sintaxe nas cenas de código |
| @mermaid-js/mermaid-cli | 12.2.0 | MIT | `eav diagram` (Mermaid para SVG) |
| ajv | 8.20.0 | MIT | validação do spec |
| ajv-formats | 3.0.1 | MIT | formatos do JSON Schema |
| esbuild | 0.28.2 | MIT | build do `dist/eav.mjs` (só desenvolvimento) |
| @fontsource/inter | 5.3.2 | OFL-1.1 | fonte Inter, embutida localmente no vídeo |
| @fontsource/jetbrains-mono | 5.3.1 | OFL-1.1 | fonte JetBrains Mono, embutida localmente no vídeo |
| chrome-headless-shell | baixado pelo HyperFrames | BSD-3-Clause e outras (Chromium) | navegador headless do render |

Dependências indiretas com licenças que pedem atenção, todas usadas sem modificação e sem redistribuição no zip do release:

- `@img/sharp-libvips-*` (LGPL-3.0-or-later), carregada dinamicamente pelo sharp.
- `elkjs` (EPL-2.0 OR GPL-3.0-or-later), usada pelo Mermaid.

FFmpeg não é distribuído: o usuário instala pelo sistema.

Não usamos Remotion (licença própria) nem GSAP (licença não OSI). As ideias de direção de vídeo e de onde vieram estão em `kit/.eav/direction/sources.md`. Nenhum trecho de outro projeto foi copiado nesta versão.
