"""Collect today's stories, with the publishers' own summaries, write news.json."""
import datetime as dt, html, json, re, urllib.request, xml.etree.ElementTree as ET
from email.utils import parsedate_to_datetime
from zoneinfo import ZoneInfo

# To add a source, copy a line. Check its feed terms first.
#   filter: skip stories with bad words    track: count clicks on this page
SOURCES = [
    {"name": "Phys.org", "url": "https://phys.org/rss-feed/", "filter": True, "track": True},
]
TZ = ZoneInfo("America/Denver")
# Whole words only. Add or remove words as you like.
BAD = re.compile(r"\b(fuck\w*|shit\w*|bitch\w*|asshole\w*|bastard\w*|damn\w*|crap|piss\w*|cunt\w*)\b", re.I)

def day(ts):
    return dt.datetime.fromtimestamp(ts, TZ).date().isoformat()

def read_feed(url):
    req = urllib.request.Request(url, headers={"User-Agent": "BonnevilleBeaker/1.0"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return ET.fromstring(r.read()).findall(".//item")

def main():
    today = dt.datetime.now(TZ).date().isoformat()
    try:
        with open("news.json", encoding="utf-8") as f:
            data = json.load(f)
        assert data["date"] == today
    except Exception:
        data = {"date": today, "items": [], "rejected": []}
    names = {s["name"] for s in SOURCES}
    data["items"] = [i for i in data["items"] if i["source"] in names]
    seen = {i["link"] for i in data["items"]} | set(data["rejected"])
    for cfg in SOURCES:
        source, url = cfg["name"], cfg["url"]
        try:
            entries = read_feed(url)
        except Exception as e:
            print(f"{source} failed: {e}")
            continue
        for e in entries:
            title = (e.findtext("title") or "").strip()
            link = (e.findtext("link") or "").strip()
            blurb = html.unescape(re.sub(r"<[^>]+>", " ", e.findtext("description") or "")).strip()
            if not (title and blurb and link.startswith("https://")) or link in seen:
                continue
            ts = int(parsedate_to_datetime(e.findtext("pubDate")).timestamp())
            if day(ts) != today:
                continue
            seen.add(link)
            if not cfg["filter"] or not BAD.search(f"{title} {blurb}"):
                data["items"].append({"source": source, "title": title, "link": link,
                                      "time": ts, "summary": blurb, "track": cfg["track"]})
            else:
                data["rejected"].append(link)
    print(len(data["items"]), "stories,", len(data["rejected"]), "skipped")
    with open("news.json", "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=1)

if __name__ == "__main__":
    main()
