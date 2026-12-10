"""Collect today's stories, with the publishers' own summaries, write news.json."""
import datetime as dt, html, json, os, re, time, urllib.request, xml.etree.ElementTree as ET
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
# A small open model run on the workflow's own runner with Ollama (see .github/workflows/news.yml).
# No account, API key or rate limit. Change OLLAMA_MODEL here and in news.yml together.
OLLAMA = "http://localhost:11434"
OLLAMA_MODEL = "qwen2.5:1.5b"
MAX_TAGS_PER_RUN = 100       # the rest wait for the next run
TIME_BUDGET = 20 * 60        # seconds spent tagging per run, so a slow runner never hangs the job

# If the model isn't available, tag by keywords so the tags still appear. Those stories are marked
# "field_by": "keywords" and the model gets another go at them on later runs.
USE_KEYWORD_FALLBACK = True
KEYWORDS = {
    "Space & Astronomy": ["astronom", "galax", "telescope", "planet", "mars", "lunar", "moon", "asteroid",
                          "comet", "exoplanet", "spacecraft", "rocket", "satellite", "black hole", "stars",
                          "stellar", "cosmic", "universe", "orbit", "webb", "hubble", "astronaut", "solar system",
                          "supernova", "nebula", "launch"],
    "Physics": ["physic", "quantum", "particle", "photon", "laser", "magnet", "superconduct", "electron",
                "atom", "gravity", "relativity", "optic", "plasma", "neutrino", "semiconductor"],
    "Chemistry": ["chemi", "molecul", "catalys", "polymer", "compound", "reaction", "synthes", "acid",
                  "crystal", "battery", "electrolyte", "nanoparticle"],
    "Biology": ["species", "gene", "genom", "cell", "evolution", "protein", "bacteria", "virus", "dna", "rna",
                "animal", "plant", "fossil", "ecosystem", "organism", "mice", "insect", "bird", "fish"],
    "Health & Medicine": ["patient", "cancer", "disease", "clinical", "therapy", "drug", "vaccine", "medical",
                          "health", "brain", "heart", "diabet", "surgery", "symptom", "treatment", "hospital",
                          "infection", "mental"],
    "Earth & Environment": ["climate", "ocean", "earthquake", "volcan", "glacier", "ice sheet", "carbon",
                            "atmospher", "ecolog", "forest", "wildfire", "drought", "sea level", "pollution",
                            "geolog", "weather", "river", "soil", "emission"],
    "Technology & Engineering": ["robot", "algorithm", "software", "artificial intelligence", "machine learning",
                                 "computer", "sensor", "engineer", "device", "chip", "wireless", "autonomous",
                                 "3d print", "network", "ai "],
    "Social Sciences": ["social", "psycholog", "econom", "societ", "survey", "children", "education", "behavior",
                        "behaviour", "politic", "culture", "language", "workers", "students", "poverty",
                        "archaeolog", "human"],
}

def keyword_field(s):
    text = f"{s['title']} {s['summary']}".lower()
    best, best_n = "Other", 0
    for field, words in KEYWORDS.items():
        n = sum(w in text for w in words)
        if field == "Space & Astronomy" and s.get("source") == "NASA":
            n += 2
        if n > best_n:
            best, best_n = field, n
    return best

def ollama_up():
    try:
        with urllib.request.urlopen(OLLAMA + "/api/tags", timeout=5) as r:
            return r.status == 200
    except Exception:
        return False

def classify_one(s):
    """Ask the local model for one field. Its answer is forced to be one of FIELDS."""
    body = {"model": OLLAMA_MODEL, "stream": False, "options": {"temperature": 0},
            "format": {"type": "object", "required": ["field"],
                       "properties": {"field": {"type": "string", "enum": FIELDS}}},
            "messages": [
                {"role": "system", "content": "You sort science news stories into fields. "
                 "Pick the one field that fits the story best."},
                {"role": "user", "content": "Fields: " + "; ".join(FIELDS) +
                 f"\n\nTitle: {s['title']}\nSummary: {s['summary'][:500]}"}]}
    req = urllib.request.Request(OLLAMA + "/api/chat", data=json.dumps(body).encode(),
                                 headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=120) as r:
        content = json.load(r)["message"]["content"]
    f = json.loads(content)["field"]
    if f in FIELDS:
        s["field"] = f
        s.pop("field_by", None)

def tag_untagged(items):
    # Untagged stories, plus ones that only got a keyword tag; newest first
    todo = sorted((i for i in items if "field" not in i or i.get("field_by") == "keywords"),
                  key=lambda i: -i["time"])[:MAX_TAGS_PER_RUN]
    print(len(todo), "stories to tag")
    if todo and not ollama_up():
        print("The local model isn't running, so no model tags this run")
        todo = []
    start, fails = time.monotonic(), 0
    for s in todo:
        if time.monotonic() - start > TIME_BUDGET:
            print("Out of time for this run; the rest will be tagged next run")
            break
        try:
            classify_one(s)
            fails = 0
        except Exception as e:
            fails += 1
            print("Tagging failed for one story:", repr(e))
            if fails >= 3:
                print("Three failures in a row, stopping; will retry next run")
                break
    if USE_KEYWORD_FALLBACK:
        n = 0
        for i in items:
            if "field" not in i:
                i["field"], i["field_by"] = keyword_field(i), "keywords"
                n += 1
        if n:
            print(n, "stories tagged by keywords instead")
    print(sum("field" not in i for i in items), "stories still untagged,",
          sum(i.get("field_by") == "keywords" for i in items), "tagged by keywords")

# ---- DOIs: the first DOI mentioned on each story's page ----
DOI_RE = re.compile(r"10\.\d{4,9}/[^\s\"'<>]+")
MAX_DOI_LOOKUPS = 40       # story pages checked per run; the rest wait for the next run
DOI_PAUSE = 1.0            # seconds between page requests, to be polite to the sites
DOI_TIME_BUDGET = 5 * 60   # seconds spent on DOI lookups per run

def find_doi(text):
    """Return the first DOI in the text ('' if none), ignoring scripts and styles."""
    text = re.sub(r"(?is)<(script|style)\b.*?</\1>", " ", text)
    for m in DOI_RE.finditer(html.unescape(text)):
        doi = m.group(0)
        # Trim punctuation that belongs to the sentence, not the DOI
        while doi and (doi[-1] in ".,;:'\"]}" or (doi[-1] == ")" and doi.count(")") > doi.count("("))):
            doi = doi[:-1]
        if len(doi.split("/", 1)[-1]) >= 3:
            return doi
    return ""

def add_dois(items):
    """Give each story a 'doi' ('' means none was found). Newest stories first."""
    todo = sorted((i for i in items if "doi" not in i), key=lambda i: -i["time"])
    print(len(todo), "stories need a DOI check")
    start, found = time.monotonic(), 0
    for i in todo[:MAX_DOI_LOOKUPS]:
        if time.monotonic() - start > DOI_TIME_BUDGET:
            print("Out of time for DOI lookups; the rest wait for the next run")
            break
        doi = find_doi(f"{i['title']} {i['summary']}")  # a DOI in the feed text needs no page request
        if not doi:
            try:
                req = urllib.request.Request(i["link"], headers={"User-Agent": "BonnevilleBeaker/1.0"})
                with urllib.request.urlopen(req, timeout=20) as r:
                    doi = find_doi(r.read(2_000_000).decode("utf-8", errors="replace"))
            except Exception as e:
                i["doi_tries"] = i.get("doi_tries", 0) + 1
                if i["doi_tries"] >= 3:  # give up on pages that keep failing
                    i["doi"] = ""
                    del i["doi_tries"]
                print("DOI lookup failed:", i["link"], e)
                time.sleep(DOI_PAUSE)
                continue
            time.sleep(DOI_PAUSE)
        i["doi"] = doi
        i.pop("doi_tries", None)
        found += bool(doi)
    print(found, "DOIs found,", sum("doi" not in i for i in items), "stories still unchecked")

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
    add_dois(data["items"] + archive["items"])
    print(len(data["items"]), "stories,", len(data["rejected"]), "skipped")
    with open("news.json", "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
    with open("archive.json", "w", encoding="utf-8") as f:
        json.dump(archive, f, ensure_ascii=False, indent=1)

if __name__ == "__main__":
    main()
