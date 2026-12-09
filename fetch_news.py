"""Collect today's stories, with the publishers' own summaries, write news.json."""
import datetime as dt, html, json, re, urllib.request, xml.etree.ElementTree as ET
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
    print(len(data["items"]), "stories,", len(data["rejected"]), "skipped")
    with open("news.json", "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
    with open("archive.json", "w", encoding="utf-8") as f:
        json.dump(archive, f, ensure_ascii=False, indent=1)

if __name__ == "__main__":
    main()
