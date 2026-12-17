# Texto na tela e legendas

## Regras

- **Texto de apoio curto:** até 4 itens por cena, com cerca de 7 palavras cada. O texto resume a fala, nunca repete a frase inteira.
- **Título com até 8 palavras.**
- **Código legível:** no máximo 15 linhas visíveis, de preferência até 80 caracteres por linha (60 no vertical). Corte o trecho para mostrar só o que a narração cita.
- **Hierarquia:** um elemento principal por quadro; a cor de destaque vai só no que a narração está citando.
- **Contraste:** mínimo WCAG AA (4,5:1) entre texto e fundo do tema.
- **Legenda sempre gerada** a partir da narração, quebrada por frase, numa faixa própria embaixo, fora da área do código. Também sai em `captions.srt`.

## Regras medidas

| id | Nível | O que o `eav qa` mede |
|---|---|---|
| `support-lines` | erro | mais de 4 itens de apoio numa cena |
| `words-per-line` | aviso (erro acima de 12) | palavras por item de apoio |
| `title-length` | aviso | palavras no título |
| `code-lines-visible` | erro | linhas de código numa `CodeDiffScene` |
| `code-line-length` | aviso | caracteres por linha de código |
| `contrast-aa` | erro | contraste das cores de texto do tema contra o fundo |
