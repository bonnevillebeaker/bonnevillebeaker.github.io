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
    python3 embed_stories.py --months     # only rebuild the monthly signature files (no model needed)

Monthly signatures, for the topic tracker's long-range chart (vectors/m/):
    index.json      each month's stories per day, plus a table turning a signature distance into closeness
    2026-12.sig     48 bytes per story: one bit per number, on (1) where the number is above zero.
                    Same story order as that month's day files, one after another.
A year of stories is only about 4 MB this way, so the browser can chart a topic over years. The closest
stories are then checked against the full day files before they are listed.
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

# ---- "Trending" example topics for the Analytics page (rebuilt once a day) ----
OLLAMA = os.environ.get("OLLAMA_URL", "http://localhost:11434")
OLLAMA_MODEL = os.environ.get("OLLAMA_MODEL", "qwen2.5:3b")
TREND_FILE = "trending.json"
TREND_BLOCKLIST = "trending_blocklist.txt"   # optional; one phrase per line to hide, or "old name => new name"
TREND_DAYS, TREND_RECENT = 14, 4             # look at 14 days; "recent" is the last 4
TREND_THRESHOLD = 0.55                       # similarity needed to join a topic (MiniLM scale; tune on real data)
TREND_MIN_STORIES, TREND_MIN_OUTLETS, TREND_MIN_RECENT = 5, 3, 3
TREND_CANDIDATES, TREND_SHOW = 14, 6         # clusters sent to the model for naming / chips kept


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
        # Truncation and padding are done by hand below: newer releases of the tokenizers library
        # removed enable_truncation, which stopped this step from Dec 15 on.
        for off in ("no_truncation", "no_padding"):
            try:
                getattr(self.tok, off)()
            except Exception:
                pass
        self.sep = self.tok.token_to_id("[SEP]")
        self.sess = ort.InferenceSession(os.path.join(MODEL_DIR, MODEL_FILE), providers=["CPUExecutionProvider"])
        self.inputs = {i.name for i in self.sess.get_inputs()}
        self.truncated = 0

    def __call__(self, texts):
        rows = []
        for e in self.tok.encode_batch(list(texts)):
            ids = list(e.ids)
            if len(ids) > MAX_TOKENS:                 # keep the start, end with [SEP] as the model expects
                self.truncated += 1
                ids = ids[:MAX_TOKENS - 1] + [self.sep]
            rows.append(ids)
        width = max(len(r) for r in rows)
        ids = np.zeros((len(rows), width), dtype=np.int64)
        mask = np.zeros((len(rows), width), dtype=np.int64)
        for i, r in enumerate(rows):
            ids[i, :len(r)] = r
            mask[i, :len(r)] = 1
        feed = {"input_ids": ids, "attention_mask": mask, "token_type_ids": np.zeros_like(ids)}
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


MAX_PRUNE_SHARE = 0.3   # never remove more than this share of all vectors in one run (a safety net)


def prune(index, valid):
    """Drop vectors of stories that are no longer in archive.json / news.json (for example, removed as not science)."""
    if not valid or not os.path.exists("archive.json"):
        return
    total = sum(d["n"] for d in index["days"].values())
    stale = {}
    for day in list(index["days"]):
        rows = load_json(os.path.join(OUT, day + ".json"), [])
        gone = [k for k, r in enumerate(rows) if r["l"] not in valid]
        if gone:
            stale[day] = (rows, gone)
    n_stale = sum(len(g) for _, g in stale.values())
    if not n_stale:
        return
    if total and n_stale > MAX_PRUNE_SHARE * total:
        print(f"Prune: {n_stale} of {total} vectors look stale, which is too many to remove at once; leaving them. "
              "Check that archive.json and news.json are complete.")
        return
    for day, (rows, gone) in stale.items():
        keep = [k for k in range(len(rows)) if k not in set(gone)]
        if keep:
            _, vecs = read_day(day)
            save_day(day, [rows[k] for k in keep], vecs[keep])
            index["days"][day]["n"] = len(keep)
        else:
            for ext in (".json", ".bin"):
                os.remove(os.path.join(OUT, day + ext))
            del index["days"][day]
    print(f"Prune: removed {n_stale} vectors of stories that are no longer in the news files")
    write_atomic(os.path.join(OUT, "index.json"), json.dumps(index, separators=(",", ":")))


# ---------------------------------------------------------------- main
def run(embed, now=None):
    now = now or dt.datetime.now(TZ)
    today = now.date().isoformat()
    os.makedirs(OUT, exist_ok=True)
    index = load_json(os.path.join(OUT, "index.json"), {"model": MODEL_NAME, "dim": DIM, "dtype": "float16", "days": {}})
    if index.get("model") != MODEL_NAME or index.get("dim") != DIM:
        sys.exit("vectors/ was made with a different model. Run with --rebuild to start over.")

    items, seen, valid = [], set(), set()
    for name in ("archive.json", "news.json"):
        for i in load_json(name, {"items": []}).get("items", []):
            if i.get("link"):
                valid.add(i["link"])
            if i.get("link") and i.get("title") and i["link"] not in seen and day_of(i["time"]) < today:
                seen.add(i["link"])
                items.append(i)
    prune(index, valid)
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


# ---------------------------------------------------------------- monthly signatures
SIG_DIR = os.path.join(OUT, "m")
SIG_BYTES = DIM // 8


def signatures(vecs):
    """One bit per number (1 where it is above zero), packed 8 to a byte, lowest bit first."""
    return np.packbits(vecs > 0, axis=1, bitorder="little")


def day_fingerprint(day):
    rows = load_json(os.path.join(OUT, day + ".json"), [])
    return hashlib.sha1("\n".join(r["l"] for r in rows).encode()).hexdigest()[:12], len(rows)


def calibrate(sample):
    """Average closeness of two stories for each signature distance (0 to 384 differing bits).

    The browser uses it to turn the distance between a topic and a story into an estimated closeness."""
    rng = np.random.default_rng(0)
    n = len(sample)
    if n < 200:
        return None
    sig = signatures(sample)
    a, b = rng.integers(0, n, 300000), rng.integers(0, n, 300000)
    keep = a != b
    a, b = a[keep], b[keep]
    dist = np.unpackbits(sig[a] ^ sig[b], axis=1).sum(1)
    cos = (sample[a] * sample[b]).sum(1)
    total, count = np.zeros(DIM + 1), np.zeros(DIM + 1)
    np.add.at(total, dist, cos)
    np.add.at(count, dist, 1)
    guess = np.cos(np.pi * np.arange(DIM + 1) / DIM)       # used where there are too few pairs to measure
    w = np.minimum(count / 50.0, 1.0)
    table = w * np.where(count > 0, total / np.maximum(count, 1), 0) + (1 - w) * guess
    # Closeness can only fall as more bits differ: pool any neighbours that break that rule
    out = []
    vals2, wts2, lens = [], [], []
    for v, c in zip(table, np.maximum(count, 1)):
        vals2.append(float(v)); wts2.append(float(c)); lens.append(1)
        while len(vals2) > 1 and vals2[-2] < vals2[-1]:
            c2 = wts2[-2] + wts2[-1]
            vals2[-2:] = [(vals2[-2] * wts2[-2] + vals2[-1] * wts2[-1]) / c2]
            wts2[-2:] = [c2]
            lens[-2:] = [lens[-2] + lens[-1]]
    for v, k in zip(vals2, lens):
        out += [round(v, 4)] * k
    return out


def build_months():
    """Rewrites the signature file of every month whose stories changed, and the index."""
    index = load_json(os.path.join(OUT, "index.json"), None)
    if not index or not index.get("days"):
        return
    os.makedirs(SIG_DIR, exist_ok=True)
    path = os.path.join(SIG_DIR, "index.json")
    old = load_json(path, {})
    if old.get("bits") != DIM or old.get("model") != index.get("model"):
        old = {}
    months = collections.defaultdict(list)
    for day in sorted(index["days"]):
        months[day[:7]].append(day)
    out = {"model": index.get("model"), "bits": DIM, "months": {}}
    changed = 0
    for month, days in sorted(months.items()):
        prints = {d: day_fingerprint(d) for d in days}
        before = (old.get("months") or {}).get(month)
        file = os.path.join(SIG_DIR, month + ".sig")
        if before and before.get("prints") == {d: p for d, (p, _) in prints.items()} and os.path.exists(file):
            out["months"][month] = before
            continue
        rows, vecs, counts = [], [], {}
        for d in days:
            r, v = read_day(d)
            if len(r) != len(v):
                v = np.zeros((0, DIM), dtype=np.float32)
                r = []
            rows += r
            vecs.append(v)
            counts[d] = len(r)
        mat = np.vstack(vecs) if vecs else np.zeros((0, DIM), dtype=np.float32)
        write_atomic(file, signatures(mat).tobytes(), binary=True)
        out["months"][month] = {"n": len(rows), "days": counts, "prints": {d: p for d, (p, _) in prints.items()}}
        changed += 1
    for month in set((old.get("months") or {})) - set(out["months"]):
        try:
            os.remove(os.path.join(SIG_DIR, month + ".sig"))
        except FileNotFoundError:
            pass
    # The closeness table, measured on up to 4,000 recent stories (refreshed when anything changed)
    if changed or not old.get("cos"):
        sample = []
        for day in sorted(index["days"])[-60:]:
            sample.append(read_day(day)[1])
        sample = np.vstack(sample) if sample else np.zeros((0, DIM), dtype=np.float32)
        if len(sample) > 4000:
            sample = sample[np.random.default_rng(1).choice(len(sample), 4000, replace=False)]
        out["cos"] = calibrate(sample) or old.get("cos")
    else:
        out["cos"] = old["cos"]
    if not out.get("cos"):
        out["cos"] = [round(float(np.cos(np.pi * h / DIM)), 4) for h in range(DIM + 1)]
    write_atomic(path, json.dumps(out, separators=(",", ":")))
    print(f"Monthly signatures: {changed} month(s) rewritten, "
          f"{sum(m['n'] for m in out['months'].values())} stories in {len(out['months'])} month(s)")


# ---------------------------------------------------------------- trending topics
def group(X, threshold, rounds=2):
    """Group unit vectors by cosine similarity (each story joins the nearest topic, or starts one)."""
    n = len(X)
    cents, sums = [], []
    labels = np.empty(n, dtype=int)
    for i in range(n):
        if cents:
            sims = np.array(cents) @ X[i]
            j = int(sims.argmax())
            if sims[j] >= threshold:
                labels[i] = j
                sums[j] += X[i]
                cents[j] = sums[j] / max(float(np.linalg.norm(sums[j])), 1e-9)
                continue
        labels[i] = len(cents)
        sums.append(X[i].copy())
        cents.append(X[i].copy())
    for _ in range(rounds):                  # re-centre and re-assign once or twice
        k = int(labels.max()) + 1
        C = np.zeros((k, X.shape[1]), dtype=np.float32)
        np.add.at(C, labels, X)
        C /= np.maximum(np.linalg.norm(C, axis=1, keepdims=True), 1e-9)
        S = X @ C.T
        best = S.argmax(axis=1)
        ok = S[np.arange(n), best] >= threshold
        labels = np.where(ok, best, k + np.arange(n))
        _, labels = np.unique(labels, return_inverse=True)
    return labels


def name_topic(titles):
    """Ask the local model for a science concept that fits the headlines, or say it isn't science."""
    body = {"model": OLLAMA_MODEL, "stream": False, "options": {"temperature": 0},
            "format": {"type": "object", "required": ["is_science", "concept"],
                       "properties": {"is_science": {"type": "boolean"}, "concept": {"type": "string"}}},
            "messages": [
                {"role": "system", "content":
                 "You label clusters of science news headlines. Give the specific scientific concept, field, technology, "
                 "organism, disease or natural phenomenon that the headlines share, as a noun phrase of 2 to 4 words, "
                 "for example 'Early galaxies', 'GLP-1 drugs' or 'Sodium-ion batteries'. Do NOT name people, companies, "
                 "news outlets, places, politicians, laws, events or products unless that is the science itself. "
                 "If the headlines are not mainly about science or research (politics, business, jobs, entertainment, "
                 "roundups, corrections, press releases), set is_science to false."},
                {"role": "user", "content": "Headlines:\n" + "\n".join("- " + t[:140] for t in titles)}]}
    req = urllib.request.Request(OLLAMA + "/api/chat", data=json.dumps(body).encode(),
                                 headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=120) as r:
        out = json.loads(json.load(r)["message"]["content"])
    name = " ".join(str(out.get("concept", "")).split()).strip(" .\"'")
    return bool(out.get("is_science")) and 3 <= len(name) <= 40, name


def read_blocklist():
    block, rename = [], {}
    try:
        for line in open(TREND_BLOCKLIST, encoding="utf-8"):
            line = line.strip()
            if not line or line.startswith("#"):
                continue
            if "=>" in line:
                a, b = (x.strip() for x in line.split("=>", 1))
                rename[a.lower()] = b
            else:
                block.append(line.lower())
    except FileNotFoundError:
        pass
    return block, rename


def build_trending(now, namer=name_topic, threshold=TREND_THRESHOLD, force=False):
    """Pick topics that are growing and covered by several outlets; name them as science concepts."""
    today = now.date().isoformat()
    path = os.path.join(OUT, TREND_FILE)
    if not force and load_json(path, {}).get("date") == today:
        return
    index = load_json(os.path.join(OUT, "index.json"), {"days": {}})
    days = sorted(index["days"])[-TREND_DAYS:]
    rows, mats = [], []
    for d in days:
        r, v = read_day(d)
        rows += [dict(x, _day=d) for x in r]
        mats.append(v)
    if len(rows) < 30:
        print("Trending: not enough stories yet")
        return
    X = np.vstack(mats)
    X = X / np.maximum(np.linalg.norm(X, axis=1, keepdims=True), 1e-9)
    labels = group(X, threshold)
    last = dt.date.fromisoformat(days[-1])
    span = max((last - dt.date.fromisoformat(days[0])).days + 1, 1)
    cands = []
    for c in np.unique(labels):
        idx = np.where(labels == c)[0]
        if len(idx) < TREND_MIN_STORIES:
            continue
        outlets = {rows[i]["s"] for i in idx if rows[i]["s"]}
        recent = sum((last - dt.date.fromisoformat(rows[i]["_day"])).days < TREND_RECENT for i in idx)
        if len(outlets) < TREND_MIN_OUTLETS or recent < TREND_MIN_RECENT:
            continue
        before_days = max(span - TREND_RECENT, 0)
        growth = (recent / TREND_RECENT) / ((len(idx) - recent) / before_days + 0.3 if before_days else 0.3)
        center = X[idx].sum(axis=0)
        center /= max(float(np.linalg.norm(center)), 1e-9)
        near = idx[np.argsort(-(X[idx] @ center))][:6]
        cands.append({"rank": recent * min(growth, 4.0), "stories": len(idx), "outlets": len(outlets),
                      "titles": [rows[i]["t"] for i in near]})
    cands.sort(key=lambda c: -c["rank"])
    print(f"Trending: {len(cands)} candidate topics")
    block, rename = read_blocklist()
    topics, seen = [], set()
    for c in cands[:TREND_CANDIDATES]:
        try:
            ok, name = namer(c["titles"])
        except Exception as e:
            print("Trending: naming failed, keeping the previous list:", repr(e)[:120])
            return
        name = rename.get(name.lower(), name)
        if not ok or any(b in name.lower() for b in block) or name.lower() in seen:
            print("  skipped:", name or c["titles"][0][:60])
            continue
        seen.add(name.lower())
        topics.append({"name": name, "stories": c["stories"], "outlets": c["outlets"]})
        if len(topics) >= TREND_SHOW:
            break
    write_atomic(path, json.dumps({"date": today, "topics": topics}, ensure_ascii=False, separators=(",", ":")))
    print("Trending topics:", [t["name"] for t in topics])


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--selftest", action="store_true")
    ap.add_argument("--rebuild", action="store_true")
    ap.add_argument("--trending", action="store_true", help="rebuild the trending topics now, even if done today")
    ap.add_argument("--months", action="store_true", help="only rebuild the monthly signature files")
    args = ap.parse_args()
    if args.months:
        return build_months()
    if args.rebuild and os.path.isdir(OUT):
        shutil.rmtree(OUT)
    model = MiniLM()
    if args.selftest:
        sys.exit(0 if selftest(model) else 1)
    if not selftest(model):
        sys.exit("The model does not reproduce the reference vectors; not saving anything.")
    run(model)
    build_months()
    try:
        build_trending(dt.datetime.now(TZ), force=args.trending)
    except Exception as e:                     # trending is optional; never let it break the vectors
        print("Trending topics skipped:", repr(e)[:160])
    if model.truncated:
        print(model.truncated, "stories were longer than", MAX_TOKENS, "tokens and were cut off")


if __name__ == "__main__":
    main()
