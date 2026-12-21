"""Finds Intermountain West authors on the papers behind news stories.

Each story with a DOI is looked up in OpenAlex (Crossref if OpenAlex doesn't have the paper
yet) and EVERY author is checked. A story with a match gets:
    "local": {"tier": "lead" or "contributor", "places": ["University of Utah", ...], "utah": true or false}
"utah" is true when one of the places is in Utah; those stories are pinned first.
lead         a local author is first, last or corresponding: badge, and can be pinned
contributor  local authors are only in the middle: badge, never pinned
Papers with BIG_PAPER or more authors and only middle local authors get no badge.

Needs a free OpenAlex key (openalex.org/settings/api) in the OPENALEX_API_KEY variable.

    python3 local_authors.py --guests     lists possible interview guests from the last 14 days.
Run that on your own computer. This repo is public, so its Actions logs are public too.
"""
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request
from urllib.parse import quote

# (name on the badge, OpenAlex institution ids, pattern for the affiliation as printed on the paper)
# Either one is enough. Never use a bare state name as a pattern: too many false matches.
UTAH = [
    ("University of Utah", ["I223532165", "I4210148268", "I2803026726"], r"University of Utah"),
    ("Huntsman Cancer Institute", ["I2801159745"], r"Huntsman Cancer Institute"),
    ("Utah State University", ["I121980950", "I2800557468"], r"Utah State University"),
    ("Space Dynamics Laboratory", ["I4388482684"], r"Space Dynamics Laboratory"),
    ("BYU", ["I100005738"], r"Brigham Young University\b(?!\W*(?:Hawai|Idaho))"),
    ("Utah Valley University", ["I197572798"], r"Utah Valley University"),
    ("Southern Utah University", ["I110496330"], r"Southern Utah University"),
    ("Utah Tech University", ["I218822139"], r"Utah Tech University"),
    ("Weber State University", [], r"Weber State University"),
    ("Salt Lake Community College", ["I201917954"], r"Salt Lake Community College"),
    ("Intermountain Health", [], r"Intermountain (?:Health|Healthcare|Medical Center)"),
    ("Natural History Museum of Utah", ["I4210125363"], r"Natural History Museum of Utah"),
    ("Utah Geological Survey", ["I2799630035"], r"Utah Geological Survey"),
]
REGION = [
    # Idaho
    ("University of Idaho", ["I155093810"], r"University of Idaho"),
    ("Boise State University", ["I120156002"], r"Boise State University"),
    ("Idaho State University", ["I106969075"], r"Idaho State University"),
    ("Idaho National Laboratory", ["I2800102766"], r"Idaho National Laboratory"),
    ("BYU-Idaho", ["I43943889"], r"Brigham Young University\W*Idaho"),
    # Montana
    ("Montana State University", ["I23732399", "I193198326", "I4210150662"], r"Montana State University"),
    ("University of Montana", ["I6750721", "I27802707"], r"University of Montana"),
    ("Montana Tech", ["I917168660"], r"Montana Tech(?:nological University)?"),
    ("Rocky Mountain Laboratories", [], r"Rocky Mountain Laboratories"),
    # Wyoming
    ("University of Wyoming", ["I12834331"], r"University of Wyoming"),
    # Nevada
    ("UNR", ["I134113660"], r"University of Nevada\W+(?:at\s+)?Reno"),
    ("UNLV", ["I133999245"], r"University of Nevada\W+(?:at\s+)?Las Vegas"),
    ("Desert Research Institute", [], r"Desert Research Institute"),
    # Colorado
    ("CU Boulder", ["I188538660"], r"University of Colorado\W+(?:at\s+)?Boulder"),
    ("CU Denver/Anschutz", ["I51713134", "I921990950", "I1288162130", "I4210134151"],
     r"University of Colorado\W+(?:at\s+)?(?:Anschutz|Denver|School of Medicine|Hospital|Cancer Center)"),
    ("UCCS", ["I888729015"], r"University of Colorado\W+(?:at\s+)?Colorado Springs"),
    ("Colorado State University", ["I92446798", "I114312114"], r"Colorado State University"),
    ("Colorado School of Mines", ["I167576493"], r"Colorado School of Mines"),
    ("University of Northern Colorado", ["I71966907"], r"University of Northern Colorado"),
    ("Colorado Mesa University", ["I1354457"], r"Colorado Mesa University"),
    ("Western Colorado University", ["I141988945"], r"Western Colorado University"),
    ("Children's Hospital Colorado", ["I4210096275"], r"Children.s Hospital Colorado"),
    ("National Jewish Health", [], r"National Jewish Health"),
    ("NCAR", [], r"National Center for Atmospheric Research"),
    ("NREL", [], r"National Renewable Energy Laboratory"),
    ("Rocky Mountain Biological Laboratory", [], r"Rocky Mountain Biological Laboratory"),
    # New Mexico and far west Texas
    ("University of New Mexico", ["I169521973", "I4405255059", "I1331310337"], r"University of New Mexico"),
    ("New Mexico State University", ["I10052268"], r"New Mexico State University"),
    ("New Mexico Tech", ["I207123951"], r"New Mexico (?:Tech|Institute of Mining and Technology)"),
    ("Los Alamos National Laboratory", [], r"Los Alamos National Lab(?:oratory)?"),
    ("Sandia National Laboratories", [], r"Sandia National Lab(?:oratory|oratories|s)?"),
    ("Santa Fe Institute", [], r"Santa Fe Institute"),
    ("UTEP", [], r"University of Texas\W+(?:at\s+)?El Paso"),
    # Arizona (the southwest half is only sometimes counted as Intermountain West)
    ("Northern Arizona University", ["I203172682"], r"Northern Arizona University"),
    ("Lowell Observatory", [], r"Lowell Observatory"),
    ("Arizona State University", ["I55732556"], r"Arizona State University"),
    ("University of Arizona", ["I138006243", "I4405259572", "I4390039223"], r"University of Arizona"),
    ("Mayo Clinic in Arizona", ["I4210125099"], r"Mayo Clinic\b.{0,60}\bArizona"),
    ("Planetary Science Institute", [], r"Planetary Science Institute"),
    # Eastern Washington and eastern Oregon
    ("Washington State University", [], r"Washington State University"),
    ("Pacific Northwest National Laboratory", ["I142606810"], r"Pacific Northwest National Lab(?:oratory)?"),
    ("Eastern Washington University", [], r"Eastern Washington University"),
    ("Central Washington University", [], r"Central Washington University"),
    ("Gonzaga University", [], r"Gonzaga University"),
    ("Eastern Oregon University", [], r"Eastern Oregon University"),
    ("Oregon Institute of Technology", [], r"Oregon Institute of Technology"),
]
UTAH_NAMES = {name for name, _, _ in UTAH}
PLACES = {i: name for name, ids, _ in UTAH + REGION for i in ids}
PATTERNS = [(re.compile(r"\b(?:" + p + r")(?!\w)", re.I), name) for name, _, p in UTAH + REGION]

BIG_PAPER = 50               # authors
RECHECK_EVERY = 86400        # papers with no match are looked up again once a day...
RECHECK_FOR = 14 * 86400     # ...until the story is this old (new papers take time to be indexed)
_BACKFILL = bool(int(os.environ.get("BACKFILL_DAYS") or 0))   # see fetch_news.py
MAX_LOOKUPS = 2000 if _BACKFILL else 150            # per run; the rest wait for the next run
TIME_BUDGET = (15 if _BACKFILL else 3) * 60
PAUSE = 0.2
AGENT = "BonnevilleBeaker/1.0 (+https://bonnevillebeaker.github.io)"


class Stop(Exception):
    """The service refused us (bad key or over the limit): try again next run."""


def _get(url, headers=None):
    """JSON from url, or None if the service doesn't have this paper."""
    req = urllib.request.Request(url, headers={"User-Agent": AGENT, **(headers or {})})
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        if e.code == 404:
            return None
        if e.code in (401, 402, 403, 409, 429):
            raise Stop(f"HTTP {e.code}")
        raise


def _places(ids, texts):
    found = [PLACES[i] for i in ids if i in PLACES]
    found += [name for t in texts for rx, name in PATTERNS if rx.search(t or "")]
    return list(dict.fromkeys(found))


def from_openalex(work):
    out = []
    for a in work.get("authorships") or []:
        ids = []
        for inst in a.get("institutions") or []:
            ids += [x.rsplit("/", 1)[-1] for x in [inst.get("id") or ""] + (inst.get("lineage") or [])]
        out.append({"name": a.get("raw_author_name") or (a.get("author") or {}).get("display_name") or "",
                    "position": a.get("author_position") or "middle",
                    "corresponding": bool(a.get("is_corresponding")),
                    "places": _places(ids, a.get("raw_affiliation_strings") or [])})
    return out


def from_crossref(message):
    authors = message.get("author") or []
    return [{"name": " ".join(filter(None, (a.get("given"), a.get("family")))) or a.get("name", ""),
             "position": "first" if n == 0 else "last" if n == len(authors) - 1 else "middle",
             "corresponding": False,
             "places": _places([], [x.get("name") for x in a.get("affiliation") or []])}
            for n, a in enumerate(authors)]


def lookup(doi):
    """Every author of the paper, or [] if neither service has it."""
    q = quote(doi, safe="/")
    key = os.environ.get("OPENALEX_API_KEY", "").strip()
    work = _get(f"https://api.openalex.org/works/doi:{q}?select=id,authorships",
                {"Authorization": f"Bearer {key}"} if key else None)
    authors = from_openalex(work) if work else []
    if any(a["places"] for a in authors):
        return authors
    crossref = _get(f"https://api.crossref.org/works/{q}")
    backup = from_crossref(crossref["message"]) if crossref else []
    return backup if any(a["places"] for a in backup) else authors


def judge(authors):
    """{"tier", "places"} for a local paper, otherwise None."""
    ours = [a for a in authors if a["places"]]
    lead = [a for a in ours if a["position"] in ("first", "last") or a["corresponding"]]
    if not ours or (not lead and len(authors) >= BIG_PAPER):
        return None
    places = list(dict.fromkeys(p for a in lead or ours for p in a["places"]))
    return {"tier": "lead" if lead else "contributor", "places": places,
            "utah": any(p in UTAH_NAMES for p in places)}


def due(i, now):
    if not i.get("doi") or i.get("local"):
        return False
    last = i.get("local_checked")
    return last is None or (now - i["time"] < RECHECK_FOR and now - last >= RECHECK_EVERY)


def add_local(items):
    now = int(time.time())
    # Papers never checked come first, then newest first
    todo = sorted((i for i in items if due(i, now)), key=lambda i: ("local_checked" in i, -i["time"]))
    print(len(todo), "papers to check for local authors")
    if not os.environ.get("OPENALEX_API_KEY"):
        print("OPENALEX_API_KEY is not set: OpenAlex allows only light use without one")
    start, found = time.monotonic(), 0
    for i in todo[:MAX_LOOKUPS]:
        if time.monotonic() - start > TIME_BUDGET:
            print("Out of time for local author lookups; the rest wait for the next run")
            break
        try:
            hit = judge(lookup(i["doi"]))
        except Stop as e:
            print("Author service refused the request, stopping until next run:", e)
            break
        except Exception as e:
            print("Local author lookup failed:", i["doi"], repr(e)[:120])
            hit = None
        i["local_checked"] = now
        if hit:
            i["local"] = hit
            found += 1
        time.sleep(PAUSE)
    print(found, "stories with local authors found")


def guests(days=14):
    items = {}
    for name in ("archive.json", "news.json"):
        with open(name, encoding="utf-8") as f:
            items.update({i["link"]: i for i in json.load(f)["items"]})
    since = time.time() - days * 86400
    for i in sorted(items.values(), key=lambda i: -i["time"]):
        if i["time"] < since or (i.get("local") or {}).get("tier") != "lead":
            continue
        print(f"\n{i['title']}\n  {i['link']}\n  https://doi.org/{i['doi']}")
        for a in lookup(i["doi"]):
            if a["places"] and (a["position"] != "middle" or a["corresponding"]):
                role = a["position"] + (", corresponding" if a["corresponding"] else "")
                print(f"  {a['name']} ({role} author), {', '.join(a['places'])}")
        time.sleep(PAUSE)


if __name__ == "__main__":
    if "--guests" in sys.argv:
        guests()
    else:
        print(__doc__)
