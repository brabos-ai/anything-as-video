"""Local narration with a Piper voice (VITS in ONNX). Called by aav; does not access the network.

Usage:
  python -I piper_tts.py check
  python -I piper_tts.py extract <archive.tar.bz2> <dest-folder> <member> [member...]
  python -I piper_tts.py phonemes <model.onnx.json> <text>
  python -I piper_tts.py synth <job.json>

The job has model, config, lang, speed and items [{id, text, out, words?, wordsOut?}].
Each item becomes a mono 16-bit 24 kHz WAV (Piper speaks at 22.05 kHz; the audio is
resampled so it mixes like the Kokoro voice). The output is one JSON line per item.

Runs the voice with the packages the Kokoro voice already installs (onnxruntime, numpy,
phonemizer and the espeak-ng from espeakng-loader), so it needs neither piper-tts (GPL-3.0)
nor sherpa-onnx. Phonemes: espeak-ng with the voice's espeak language, the way Piper was
trained; ids from the phoneme_id_map in the voice's .onnx.json (^, then each phoneme
followed by the pad _, then $).

Word timings: a Piper model only outputs audio, but its graph computes how many audio
frames each phoneme lasts (the single Ceil node of the duration predictor). The model is
loaded with that tensor added as a second output (an in-memory edit of the protobuf; the file
on disk keeps its pinned sha256). Frames x hop length gives the time of each phoneme, and
kokoro_tts.align_words groups them into the caption words, as for Kokoro.
"""
import json
import os
import sys
import tarfile
import unicodedata

sys.dont_write_bytecode = True  # no __pycache__ inside the kit
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))  # -I leaves the script folder out

import kokoro_tts as k  # noqa: E402  (shared: espeak backend, word alignment, WAV writer)

RATE = 24000


# --- a minimal protobuf reader/writer, enough to add one graph output to an ONNX model ---

def _varint(buf, i):
    shift = result = 0
    while True:
        b = buf[i]
        i += 1
        result |= (b & 0x7F) << shift
        if b < 0x80:
            return result, i
        shift += 7


def _enc_varint(n):
    out = bytearray()
    while True:
        b = n & 0x7F
        n >>= 7
        if n:
            out.append(b | 0x80)
        else:
            out.append(b)
            return bytes(out)


def _fields(buf, start=0, end=None):
    """Yields (field number, wire type, value start, value end, record start) of a message."""
    i = start
    end = len(buf) if end is None else end
    while i < end:
        rec = i
        key, i = _varint(buf, i)
        num, wt = key >> 3, key & 7
        if wt == 0:
            _, j = _varint(buf, i)
        elif wt == 1:
            j = i + 8
        elif wt == 2:
            n, i = _varint(buf, i)
            j = i + n
        elif wt == 5:
            j = i + 4
        else:
            raise ValueError(f"unsupported protobuf wire type {wt}")
        yield num, wt, i, j, rec
        i = j


def _ld(num, payload):
    return _enc_varint((num << 3) | 2) + _enc_varint(len(payload)) + payload


def duration_output(model_bytes):
    """Returns (model bytes with the duration tensor as an extra output, its name), or (None, None).

    ModelProto.graph is field 7; GraphProto.node is field 1 (NodeProto: output 2, op_type 4)
    and GraphProto.output is field 12 (ValueInfoProto: name 1, type 2)."""
    buf = memoryview(model_bytes)
    graph = next(((s, e, r) for n, wt, s, e, r in _fields(buf) if n == 7 and wt == 2), None)
    if not graph:
        return None, None
    gs, ge, grec = graph
    ceil = []
    for n, wt, s, e, _ in _fields(buf, gs, ge):
        if n != 1 or wt != 2:
            continue
        op, outs = None, []
        for fn, fwt, fs, fe, _ in _fields(buf, s, e):
            if fn == 4 and fwt == 2:
                op = bytes(buf[fs:fe]).decode("utf-8")
            elif fn == 2 and fwt == 2:
                outs.append(bytes(buf[fs:fe]).decode("utf-8"))
        if op == "Ceil" and outs:
            ceil.append(outs[0])
    if len(ceil) != 1:
        return None, None
    name = ceil[0].encode("utf-8")
    float_tensor = _ld(1, _enc_varint(1 << 3) + _enc_varint(1))  # TypeProto.tensor_type {elem_type: FLOAT}
    value_info = _ld(1, name) + _ld(2, float_tensor)
    new_graph = bytes(buf[gs:ge]) + _ld(12, value_info)
    out = bytes(buf[:grec]) + _ld(7, new_graph) + bytes(buf[ge:])
    return out, ceil[0]


# --- phonemes and ids ---

def phonemize(text, config):
    """espeak-ng phonemes (NFD, as Piper's training) and the Piper phoneme map applied, one symbol per entry."""
    lang = config["espeak"]["voice"]
    ps = unicodedata.normalize("NFD", " ".join(k._espeak(text, lang, tie=False).split()))
    pmap = config.get("phoneme_map") or {}
    seq = []
    for c in ps:
        seq.extend(pmap.get(c, [c]))
    return seq


def to_ids(seq, config):
    """Piper ids: ^ _ p1 _ p2 _ ... $. owners[i] is the index in seq of id i (None for ^, _ and $)."""
    idmap = config["phoneme_id_map"]
    ids, owners = list(idmap["^"]), [None] * len(idmap["^"])
    ids += idmap["_"]
    owners += [None] * len(idmap["_"])
    for i, p in enumerate(seq):
        if p not in idmap:  # a symbol the voice was not trained on is dropped, as Piper does
            continue
        ids += idmap[p]
        owners += [i] * len(idmap[p])
        ids += idmap["_"]
        owners += [None] * len(idmap["_"])
    ids += idmap["$"]
    owners += [None] * len(idmap["$"])
    return ids, owners


def resample(x, src, dst):
    """Band-limited resampling with the FFT (one sentence at a time, so the size is small)."""
    import numpy as np

    if src == dst or not len(x):
        return x
    n = int(round(len(x) * dst / src))
    spec = np.fft.rfft(x)
    m = n // 2 + 1
    out = np.zeros(m, dtype=complex)
    c = min(m, len(spec))
    out[:c] = spec[:c]
    return np.fft.irfft(out, n) * (n / len(x))


def load_voice(model, config_file):
    import onnxruntime as ort

    with open(config_file, encoding="utf-8") as f:
        config = json.load(f)
    with open(model, "rb") as f:
        raw = f.read()
    timed, dur_name = duration_output(raw)
    opts = ort.SessionOptions()
    opts.log_severity_level = 3
    if timed:
        try:
            return ort.InferenceSession(timed, opts, providers=["CPUExecutionProvider"]), config, True
        except Exception:  # an unexpected graph: speak without timings
            pass
    return ort.InferenceSession(raw, opts, providers=["CPUExecutionProvider"]), config, False


def speak(session, config, timed, text, speed=1.0):
    """Returns (samples at 24 kHz, [(phoneme, start, end)] in seconds, phonemes)."""
    import numpy as np

    seq = phonemize(text, config)
    ids, owners = to_ids(seq, config)
    inf = config.get("inference", {})
    scales = np.array([inf.get("noise_scale", 0.667), inf.get("length_scale", 1.0) / max(0.25, float(speed)), inf.get("noise_w", 0.8)], dtype=np.float32)
    feeds = {"input": np.array([ids], dtype=np.int64), "input_lengths": np.array([len(ids)], dtype=np.int64), "scales": scales}
    if "sid" in [i.name for i in session.get_inputs()]:
        feeds["sid"] = np.array([0], dtype=np.int64)
    res = session.run(None, feeds)
    audio = np.asarray(res[0], dtype=np.float32).reshape(-1)
    rate = int(config["audio"]["sample_rate"])
    timings = []
    if timed and len(res) > 1:
        frames = np.asarray(res[1]).reshape(-1)
        total = float(frames.sum())
        if len(frames) == len(ids) and total > 0:
            sec_per_frame = len(audio) / total / rate
            t = 0.0
            for owner, n in zip(owners, frames):
                start, t = t, t + float(n) * sec_per_frame
                if owner is not None:
                    timings.append((seq[owner], start, t))
    return resample(audio, rate, RATE), timings, "".join(seq)


def check():
    import numpy
    import onnxruntime

    ps = k._espeak("teste de voz", "pt-br", tie=False)
    print(json.dumps({"ok": bool(ps), "numpy": numpy.__version__, "onnxruntime": onnxruntime.__version__}))


def extract(archive, dest, members):
    """Extracts only the named members, with the safe 'data' filter (no links, no paths outside dest)."""
    os.makedirs(dest, exist_ok=True)
    with tarfile.open(archive, "r:*") as tar:
        names = set(tar.getnames())
        missing = [m for m in members if m not in names]
        if missing:
            raise SystemExit(f"missing in {os.path.basename(archive)}: {', '.join(missing)}")
        for m in members:
            info = tar.getmember(m)
            if not info.isfile():
                raise SystemExit(f"{m} is not a regular file")
            tar.extract(info, dest, filter="data")
    print(json.dumps({"ok": True, "files": members}))


def synth(job_file):
    with open(job_file, encoding="utf-8") as f:
        job = json.load(f)
    session, config, timed = load_voice(job["model"], job["config"])
    for item in job["items"]:
        samples, timings, ps = speak(session, config, timed, item["text"], job.get("speed", 1.0))
        peak = float(abs(samples).max()) if len(samples) else 0.0
        if peak > 0.99:
            samples = samples * (0.99 / peak)
        seconds = k.write_wav(item["out"], samples, RATE)
        line = {"id": item["id"], "out": item["out"], "seconds": round(seconds, 3), "phonemes": ps}
        if item.get("wordsOut"):
            words = k.word_timings(timings, item, job["lang"], "espeak") if timings else []
            with open(item["wordsOut"], "w", encoding="utf-8") as f:
                json.dump({"source": "model" if words else "none", "words": words}, f, ensure_ascii=False)
            line["words"] = len(words)
        print(json.dumps(line, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""
    if cmd == "check":
        check()
    elif cmd == "extract":
        extract(sys.argv[2], sys.argv[3], sys.argv[4:])
    elif cmd == "phonemes":
        with open(sys.argv[2], encoding="utf-8") as f:
            print(json.dumps({"ok": True, "phonemes": "".join(phonemize(sys.argv[3], json.load(f)))}, ensure_ascii=False))
    elif cmd == "synth":
        synth(sys.argv[2])
    else:
        print(__doc__)
        sys.exit(2)
