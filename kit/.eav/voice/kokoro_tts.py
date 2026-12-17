"""Narração local com Kokoro (kokoro-onnx). Chamado pelo eav; não acessa a rede.

Uso:
  python -I kokoro_tts.py check
  python -I kokoro_tts.py build-voices <pasta-voices> <saida.npz>
  python -I kokoro_tts.py list-voices <arquivo-de-vozes>
  python -I kokoro_tts.py synth <job.json>

O job traz model, voices, lang, voice, speed e items [{id, text, out}].
Cada item vira um WAV mono 16 bits a 24 kHz. A saída é uma linha JSON por item.
"""
import json
import os
import sys
import wave


def check():
    import kokoro_onnx  # noqa: F401
    import numpy
    import onnxruntime
    from kokoro_onnx.tokenizer import Tokenizer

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
        raise SystemExit("nenhum arquivo .bin de voz em " + src)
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


def synth(job_file):
    from kokoro_onnx import Kokoro

    with open(job_file, encoding="utf-8") as f:
        job = json.load(f)
    tts = Kokoro(job["model"], job["voices"])
    for item in job["items"]:
        samples, rate = tts.create(item["text"], voice=job["voice"], speed=float(job.get("speed", 1.0)), lang=job["lang"])
        seconds = write_wav(item["out"], samples, rate)
        print(json.dumps({"id": item["id"], "out": item["out"], "seconds": round(seconds, 3)}), flush=True)


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""
    if cmd == "check":
        check()
    elif cmd == "build-voices":
        build_voices(sys.argv[2], sys.argv[3])
    elif cmd == "list-voices":
        list_voices(sys.argv[2])
    elif cmd == "synth":
        synth(sys.argv[2])
    else:
        raise SystemExit(__doc__)
