"""Local narration with Kokoro (kokoro-onnx). Called by aav; does not access the network.

Usage:
  python -I kokoro_tts.py check
  python -I kokoro_tts.py build-voices <voices-folder> <output.npz>
  python -I kokoro_tts.py list-voices <voices-file>
  python -I kokoro_tts.py phonemes <lang> <text> [g2p]
  python -I kokoro_tts.py synth <job.json>

The job has model, voices, lang, voice, speed, g2p and items [{id, text, out, words?, wordsOut?}].
Each item becomes a mono 16-bit 24 kHz WAV. The output is one JSON line per item.

Word timings: kokoro-onnx (create_timed) reports when each phoneme is spoken, from the
model's duration output. When the item lists its caption words ([{w, say}], say being the
word as the voice reads it), the phonemes are grouped back into those words and written to
wordsOut as [{w, start, end}] (seconds in the WAV). A model without the duration output
gives no timings, and aav estimates them from the letters.

Phonemes (g2p): Kokoro was trained on misaki phonemes (hexgrad/misaki,
Apache-2.0), which asks espeak-ng for phonemes with "^" tying compound sounds and
replaces each compound sound with a single symbol (dʒ becomes ʤ, tʃ becomes ʧ, eɪ becomes A...).
kokoro-onnx alone returns espeak-ng phonemes without that replacement, so the model
gets "d" + "ʒ" separately, a sequence it barely saw in training, right on the sounds
"dji" and "tchi" that mark the Brazilian accent. g2p "misaki" (default)
redoes the training conversion; g2p "espeak" keeps the old behavior, for comparison.
"""
import json
import os
import re
import sys
import unicodedata
import wave

# The two tables below reproduce misaki/espeak.py (https://github.com/hexgrad/misaki,
# Apache License 2.0, Copyright hexgrad), read on 2026-12-17.
# misaki replacements for espeak languages (EspeakG2P, Kokoro v1.0 version).
ESPEAK_E2M = sorted({
    "a^ɪ": "I", "a^ʊ": "W",
    "d^z": "ʣ", "d^ʒ": "ʤ",
    "e^ɪ": "A",
    "o^ʊ": "O", "ə^ʊ": "Q",
    "s^s": "S",
    "t^s": "ʦ", "t^ʃ": "ʧ",
    "ɔ^ɪ": "Y",
}.items())

# misaki replacements for English outside its dictionary (EspeakFallback).
ENGLISH_E2M = sorted({
    "ʔˌn\u0329": "ʔn", "ʔn\u0329": "ʔn",
    "a^ɪ": "I", "a^ʊ": "W",
    "d^ʒ": "ʤ",
    "e^ɪ": "A", "e": "A",
    "t^ʃ": "ʧ",
    "ɔ^ɪ": "Y",
    "ə^l": "ᵊl",
    "ʲo": "jo", "ʲə": "jə", "ʲ": "",
    "ɚ": "əɹ",
    "r": "ɹ",
    "x": "k", "ç": "k",
    "ɐ": "ə",
    "ɬ": "l",
    "\u0303": "",
}.items(), key=lambda kv: -len(kv[0]))

_BACKENDS = {}


def _backend(lang, tie):
    from kokoro_onnx.tokenizer import Tokenizer  # points phonemizer at the espeak-ng from espeakng-loader
    from phonemizer.backend import EspeakBackend

    key = (lang, tie)
    if key not in _BACKENDS:
        Tokenizer()
        kw = {"preserve_punctuation": True, "with_stress": True, "language_switch": "remove-flags"}
        if tie:
            kw["tie"] = "^"
        _BACKENDS[key] = EspeakBackend(lang, **kw)
    return _BACKENDS[key]


def _espeak(text, lang, tie=True):
    out = _backend(lang, tie).phonemize([text])
    return out[0].strip() if out else ""


def misaki_g2p(text, lang):
    """Phonemes in the format Kokoro was trained on (misaki)."""
    text = text.replace("«", "\u201c").replace("»", "\u201d").replace("(", "«").replace(")", "»")
    if lang.startswith("en"):
        british = lang == "en-gb"
        ps = _espeak(text, lang)
        for old, new in ENGLISH_E2M:
            ps = ps.replace(old, new)
        ps = re.sub(r"(\S)\u0329", r"ᵊ\1", ps).replace(chr(809), "")
        if british:
            ps = ps.replace("e^ə", "ɛː").replace("iə", "ɪə").replace("ə^ʊ", "Q")
        else:
            ps = ps.replace("o^ʊ", "O").replace("ɜːɹ", "ɜɹ").replace("ɜː", "ɜɹ").replace("ɪə", "iə").replace("ː", "")
        ps = ps.replace("o", "ɔ")
        ps = ps.replace("ɾ", "T").replace("ʔ", "t")
    else:
        ps = _espeak(text, lang)
        for old, new in ESPEAK_E2M:
            ps = ps.replace(old, new)
        ps = ps.replace("-", "")
    ps = ps.replace("^", "").replace("«", "(").replace("»", ")")
    return " ".join(ps.split())


def espeak_g2p(text, lang):
    """What kokoro-onnx does alone: espeak-ng phonemes without the training replacements."""
    return " ".join(_espeak(text, lang, tie=False).split())


def phonemes_for(text, lang, g2p="misaki"):
    from kokoro_onnx.config import DEFAULT_VOCAB

    ps = misaki_g2p(text, lang) if g2p == "misaki" else espeak_g2p(text, lang)
    return "".join(p for p in ps if p in DEFAULT_VOCAB).strip()


def check():
    import kokoro_onnx  # noqa: F401
    import numpy
    import onnxruntime
    from kokoro_onnx.tokenizer import Tokenizer

    # Portuguese sample on purpose: checks that the pt-br espeak-ng voice loads ("voice test")
    phon = Tokenizer().phonemize("teste de voz", lang="pt-br")
    print(json.dumps({"ok": bool(phon), "numpy": numpy.__version__, "onnxruntime": onnxruntime.__version__}))


def build_voices(src, out):
    import numpy as np

    voices = {}
    for name in sorted(os.listdir(src)):
        if name.endswith(".bin"):
            data = np.fromfile(os.path.join(src, name), dtype=np.float32)
            voices[name[:-4]] = data.reshape(-1, 1, 256)
    if not voices:
        raise SystemExit("no voice .bin file in " + src)
    np.savez(out, **voices)
    print(json.dumps({"ok": True, "voices": sorted(voices)}))


def list_voices(path):
    import numpy as np

    with np.load(path) as data:
        names = sorted(data.files)
    print(json.dumps({"ok": True, "voices": names}))


def write_wav(path, samples, rate):
    import numpy as np

    pcm = (np.clip(samples, -1.0, 1.0) * 32767.0).astype("<i2")
    with wave.open(path, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(pcm.tobytes())
    return len(pcm) / rate


STRESS = set("\u02c8\u02cc")  # primary and secondary stress marks: not sounds of their own


def _is_sound(c):
    return not c.isspace() and c not in STRESS and not unicodedata.category(c).startswith("P")


def sound_count(ps):
    return sum(1 for c in ps if _is_sound(c))


def _blocks(counts, sizes, longest=6):
    """Pairs caption words with phoneme words, in order, as blocks of one word with k
    phoneme words (espeak spelled a number as several) or k words with one phoneme word
    (espeak joined "as it is"). Picks the pairing whose blocks have the closest sound counts.
    Returns [(first word, words, first group, groups)]."""
    m, g = len(counts), len(sizes)
    inf = float("inf")
    best = [[inf] * (g + 1) for _ in range(m + 1)]
    back = [[None] * (g + 1) for _ in range(m + 1)]
    best[0][0] = 0.0
    for i in range(m + 1):
        for j in range(g + 1):
            if best[i][j] == inf:
                continue
            for k in range(1, longest + 1):
                for wi, gj in ((1, k), (k, 1)) if k > 1 else ((1, 1),):
                    if i + wi > m or j + gj > g:
                        continue
                    a, b = sum(counts[i:i + wi]), sum(sizes[j:j + gj])
                    cost = best[i][j] + (a - b) ** 2 / (a + b) + (0 if k == 1 else 1.0 * (k - 1))
                    if cost < best[i + wi][j + gj]:
                        best[i + wi][j + gj] = cost
                        back[i + wi][j + gj] = (i, j)
    if best[m][g] == inf:
        return None
    out, i, j = [], m, g
    while (i, j) != (0, 0):
        pi, pj = back[i][j]
        out.append((pi, i - pi, pj, j - pj))
        i, j = pi, pj
    return out[::-1]


def align_words(timed, words, counts):
    """Groups phoneme timings [(phoneme, start, end)] into the caption words.

    counts[i] is how many sounds word i has when phonemized alone. Caption words and the
    sentence's phoneme words are paired in order (_blocks); when several caption words share
    one phoneme word, its sounds are shared in proportion to their counts.
    """
    sounds, cuts = [], []
    new_word = True
    for ph, start, end in timed:
        if _is_sound(ph):
            if new_word:
                cuts.append(len(sounds))
                new_word = False
            sounds.append((start, end))
        elif ph.isspace() or unicodedata.category(ph).startswith("P"):
            new_word = True
    m = len(words)
    if not sounds or not m:
        return []
    edges = cuts + [len(sounds)]
    sizes = [edges[k + 1] - edges[k] for k in range(len(cuts))]
    blocks = _blocks(counts, sizes) or [(0, m, 0, len(sizes))]
    out = []
    for wi, wn, gj, gn in blocks:
        lo, hi = edges[gj], edges[gj + gn]
        span = hi - lo
        total = float(sum(counts[wi:wi + wn])) or 1.0
        acc = 0
        for k in range(wn):
            a = lo + round(acc * span / total)
            acc += counts[wi + k]
            b = lo + round(acc * span / total)
            a = min(a, hi - 1)
            b = min(max(b, a + 1), hi)
            out.append({"w": words[wi + k], "start": round(sounds[a][0], 3), "end": round(sounds[b - 1][1], 3)})
    return out


def word_timings(timings, item, lang, g2p):
    words = item.get("words") or []
    if not timings or not words:
        return []
    counts = []
    for w in words:
        say = w.get("say") or w["w"]
        letters = sum(1 for c in say if c.isalnum())
        try:
            n = sound_count(phonemes_for(say, lang, g2p))
        except Exception:  # a word espeak cannot read still gets a share by its letters
            n = letters
        # Alone, espeak may spell a short word out ("é" becomes "é agudo"); digits do grow
        if not any(c.isdigit() for c in say):
            n = min(n, letters + 2)
        counts.append(max(1, n))
    # kokoro-onnx timings have .phoneme/.start/.end; piper_tts.py passes (phoneme, start, end) tuples
    timed = [(t.phoneme, float(t.start), float(t.end)) if hasattr(t, "phoneme") else (t[0], float(t[1]), float(t[2])) for t in timings]
    return align_words(timed, [w["w"] for w in words], counts)


def synth(job_file):
    from kokoro_onnx import Kokoro

    with open(job_file, encoding="utf-8") as f:
        job = json.load(f)
    tts = Kokoro(job["model"], job["voices"])
    g2p = job.get("g2p", "misaki")
    timed = hasattr(tts, "create_timed")
    for item in job["items"]:
        ps = phonemes_for(item["text"], job["lang"], g2p)
        args = dict(voice=job["voice"], speed=float(job.get("speed", 1.0)), lang=job["lang"], is_phonemes=True)
        if timed:
            samples, rate, timings = tts.create_timed(ps, **args)
        else:
            (samples, rate), timings = tts.create(ps, **args), []
        seconds = write_wav(item["out"], samples, rate)
        line = {"id": item["id"], "out": item["out"], "seconds": round(seconds, 3), "phonemes": ps}
        if item.get("wordsOut"):
            words = word_timings(timings, item, job["lang"], g2p)
            with open(item["wordsOut"], "w", encoding="utf-8") as f:
                json.dump({"source": "model" if words else "none", "words": words}, f, ensure_ascii=False)
            line["words"] = len(words)
        print(json.dumps(line, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""
    if cmd == "check":
        check()
    elif cmd == "build-voices":
        build_voices(sys.argv[2], sys.argv[3])
    elif cmd == "list-voices":
        list_voices(sys.argv[2])
    elif cmd == "phonemes":
        print(json.dumps({"ok": True, "phonemes": phonemes_for(sys.argv[3], sys.argv[2], sys.argv[4] if len(sys.argv) > 4 else "misaki")}, ensure_ascii=False))
    elif cmd == "synth":
        synth(sys.argv[2])
    else:
        raise SystemExit(__doc__)
