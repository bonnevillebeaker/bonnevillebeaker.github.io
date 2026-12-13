"""Prototype: find topics by clustering story "meaning vectors" (embeddings).

Run it next to news.json / archive.json on a machine where Ollama is running:

    ollama pull nomic-embed-text
    pip install numpy
    python3 cluster_prototype.py                  # last 30 days, default settings
    python3 cluster_prototype.py --name           # also ask the text model to name each topic
    python3 cluster_prototype.py --threshold 0.72 # looser topics (fewer, bigger clusters)

It prints a report and saves the same text to clusters_report.txt.
Vectors are cached in embeddings_cache.npz, so a second run only embeds new stories.
Nothing in news.json / archive.json is changed.
"""
import argparse, collections, datetime as dt, json, os, sys, time, urllib.request
import numpy as np

OLLAMA = os.environ.get("OLLAMA_URL", "http://localhost:11434")
EMBED_MODEL = os.environ.get("EMBED_MODEL", "nomic-embed-text")
TEXT_MODEL = os.environ.get("OLLAMA_MODEL", "qwen2.5:3b")
CACHE = "embeddings_cache.npz"
BATCH = 32


def load_items(days):
    seen, items = set(), []
    cutoff = time.time() - days * 86400
    for name in ("archive.json", "news.json"):
        try:
            with open(name, encoding="utf-8") as f:
                data = json.load(f)
        except FileNotFoundError:
            continue
        for i in data.get("items", []):
            if i["link"] not in seen and i["time"] >= cutoff and i.get("title"):
                seen.add(i["link"])
                items.append(i)
    items.sort(key=lambda i: i["time"])
    return items


def story_text(i):
    # nomic-embed-text wants a task prefix; "clustering:" is the one for grouping by topic
    return f"clustering: {i['title']}. {(i.get('summary') or '')[:400]}"


def post(path, body, timeout=300):
    req = urllib.request.Request(OLLAMA + path, data=json.dumps(body).encode(),
                                 headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.load(r)


def embed_texts(texts):
    return np.array(post("/api/embed", {"model": EMBED_MODEL, "input": texts})["embeddings"], dtype=np.float32)


def get_vectors(items, embed=embed_texts):
    """One unit-length vector per item, using the cache where possible."""
    cached = {}
    if os.path.exists(CACHE):
        z = np.load(CACHE, allow_pickle=False)
        if str(z["model"]) == EMBED_MODEL:
            cached = dict(zip(z["links"].tolist(), z["vecs"].astype(np.float32)))
    todo = [i for i in items if i["link"] not in cached]
    print(f"{len(items)} stories, {len(items) - len(todo)} already embedded, {len(todo)} to embed", flush=True)
    for s in range(0, len(todo), BATCH):
        chunk = todo[s:s + BATCH]
        vecs = embed([story_text(i) for i in chunk])
        for i, v in zip(chunk, vecs):
            cached[i["link"]] = v
        print(f"  embedded {min(s + BATCH, len(todo))}/{len(todo)}", flush=True)
    if todo:
        links = list(cached)
        np.savez_compressed(CACHE, model=EMBED_MODEL, links=np.array(links),
                            vecs=np.array([cached[k] for k in links], dtype=np.float16))
    X = np.array([cached[i["link"]] for i in items], dtype=np.float32)
    return X / np.maximum(np.linalg.norm(X, axis=1, keepdims=True), 1e-9)


def unit(v):
    return v / max(float(np.linalg.norm(v)), 1e-9)


def centers(X, labels):
    """Unit-length center of each topic (the average direction of its stories)."""
    k = int(labels.max()) + 1
    sums = np.zeros((k, X.shape[1]), dtype=np.float32)
    np.add.at(sums, labels, X)
    return sums / np.maximum(np.linalg.norm(sums, axis=1, keepdims=True), 1e-9)


def cluster(X, threshold, merge, rounds=3):
    """Group unit vectors by cosine similarity. Returns one label per row (a topic number)."""
    n = len(X)
    cents, sums = [], []
    labels = np.full(n, -1)
    for i in range(n):                      # pass 1: each story joins the nearest topic, or starts one
        if cents:
            sims = np.array(cents) @ X[i]
            j = int(np.argmax(sims))
            if sims[j] >= threshold:
                labels[i] = j
                sums[j] += X[i]
                cents[j] = unit(sums[j])
                continue
        labels[i] = len(cents)
        sums.append(X[i].copy())
        cents.append(X[i].copy())
    for _ in range(rounds):                 # pass 2: re-center and re-assign, like one k-means step
        C = centers(X, labels)
        S = X @ C.T
        best = S.argmax(axis=1)
        ok = S[np.arange(n), best] >= threshold
        labels = np.where(ok, best, -1)
        labels[~ok] = np.arange(int((~ok).sum())) + int(best.max()) + 1   # leftovers start their own topic
        _, labels = np.unique(labels, return_inverse=True)
    C = centers(X, labels)                  # pass 3: merge topics whose centers are nearly identical
    k = len(C)
    parent = list(range(k))
    def find(a):
        while parent[a] != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a
    for a, b in np.argwhere(np.triu(C @ C.T >= merge, 1)):
        parent[find(int(b))] = find(int(a))
    labels = np.array([find(int(l)) for l in labels])
    _, labels = np.unique(labels, return_inverse=True)
    return labels


def name_cluster(titles):
    body = {"model": TEXT_MODEL, "stream": False, "options": {"temperature": 0},
            "format": {"type": "object", "required": ["name"], "properties": {"name": {"type": "string"}}},
            "messages": [
                {"role": "system", "content": "You name topics in science news. Reply with a specific topic name of 2 to 5 words "
                 "that fits all the headlines (for example 'Early galaxies' or 'GLP-1 weight-loss drugs')."},
                {"role": "user", "content": "Headlines:\n" + "\n".join("- " + t for t in titles)}]}
    return json.loads(post("/api/chat", body, timeout=120)["message"]["content"])["name"].strip()


def report(items, X, labels, args, namer=None):
    out = []
    P = out.append
    n = len(items)
    # How similar is each story to its single closest neighbour? Helps pick --threshold.
    if n > 1:
        nn = np.empty(n, dtype=np.float32)
        for st in range(0, n, 1000):          # in chunks, so a big archive doesn't need a huge matrix
            S = X[st:st + 1000] @ X.T
            S[np.arange(S.shape[0]), np.arange(st, st + S.shape[0])] = -1
            nn[st:st + 1000] = S.max(axis=1)
        pc = np.percentile(nn, [10, 25, 50, 75, 90])
        P("Closest-neighbour similarity: 10%% %.2f  25%% %.2f  median %.2f  75%% %.2f  90%% %.2f" % tuple(pc))
        P("  (stories whose nearest neighbour is above your --threshold can form topics)")
    sizes = collections.Counter(labels.tolist())
    big = [c for c, s in sizes.items() if s >= args.min_size]
    big.sort(key=lambda c: -sizes[c])
    in_big = sum(sizes[c] for c in big)
    P(f"{n} stories -> {len(sizes)} groups; {len(big)} topics with at least {args.min_size} stories "
      f"covering {in_big} stories ({round(100 * in_big / max(n, 1))}%); the rest are one-offs")
    P(f"settings: threshold={args.threshold} merge={args.merge} min-size={args.min_size} days={args.days}")
    P("")
    today = dt.datetime.now().timestamp()
    for rank, c in enumerate(big[:args.top], 1):
        idx = np.where(labels == c)[0]
        center = unit(X[idx].sum(axis=0))
        near = idx[np.argsort(-(X[idx] @ center))]
        titles = [items[j]["title"] for j in near[:6]]
        title = namer(titles) if namer else titles[0]
        outlets = {items[j]["source"] for j in idx}
        fields = collections.Counter(items[j].get("field", "?") for j in idx).most_common(2)
        weeks = [0, 0, 0, 0]                 # stories per week, oldest -> newest (last 4 weeks)
        for j in idx:
            w = int((today - items[j]["time"]) // (7 * 86400))
            if w < 4:
                weeks[3 - w] += 1
        P(f"{rank}. {title}")
        P(f"   {len(idx)} stories, {len(outlets)} outlets, fields: " +
          ", ".join(f"{f} ({k})" for f, k in fields) + f", per week (oldest to newest): {weeks}")
        for t in titles[:5]:
            P("     - " + t[:110])
        P("")
    return "\n".join(out)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--days", type=int, default=30)
    ap.add_argument("--threshold", type=float, default=0.75, help="similarity needed to join a topic (higher = tighter)")
    ap.add_argument("--merge", type=float, default=0.90, help="topics whose centers are this similar get merged")
    ap.add_argument("--min-size", type=int, default=4)
    ap.add_argument("--top", type=int, default=25, help="how many topics to print")
    ap.add_argument("--limit", type=int, default=0, help="only use the newest N stories (for a quick test)")
    ap.add_argument("--name", action="store_true", help="ask the text model to name each topic")
    args = ap.parse_args()

    items = load_items(args.days)
    if args.limit:
        items = items[-args.limit:]
    if len(items) < 10:
        sys.exit("Not enough stories found. Run this in the folder with news.json and archive.json.")
    X = get_vectors(items)
    labels = cluster(X, args.threshold, args.merge)
    namer = None
    if args.name:
        def namer(titles):
            try:
                return name_cluster(titles)
            except Exception as e:
                return titles[0] + "  (naming failed: %r)" % (e,)
    text = report(items, X, labels, args, namer)
    print("\n" + text)
    with open("clusters_report.txt", "w", encoding="utf-8") as f:
        f.write(text + "\n")
    print("Saved clusters_report.txt")


if __name__ == "__main__":
    main()
