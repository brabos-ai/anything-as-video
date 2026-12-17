# De onde vieram as regras

As regras destes guias foram escritas por nós, com nossas palavras, a partir do plano de desenvolvimento (seções "Direção de vídeo" e "Projetos open source de referência") e da especificação em `docs/especificacao-agente-code-to-video.md`. Nenhum trecho foi copiado de outro projeto nesta versão.

| Tema | Inspiração (só ideias) | Licença da referência |
|---|---|---|
| Roteiro de PR e explainer sem apresentador | HyperFrames (heygen-com/hyperframes), guias pr-to-video e faceless-explainer | Apache-2.0 |
| Cena como componente com parâmetros, tempo por cena | Remotion | Própria (não usamos código nem pacote) |
| Ideia central e gancho antes de desenhar | manim-composer (adithya-s-k/manim_skill) | MIT |
| Uma ideia principal com 3 a 5 pontos | animated-infographic (iart-ai/data-animation-skills) | MIT |
| Diagrama como hipótese a conferir no código | GitDiagram | MIT |
| Etapas com aprovação e QC com números | Anything2Explainer | PolyForm Noncommercial (nada copiado) |

Antes de copiar qualquer trecho de uma referência, confira de novo a licença na versão fixada e registre autoria aqui e em `THIRD_PARTY_NOTICES.md`.

## Mídia do usuário: origem e direitos

Todo vídeo, imagem ou áudio que o usuário dá como insumo entra no spec com `source`: de onde veio (`file` ou `url`), o sha256 do arquivo recebido, quando e com que ferramenta. Link só é baixado com `eav ingest --rights-confirmed`, depois de o usuário dizer que pode usar aquele conteúdo, e pelo `yt-dlp` que ele mesmo instalou; a URL fica guardada sem parâmetros de rastreio. O vídeo final cita só trechos curtos, com a marca de tempo da origem na tela.

| id | Nível | O que o `eav qa` mede |
|---|---|---|
| `media-provenance` | erro | mídia `user` ou `downloaded` sem `source.sha256`; `downloaded` sem URL ou sem direitos confirmados; mídia `generated` citada numa `MediaClipScene` |
