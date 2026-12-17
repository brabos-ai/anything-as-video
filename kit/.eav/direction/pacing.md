# Ritmo

## Regras

- **Uma ideia por cena.** Cada cena responde uma pergunta só. Se a narração precisa de um "e também", vira outra cena.
- **Algo muda na tela a cada 3 a 6 segundos:** um destaque, um item novo, um passo do diagrama ou um corte. Cena parada por mais de 6 segundos cansa.
- **A cena dura o tempo da fala mais meio a um segundo de respiro.** A conta usa cerca de 2,6 palavras por segundo em pt-BR e 2,7 em inglês, que é uma fala calma de explicação.
- **Cena entre 2 e 30 segundos.** Menos que 2 não dá para ler; mais que 30 quase sempre são duas ideias.
- **Duração total dentro da faixa do formato** (ver `formats.md`).
- **Cite, pause, explique.** Na decupagem, o trecho original toca sozinho, com o som dele; a explicação vem na cena seguinte, narrada. Narração e som original juntos não se entendem.
- **Trecho citado curto:** de 4 a 15 s, no máximo 20. Corte no fim de uma frase da transcrição, não no meio da fala.

## Regras medidas

| id | Nível | O que o `eav qa` mede |
|---|---|---|
| `scene-duration` | erro | duração de cada cena entre 2 e 30 s |
| `change-interval` | aviso | maior intervalo sem mudança na cena (itens, passos, nós) acima de 6 s |
| `narration-fits` | aviso | palavras da narração divididas pela velocidade, mais 0,5 s, cabem na cena |
| `one-idea-per-scene` | aviso | narração com "e também" ou "and also" |
| `quote-length` | aviso | trecho citado (`mediaStart` a `mediaEnd`) com mais de 20 s |
| `clip-audio-narration` | erro | `MediaClipScene` com `audio: original` e narração na mesma cena |
