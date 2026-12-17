# O que reprova um vídeo

Cada item traz o erro e a correção.

1. **Afirmação sem prova.** Erro: cena que diz "agora valida o e-mail" sem `evidenceIds`. Correção: ligar a cena a uma evidência do `analysis.json` (`code`, `observed`, `inference` ou `web`). Regra `evidence-required`.
2. **Simulação passando por real.** Erro: mockup animado ou dado de exemplo sem marca. Correção: `"simulated": true` na cena ou no asset; o render põe o selo. Simulação nunca é a única evidência de uma afirmação. Regra `simulated-marked`.
3. **Parede de código.** Erro: 40 linhas de arquivo na tela. Correção: até 15 linhas, só o trecho citado, com passos de destaque. Regra `code-lines-visible`.
4. **Legenda que repete o slide.** Erro: o texto na tela é a narração inteira. Correção: tela com palavras-chave, narração com a frase.
5. **Duas ideias numa cena.** Erro: "isso valida o e-mail e também muda o banco". Correção: duas cenas. Regra `one-idea-per-scene`.
6. **Corte no meio do destaque.** Erro: a cena de diff termina enquanto a linha destacada ainda é explicada. Correção: último passo pelo menos 1,5 s antes do fim. Regra `no-cut-mid-code`.
7. **Segredo na tela.** Erro: token, senha ou URL interna aparece no código, no spec ou no log. Correção: o coletor mascara (`[REDACTED]`), e o `eav qa` reprova se achar padrão de segredo.
8. **Rascunho publicado.** Erro: spec com `meta.draft: true` (gerado sem revisão). Correção: o agente revisa roteiro e narração e remove `draft`. Regra `draft-reviewed`.
9. **Tela inventada passando por captura.** Erro: `UIDemoScene` com um print gerado ou baixado, sem marca. Correção: capturar o sistema rodando com `eav capture` (o asset sai com `provenance: captured` e o selo "captura real"); sem frontend ou sem ambiente, use uma animação explicativa com `simulated: true`. Captura real nunca leva `simulated: true`. Regra `capture-provenance`.
10. **Mídia sem origem.** Erro: vídeo, imagem ou áudio do usuário no spec sem `source` (origem e sha256), ou um vídeo baixado sem a confirmação de direitos. Correção: trazer a mídia com `eav ingest`, que registra a origem; para link, só com `--rights-confirmed` depois de o usuário confirmar que pode usar. Mídia gerada nunca entra como trecho de terceiro. Regra `media-provenance`.
11. **Narração por cima do trecho citado.** Erro: `MediaClipScene` com som original e narração ao mesmo tempo, e ninguém entende nenhum dos dois. Correção: cite, pause e explique na cena seguinte; ou use `"audio": "muted"` quando a narração precisa falar sobre a imagem. Regra `clip-audio-narration`.
