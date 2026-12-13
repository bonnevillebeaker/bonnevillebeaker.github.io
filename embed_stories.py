"""Embed every finished day's stories once and save the vectors for the Analytics page.

Each story (title + start of its summary) becomes 384 numbers: its position in "meaning space".
The browser later turns a typed topic into numbers with the SAME model, so the two can be compared.

Model: all-MiniLM-L6-v2, quantized ONNX build from Hugging Face (Xenova/all-MiniLM-L6-v2),
the same file transformers.js loads in the browser. Needs: pip install onnxruntime tokenizers numpy

Output, in the vectors/ folder (one pair of files per finished day, written once):
    index.json          which days exist, how many stories each, which model made them
    2026-12-08.json     [{"l": link, "t": title, "d": unix time, "s": source, "f": field}, ...]
    2026-12-08.bin      float16 numbers, one row of 384 per story, in the same order as the .json

Only days before today (Mountain Time) are embedded, so a day's files stop changing once it ends,
except when a late story turns up for an old date (that day's files are then rewritten).

    python3 embed_stories.py              # embed whatever is new
    python3 embed_stories.py --selftest   # check the model is loaded correctly, then stop
    python3 embed_stories.py --rebuild    # throw everything away and start over (e.g. new model)
"""
import argparse, collections, datetime as dt, hashlib, json, os, shutil, sys, time, urllib.request
from zoneinfo import ZoneInfo

import numpy as np

TZ = ZoneInfo("America/Denver")
OUT = "vectors"
MODEL_DIR = "models/minilm"
HF = "https://huggingface.co/Xenova/all-MiniLM-L6-v2/resolve/main/"
MODEL_FILE, TOKENIZER_FILE = "model_quantized.onnx", "tokenizer.json"
MODEL_URLS = {MODEL_FILE: HF + "onnx/model_quantized.onnx", TOKENIZER_FILE: HF + "tokenizer.json"}
# Optional: paste the SHA-256 that the first run prints for the model file, and later runs
# will refuse a file that doesn't match (protects against the upstream file changing).
MODEL_SHA256 = ""
MODEL_NAME = "all-MiniLM-L6-v2 quantized onnx"
DIM = 384
MAX_TOKENS = 256        # longer text is cut off; title + 400 characters of summary stays well under
BATCH = 32
MAX_PER_RUN = 5000      # stories embedded per run; the rest wait for the next run
TITLE_CHARS, SUMMARY_CHARS = 300, 400


def story_text(i):
    summary = (i.get("summary") or "").strip()[:SUMMARY_CHARS]
    title = i["title"].strip()[:TITLE_CHARS]
    return f"{title}. {summary}" if summary else title


def day_of(ts):
    return dt.datetime.fromtimestamp(ts, TZ).date().isoformat()


# ---------------------------------------------------------------- the model
def ensure_model():
    os.makedirs(MODEL_DIR, exist_ok=True)
    for name, url in MODEL_URLS.items():
        path = os.path.join(MODEL_DIR, name)
        if not os.path.exists(path):
            print("Downloading", url, flush=True)
            req = urllib.request.Request(url, headers={"User-Agent": "BonnevilleBeaker/1.0"})
            with urllib.request.urlopen(req, timeout=300) as r, open(path + ".part", "wb") as f:
                shutil.copyfileobj(r, f)
            os.replace(path + ".part", path)
    digest = hashlib.sha256(open(os.path.join(MODEL_DIR, MODEL_FILE), "rb").read()).hexdigest()
    print("Model file sha256:", digest)
    if MODEL_SHA256 and digest != MODEL_SHA256:
        sys.exit("The model file does not match MODEL_SHA256. Delete models/minilm and check the source.")


class MiniLM:
    """Turns texts into unit-length 384-number vectors, the way transformers.js does
    (mean of the word-piece outputs, then scaled to length 1)."""

    def __init__(self):
        import onnxruntime as ort
        from tokenizers import Tokenizer
        ensure_model()
        self.tok = Tokenizer.from_file(os.path.join(MODEL_DIR, TOKENIZER_FILE))
        self.tok.enable_truncation(max_length=MAX_TOKENS)
        self.tok.enable_padding()
        self.sess = ort.InferenceSession(os.path.join(MODEL_DIR, MODEL_FILE), providers=["CPUExecutionProvider"])
        self.inputs = {i.name for i in self.sess.get_inputs()}
        self.truncated = 0

    def __call__(self, texts):
        enc = self.tok.encode_batch(texts)
        self.truncated += sum(bool(e.overflowing) for e in enc)
        feed = {"input_ids": np.array([e.ids for e in enc], dtype=np.int64),
                "attention_mask": np.array([e.attention_mask for e in enc], dtype=np.int64),
                "token_type_ids": np.array([e.type_ids for e in enc], dtype=np.int64)}
        hidden = self.sess.run(None, {k: v for k, v in feed.items() if k in self.inputs})[0]
        mask = feed["attention_mask"][:, :, None].astype(np.float32)
        pooled = (hidden * mask).sum(axis=1) / np.maximum(mask.sum(axis=1), 1e-9)
        return pooled / np.maximum(np.linalg.norm(pooled, axis=1, keepdims=True), 1e-9)


# The model card for Xenova/all-MiniLM-L6-v2 prints the start of these two vectors (from the full-size
# model, so the quantized file is allowed a small difference)
REFERENCE = [("This is an example sentence", [0.04592696577310562, 0.07328180968761444, 0.05400655046105385]),
             ("Each sentence is converted", [0.08188057690858841, 0.10760223120450974, -0.013241755776107311])]


def selftest(embed):
    ok = True
    vecs = embed([t for t, _ in REFERENCE])
    for (text, want), got in zip(REFERENCE, vecs):
        diff = max(abs(float(g) - w) for g, w in zip(got[:3], want))
        print(f"{text!r}: first numbers {[round(float(x), 4) for x in got[:3]]}  expected about "
              f"{[round(w, 4) for w in want]}  ->  {'OK' if diff < 0.03 else 'MISMATCH'}")
        ok &= diff < 0.03
    print("length of each vector:", vecs.shape[1], "(expected", DIM, ")")
    ok &= vecs.shape[1] == DIM
    print("SELFTEST", "PASSED" if ok else "FAILED")
    return ok


# ---------------------------------------------------------------- reading and writing files
def load_json(path, default):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except FileNotFoundError:
        return default


def write_atomic(path, data, binary=False):
    with open(path + ".tmp", "wb" if binary else "w", **({} if binary else {"encoding": "utf-8"})) as f:
        f.write(data)
    os.replace(path + ".tmp", path)


def read_day(day):
    """(rows, vectors) already saved for one day; ([], empty) if none."""
    meta = load_json(os.path.join(OUT, day + ".json"), None)
    if meta is None:
        return [], np.zeros((0, DIM), dtype=np.float32)
    raw = np.fromfile(os.path.join(OUT, day + ".bin"), dtype="<f2").astype(np.float32).reshape(-1, DIM)
    if len(raw) != len(meta):
        sys.exit(f"vectors/{day}: {len(meta)} stories but {len(raw)} vectors; fix or run --rebuild")
    return meta, raw


def save_day(day, rows, vecs):
    write_atomic(os.path.join(OUT, day + ".json"), json.dumps(rows, ensure_ascii=False, separators=(",", ":")))
    write_atomic(os.path.join(OUT, day + ".bin"), np.asarray(vecs, dtype="<f2").tobytes(), binary=True)


# ---------------------------------------------------------------- main
def run(embed, now=None):
    now = now or dt.datetime.now(TZ)
    today = now.date().isoformat()
    os.makedirs(OUT, exist_ok=True)
    index = load_json(os.path.join(OUT, "index.json"), {"model": MODEL_NAME, "dim": DIM, "dtype": "float16", "days": {}})
    if index.get("model") != MODEL_NAME or index.get("dim") != DIM:
        sys.exit("vectors/ was made with a different model. Run with --rebuild to start over.")

    items, seen = [], set()
    for name in ("archive.json", "news.json"):
        for i in load_json(name, {"items": []}).get("items", []):
            if i.get("link") and i.get("title") and i["link"] not in seen and day_of(i["time"]) < today:
                seen.add(i["link"])
                items.append(i)
    have = set()
    for day in index["days"]:
        have |= {r["l"] for r in load_json(os.path.join(OUT, day + ".json"), [])}
    todo = sorted((i for i in items if i["link"] not in have), key=lambda i: -i["time"])
    print(f"{len(items)} finished-day stories, {len(have)} already embedded, {len(todo)} new")
    todo = todo[:MAX_PER_RUN]
    if not todo:
        if "check" not in index and index["days"]:
            ref = embed([t for t, _ in REFERENCE])
            index["check"] = [{"text": t, "v": [round(float(x), 5) for x in v]} for (t, _), v in zip(REFERENCE, ref)]
            write_atomic(os.path.join(OUT, "index.json"), json.dumps(index, separators=(",", ":")))
        return 0

    start = time.monotonic()
    vecs = []
    for s in range(0, len(todo), BATCH):
        vecs.append(embed([story_text(i) for i in todo[s:s + BATCH]]))
        if (s // BATCH) % 10 == 0:
            print(f"  embedded {min(s + BATCH, len(todo))}/{len(todo)}", flush=True)
    vecs = np.vstack(vecs)
    print(f"embedded {len(todo)} stories in {time.monotonic() - start:.0f}s")

    by_day = collections.defaultdict(list)
    for i, v in zip(todo, vecs):
        by_day[day_of(i["time"])].append((i, v))
    for day, pairs in sorted(by_day.items()):
        rows, old = read_day(day)           # keep what this day already holds (late stories are added to it)
        rows = rows + [{"l": i["link"], "t": i["title"], "d": i["time"], "s": i.get("source", ""),
                        "f": i.get("field", "")} for i, _ in pairs]
        mat = np.vstack([old] + [v[None, :] for _, v in pairs]) if len(old) else np.vstack([v for _, v in pairs])
        order = sorted(range(len(rows)), key=lambda k: rows[k]["d"])
        save_day(day, [rows[k] for k in order], mat[order])
        index["days"][day] = {"n": len(rows)}
    index["days"] = dict(sorted(index["days"].items()))
    index["updated"] = int(now.timestamp())
    # Python's own vectors for two fixed sentences. The Analytics page embeds the same sentences in the
    # browser and compares, so a mismatch between browser model and this script is caught immediately.
    ref = embed([t for t, _ in REFERENCE])
    index["check"] = [{"text": t, "v": [round(float(x), 5) for x in v]} for (t, _), v in zip(REFERENCE, ref)]
    write_atomic(os.path.join(OUT, "index.json"), json.dumps(index, separators=(",", ":")))
    print(f"wrote {len(by_day)} day file(s); {sum(d['n'] for d in index['days'].values())} stories in total")
    return len(todo)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--selftest", action="store_true")
    ap.add_argument("--rebuild", action="store_true")
    args = ap.parse_args()
    if args.rebuild and os.path.isdir(OUT):
        shutil.rmtree(OUT)
    model = MiniLM()
    if args.selftest:
        sys.exit(0 if selftest(model) else 1)
    if not selftest(model):
        sys.exit("The model does not reproduce the reference vectors; not saving anything.")
    run(model)
    if model.truncated:
        print(model.truncated, "stories were longer than", MAX_TOKENS, "tokens and were cut off")


if __name__ == "__main__":
    main()
