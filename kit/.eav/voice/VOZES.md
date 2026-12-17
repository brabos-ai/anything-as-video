# Vozes por idioma

O idioma do vídeo (`meta.language`) decide a voz. A lista de vozes, a padrão de cada idioma e o motivo de cada escolha estão em `catalog.json`; este guia explica as regras e de onde vieram os números.

## Regras

1. **A voz é do idioma do vídeo.** pt-BR usa `pm_alex` (padrão) ou `pf_dora`; en-US usa `af_heart` (padrão), `am_michael`, `am_fenrir`, `af_bella` ou `am_puck`. Sem `voice.voice`, o render usa a padrão do idioma.
2. **Voz de outro idioma é erro.** `eav spec validate` dá `voice-language`, o render para antes de gerar a fala e o QA reprova (`voice-language`). Uma voz pt-BR lendo inglês sai com sotaque de inglês, e o contrário também.
3. **Vozes de personagem (`pm_santa`, `am_santa`) ficam fora** de vídeo explicativo: dão aviso `voice-avoid`.
4. **Vídeo em pt-BR com termo em inglês:** escreva o termo como um brasileiro fala. O kit já traz os termos comuns de tecnologia em `lexicon.json` (GitHub, Claude Code, pull request, merge, deploy, feedback, app...). Para um termo novo, acrescente no spec:

   ```json
   "voice": { "engine": "kokoro", "voice": "pm_alex", "lexicon": [ { "match": "Kubernetes", "say": "cubernétis", "ignoreCase": true } ] }
   ```

   A legenda e a tela continuam com "Kubernetes"; só o áudio muda. O validate avisa (`voice-foreign-word`) quando a narração tem palavra com cara de inglês ou sigla sem pronúncia no léxico.
5. **Como escrever a pronúncia em pt-BR:** use a ortografia brasileira e acentue a sílaba forte (`guít rãb`, `púl ricuésti`, `diplói`). Termine com `i` quando o brasileiro fala o "i" no fim (`prômpti`, `iscrípti`). Sigla soletrada vira as letras por extenso (`pê érre`, `cê éle i`). Para conferir: `python -I kokoro_tts.py phonemes pt-br "texto"` mostra os fonemas.
6. **Vídeo em inglês** quase não precisa de léxico: o espeak-ng em inglês já soletra siglas como CI, CLI e PR. O léxico en-us só traz o que ele erra (`eav`, `pt-BR`).

## Por que a voz soava de Portugal e misturada com inglês

Medido em 2026-12-17, com o vídeo "Do celular ao merge" (voz `pf_dora`):

- **Fonemas fora do formato do treino.** O Kokoro foi treinado com os fonemas do misaki, que junta os sons compostos num símbolo só (`dʒ` vira `ʤ`, `tʃ` vira `ʧ`, `aʊ` vira `W`). O kokoro-onnx, sozinho, manda os fonemas do espeak-ng sem essa troca: "Claude Code" chegava ao modelo como `klˈaʊdʒy kˈɔdʒy` em vez de `klˈWʤy kˈɔʤy`. Justamente o "dji" e o "tchi", que separam o português do Brasil do de Portugal, chegavam num formato que o modelo quase não viu. O `kokoro_tts.py` agora refaz a troca do misaki (`g2p: misaki` no catálogo).
- **Termos em inglês lidos pela regra do português.** Sem léxico, "feedback" vira `fˌeedbˈak` e "workflow" vira `woɾəkflˈow`. O léxico pt-br cobre os termos comuns e o spec pode acrescentar os do vídeo.
- **Limite das vozes pt do Kokoro.** As três vozes pt saem quase iguais às de espanhol (`pf_dora` e `ef_dora` têm 96% de semelhança no vetor de voz; `pm_alex` e `em_alex`, 97%). O timbre e o ritmo vêm de lá, e nenhum ajuste de fonema muda isso.

### Números

Cada frase foi gerada sozinha e passada pelo Whisper small (sherpa-onnx, offline): o Whisper diz a chance de o áudio ser de cada idioma e transcreve. A chance de "inglês" num áudio em português mede o quanto a voz soa estrangeira; o Whisper não separa sotaque do Brasil e de Portugal.

| Configuração (17 frases em pt-BR) | Chance de inglês, média | Chance de pt, pior frase | Erro na transcrição |
|---|---|---|---|
| pf_dora, como era (fonemas do kokoro-onnx) | 3,3% | 85% | 11,8% |
| pf_dora, fonemas do misaki | 2,8% | 91% | 13,7% |
| pm_alex, como era | 2,1% | 92% | 12,3% |
| pm_alex, fonemas do misaki + léxico novo | 2,4% | 87% | 11,8% |
| af_heart (voz en-US) lendo português | 11,7% | 88% | n/d |
| Piper `pt-br-edresson-low` (só para comparar) | 0,4% | 94% | alto (voz de baixa qualidade) |

| Configuração (8 frases em inglês) | Chance de inglês, média | Erro na transcrição |
|---|---|---|
| af_heart | 99,9% | 1,7% |
| am_michael | 99,9% | 0% |
| am_fenrir | 99,9% | 0% |
| af_bella | 99,5% | 0,8% |
| am_puck | 99,9% | 0,8% |

O erro na transcrição em pt conta como erro as palavras do léxico (o Whisper escreve "ép" onde a legenda diz "app"), então serve para comparar linhas, não como nota absoluta. As diferenças entre as linhas do Kokoro em pt são pequenas; a troca de fonemas segue o treino do modelo e vale manter, mas quem decide se ficou brasileiro é o ouvido.

## Piper como próximo passo para pt-BR

O Piper (motor local e offline, com vozes treinadas em gravações de brasileiros) soou bem mais nativo na mesma medição: 0,4% de chance de inglês, contra 2,4% do Kokoro. A voz testada, `pt-br-edresson-low`, é a única pt-BR que o Piper publica no GitHub (release v0.0.2 de rhasspy/piper; dados CC BY 4.0), e é de baixa qualidade (16 kHz). As vozes pt-BR boas do Piper (por exemplo `faber`, qualidade média) só estão no Hugging Face, que está bloqueado nestas sessões. O pacote `piper-tts` 1.9.2 do PyPI é GPL-3.0. Por isso o Kokoro continua o motor padrão até uma decisão sobre o Piper.
