"""Every recent paper with an Intermountain West author, for Papers.html.

Asks OpenAlex once a day for works from the places in local_authors.py and writes
    papers_utah.json     papers with a Utah author, last 31 days
    papers_region.json   papers with an author elsewhere in the region (and none in Utah), last 31 days
    papers_dissertations.json   dissertations and theses from Utah and the region, last 365 days
                                (universities post them late, often with only a rough date)
The page shows the first two together as one list.
These stay out of news.json and archive.json, so they never crowd the news or skew the topic tracker.
Titles, authors and journals only: no abstracts. OpenAlex data is CC0.

Needs OPENALEX_API_KEY. Run with --force to rebuild even if today's files exist.
"""
import datetime as dt
import html
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from zoneinfo import ZoneInfo

import local_authors as la

API = "https://api.openalex.org"
UTAH_FILE, REGION_FILE = "papers_utah.json", "papers_region.json"
THESIS_FILE = "papers_dissertations.json"
UTAH_DAYS, REGION_DAYS, THESIS_DAYS = 31, 31, 365
TYPES = {"article", "preprint", "review", "conference-paper", "data-paper"}
IDS_PER_QUERY = 4          # institutions asked about together
MAX_PER_QUERY = 20000      # a bigger answer means OpenAlex ignored the filter, so stop
MAX_LOCAL_NAMES = 4        # local authors named on each paper
TODAY = dt.datetime.now(ZoneInfo("America/Denver")).date()

# OpenAlex names for places that have no id in local_authors.py. Ids are looked up on each build.
LOOKUP = {
    "Weber State University": "Weber State University", "Intermountain Health": "Intermountain Healthcare",
    "Rocky Mountain Laboratories": "Rocky Mountain Laboratories", "Desert Research Institute": "Desert Research Institute",
    "National Jewish Health": "National Jewish Health", "NCAR": "National Center for Atmospheric Research",
    "NREL": "National Renewable Energy Laboratory",
    "Rocky Mountain Biological Laboratory": "Rocky Mountain Biological Laboratory",
    "Los Alamos National Laboratory": "Los Alamos National Laboratory",
    "Sandia National Laboratories": "Sandia National Laboratories", "Santa Fe Institute": "Santa Fe Institute",
    "UTEP": "The University of Texas at El Paso", "Lowell Observatory": "Lowell Observatory",
    "Planetary Science Institute": "Planetary Science Institute",
    "Washington State University": "Washington State University",
    "Eastern Washington University": "Eastern Washington University",
    "Central Washington University": "Central Washington University", "Gonzaga University": "Gonzaga University",
    "Eastern Oregon University": "Eastern Oregon University",
    "Oregon Institute of Technology": "Oregon Institute of Technology",
}

# OpenAlex field -> the site's fields (same names as FIELDS in fetch_news.py)
FIELD = {
    "Physics and Astronomy": "Physics", "Chemistry": "Chemistry", "Chemical Engineering": "Chemistry",
    "Agricultural and Biological Sciences": "Biology", "Biochemistry, Genetics and Molecular Biology": "Biology",
    "Immunology and Microbiology": "Biology", "Neuroscience": "Biology", "Veterinary": "Biology",
    "Medicine": "Health & Medicine", "Nursing": "Health & Medicine", "Dentistry": "Health & Medicine",
    "Health Professions": "Health & Medicine", "Pharmacology, Toxicology and Pharmaceutics": "Health & Medicine",
    "Earth and Planetary Sciences": "Earth & Environment", "Environmental Science": "Earth & Environment",
    "Engineering": "Technology & Engineering", "Computer Science": "Technology & Engineering",
    "Energy": "Technology & Engineering", "Materials Science": "Technology & Engineering",
    "Psychology": "Social Sciences", "Social Sciences": "Social Sciences", "Decision Sciences": "Social Sciences",
    "Economics, Econometrics and Finance": "Social Sciences",
    "Business, Management and Accounting": "Social Sciences",
}
SPACE = {"Astronomy and Astrophysics", "Space and Planetary Science"}


def get(path, **params):
    key = os.environ["OPENALEX_API_KEY"].strip()
    url = f"{API}/{path}?{urllib.parse.urlencode(params, safe=':|,*')}"
    for attempt in range(3):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": la.AGENT, "Authorization": f"Bearer {key}"})
            with urllib.request.urlopen(req, timeout=60) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            if e.code < 500 and e.code != 429 or attempt == 2:
                raise
        except (urllib.error.URLError, TimeoutError):
            if attempt == 2:
                raise
        time.sleep(5 * (attempt + 1))


def find_ids():
    """Look up the ids of places that only have a name pattern."""
    for place, name in LOOKUP.items():
        try:
            hits = [r for r in get("institutions", search=name, per_page=10)["results"]
                    if r.get("country_code") == "US"
                    and re.sub(r"^(?:the|nsf) ", "", r["display_name"].lower()) == re.sub(r"^the ", "", name.lower())]
        except Exception as e:
            hits = []
            print("Lookup failed for", place, repr(e)[:100])
        if hits:
            la.PLACES[hits[0]["id"].rsplit("/", 1)[-1]] = place
        else:
            print("No OpenAlex id found for", place, "- its papers appear only when shared with a listed place")
        time.sleep(la.PAUSE)


def clean(text):
    return " ".join(html.unescape(re.sub(r"<[^>]+>", "", text or "")).split())


def field_of(work):
    topic = work.get("primary_topic") or {}
    if (topic.get("subfield") or {}).get("display_name") in SPACE:
        return "Space & Astronomy"
    return FIELD.get((topic.get("field") or {}).get("display_name"), "Other")


def record(work):
    """One paper in the short form Papers.html reads, or None if it shouldn't be listed."""
    title, link = clean(work.get("title") or work.get("display_name")), work.get("doi") or ""
    thesis = work.get("type") == "dissertation"
    if thesis and not link:     # many have only a page in the university's repository
        link = (work.get("primary_location") or {}).get("landing_page_url") or ""
    if not title or work.get("is_retracted") or not (thesis or work.get("type") in TYPES):
        return None
    if not re.match(r"https?://" if thesis else r"https://doi\.org/10\.", link):
        return None
    authors = la.from_openalex(work)
    ours = [a for a in authors if a["places"]]
    if not ours:
        return None
    lead = [a for a in ours if a["position"] in ("first", "last") or a["corresponding"]]
    source = (work.get("primary_location") or {}).get("source") or {}
    r = {"t": title, "u": link, "d": work["publication_date"], "f": field_of(work),
         "j": clean(source.get("display_name")),
         "p": list(dict.fromkeys(p for a in lead + ours for p in a["places"])),
         "a": [clean(a["name"]) for a in (lead + [x for x in ours if x not in lead])[:MAX_LOCAL_NAMES]],
         "n": len(ours)}
    if lead:
        r["l"] = 1          # led from here
    if work["type"] == "preprint":
        r["pre"] = 1
    return r


def fetch(ids, days, kinds):
    start = (TODAY - dt.timedelta(days=days)).isoformat()
    cursor, seen = "*", 0
    while cursor:
        page = get("works", filter=f"institutions.id:{'|'.join(ids)},from_publication_date:{start},"
                                   f"to_publication_date:{TODAY.isoformat()},type:{'|'.join(sorted(kinds))}",
                   select="id,doi,title,display_name,publication_date,type,is_retracted,primary_topic,"
                          "primary_location,authorships", per_page=100, cursor=cursor)
        if page["meta"]["count"] > MAX_PER_QUERY:
            raise RuntimeError(f"OpenAlex returned {page['meta']['count']} papers: the filter was ignored")
        yield from page["results"]
        seen += len(page["results"])
        cursor = page["meta"].get("next_cursor") if page["results"] else None
        time.sleep(la.PAUSE)


def collect(places, days, kinds=TYPES):
    ids = sorted(i for i, name in la.PLACES.items() if name in places)
    found = {}
    for n in range(0, len(ids), IDS_PER_QUERY):
        for work in fetch(ids[n:n + IDS_PER_QUERY], days, kinds):
            r = record(work)
            if not r:
                continue
            key = re.sub(r"\W+", "", r["t"].lower())      # a preprint and its published version count once
            old = found.get(key)
            if old is None or (old.get("pre") and not r.get("pre")):
                found[key] = r
    return sorted(found.values(), key=lambda r: (r["d"], r["u"]), reverse=True)


def save(name, papers):
    with open(name + ".tmp", "w", encoding="utf-8") as f:
        f.write('{"date": "%s", "papers": [\n' % TODAY.isoformat())
        f.write(",\n".join(json.dumps(p, ensure_ascii=False, separators=(",", ":")) for p in papers))
        f.write("\n]}\n")
    os.replace(name + ".tmp", name)
    print(len(papers), "papers in", name)


def main():
    if not os.environ.get("OPENALEX_API_KEY", "").strip():
        sys.exit("OPENALEX_API_KEY is not set, so the local papers list was not updated")
    try:
        with open(REGION_FILE, encoding="utf-8") as f:
            if json.load(f)["date"] == TODAY.isoformat() and "--force" not in sys.argv:
                return print("Local papers are already up to date for today")
    except (OSError, ValueError, KeyError):
        pass
    find_ids()
    utah = collect(la.UTAH_NAMES, UTAH_DAYS)
    region = collect({name for name, _, _ in la.REGION}, REGION_DAYS)
    region = [r for r in region if not la.UTAH_NAMES.intersection(r["p"])]
    theses = collect(la.UTAH_NAMES | {name for name, _, _ in la.REGION}, THESIS_DAYS, {"dissertation"})
    if not utah or not region:
        sys.exit("OpenAlex returned nothing for Utah or the region; keeping the previous lists")
    if theses:
        save(THESIS_FILE, theses)
    save(UTAH_FILE, utah)
    save(REGION_FILE, region)     # last: its date marks the build as finished


if __name__ == "__main__":
    main()
