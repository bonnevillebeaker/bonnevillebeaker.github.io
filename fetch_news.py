"""Collect today's stories, with the publishers' own summaries, write news.json."""
import datetime as dt, html, json, os, re, urllib.error, urllib.request, xml.etree.ElementTree as ET
from email.utils import parsedate_to_datetime
from zoneinfo import ZoneInfo

# To add a source, copy a line. Check its feed terms first.
#   filter: skip stories with bad words    track: count clicks on this page
SOURCES = [
    {"name": "Phys.org", "url": "https://phys.org/rss-feed/", "filter": True, "track": True},
    {"name": "Medical Xpress", "url": "https://medicalxpress.com/rss-feed/", "filter": True, "track": True},
    {"name": "Tech Xplore", "url": "https://techxplore.com/rss-feed/", "filter": True, "track": True},
    {"name": "NASA", "url": "https://www.nasa.gov/news-release/feed/", "filter": True, "track": True},
]
TZ = ZoneInfo("America/Denver")
# Whole words only. Add or remove words as you like.
BAD = re.compile(r"\b(fuck\w*|shit\w*|bitch\w*|asshole\w*|bastard\w*|damn\w*|crap|piss\w*|cunt\w*)\b", re.I)

# Science fields for the News filter. Keep this list the same as FIELDS in script.js.
FIELDS = ["Space & Astronomy", "Physics", "Chemistry", "Biology", "Health & Medicine",
          "Earth & Environment", "Technology & Engineering", "Social Sciences", "Other"]
# A small model from GitHub Models, free with the workflow's own token (no API key).
MODEL = "openai/gpt-4.1-mini"
BATCH, MAX_BATCHES = 25, 4  # up to 100 stories tagged per run, to stay inside the free limits

def classify(stories):
    """Ask the model for one field per story, using only the summaries."""
    lines = "\n".join(f"{n}. {s['summary'][:400]}" for n, s in enumerate(stories, 1))
    body = {"model": MODEL, "temperature": 0, "messages": [
        {"role": "system", "content":
            "You sort science news summaries into fields. For each numbered summary, choose exactly "
            "one field from this list: " + "; ".join(FIELDS) + ". Reply with only a JSON object "
            'mapping each number to its field, like {"1": "Physics", "2": "Biology"}.'},
        {"role": "user", "content": lines}]}
    req = urllib.request.Request("https://models.github.ai/inference/chat/completions",
                                 data=json.dumps(body).encode(),
                                 headers={"Authorization": f"Bearer {os.environ['GITHUB_TOKEN']}",
                                          "Content-Type": "application/json",
                                          "Accept": "application/vnd.github+json",
                                          "X-GitHub-Api-Version": "2022-11-28",
                                          "User-Agent": "BonnevilleBeaker/1.0"})
    with urllib.request.urlopen(req, timeout=60) as r:
        raw = r.read().decode("utf-8", errors="replace")
        info = f"HTTP {r.status}, {r.headers.get('Content-Type')}, {r.geturl()}"
    try:
        text = (json.loads(raw)["choices"][0]["message"]["content"] or "").strip()
    except Exception:
        raise ValueError(f"Unexpected API reply ({info}): " + raw[:500])
    m = re.search(r"\{.*\}", text, re.S)  # pull the JSON object out of any extra text or code fences
    if not m:
        raise ValueError("Model reply had no JSON: " + repr(text[:500]))
    answers = json.loads(m.group(0))
    for n, s in enumerate(stories, 1):
        f = answers.get(str(n))
        if f in FIELDS:
            s["field"] = f  # anything else stays untagged and is tried again next run

def tag_untagged(items):
    if not os.environ.get("GITHUB_TOKEN"):
        print("No GITHUB_TOKEN, so no field tags this run")
        return
    todo = sorted((i for i in items if "field" not in i), key=lambda i: -i["time"])  # newest first
    print(len(todo), "stories to tag")
    for k in range(0, min(len(todo), BATCH * MAX_BATCHES), BATCH):
        try:
            classify(todo[k:k + BATCH])
        except urllib.error.HTTPError as e:
            # The response body says why (rate limit, no access to GitHub Models, etc.)
            print("Tagging failed, will retry next run:", e, e.read().decode(errors="replace")[:500])
            break
        except Exception as e:
            print("Tagging failed, will retry next run:", repr(e))
            break
    print(sum("field" not in i for i in items), "stories still untagged")

def thumb(entry):
    el = entry.find("{http://search.yahoo.com/mrss/}thumbnail")
    url = el.get("url", "") if el is not None else ""
    return url if url.startswith("https://") else ""

def day(ts):
    return dt.datetime.fromtimestamp(ts, TZ).date().isoformat()

def read_feed(url):
    req = urllib.request.Request(url, headers={"User-Agent": "BonnevilleBeaker/1.0"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return ET.fromstring(r.read()).findall(".//item")

def main():
    today = dt.datetime.now(TZ).date().isoformat()
    def load(name, default):
        try:
            with open(name, encoding="utf-8") as f:
                return json.load(f)
        except FileNotFoundError:
            return default  # a damaged file stops the run instead of being overwritten
    data = load("news.json", {"date": today, "items": [], "rejected": []})
    archive = load("archive.json", {"items": []})
    archived = {i["link"] for i in archive["items"]}
    if data["date"] != today:
        archive["items"] += [i for i in data["items"] if i["link"] not in archived]
        archived |= {i["link"] for i in data["items"]}
        data = {"date": today, "items": [], "rejected": []}
    names = {s["name"] for s in SOURCES}
    data["items"] = [i for i in data["items"] if i["source"] in names]
    seen = {i["link"] for i in data["items"]} | set(data["rejected"]) | archived
    for cfg in SOURCES:
        source, url = cfg["name"], cfg["url"]
        try:
            entries = read_feed(url)
        except Exception as e:
            print(f"{source} failed: {e}")
            continue
        images = {(e.findtext("link") or "").strip(): thumb(e) for e in entries}
        for i in data["items"] + archive["items"]:  # fill in stories saved earlier
            if images.get(i["link"]):
                i["image"] = images[i["link"]]
        for e in entries:
            title = (e.findtext("title") or "").strip()
            link = (e.findtext("link") or "").strip()
            blurb = html.unescape(re.sub(r"<[^>]+>", " ", e.findtext("description") or "")).strip()
            if not (title and blurb and link.startswith("https://")) or link in seen:
                continue
            ts = int(parsedate_to_datetime(e.findtext("pubDate")).timestamp())
            seen.add(link)
            if not cfg["filter"] or not BAD.search(f"{title} {blurb}"):
                (data if day(ts) == today else archive)["items"].append({"source": source, "title": title, "link": link,
                                      "time": ts, "summary": blurb, "track": cfg["track"], "image": thumb(e)})
            elif day(ts) == today:
                data["rejected"].append(link)
    tag_untagged(data["items"] + archive["items"])
    print(len(data["items"]), "stories,", len(data["rejected"]), "skipped")
    with open("news.json", "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
    with open("archive.json", "w", encoding="utf-8") as f:
        json.dump(archive, f, ensure_ascii=False, indent=1)

if __name__ == "__main__":
    main()
