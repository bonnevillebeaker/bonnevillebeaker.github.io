"""Collect today's stories from every source in science_sources.py, write news.json.

Which sources run, and what may be shown, is decided by science_sources.py (held and
unknown sources never load). Each source needs a feed URL: it comes from FEED_OVERRIDES
below, then from `feed=` in science_sources.py, then from feeds.json, a cache of feeds
found automatically on the site's home page (commit feeds.json so it is kept between runs).
"""
import concurrent.futures as cf
import threading
import datetime as dt, html, ipaddress, json, os, re, time, urllib.request, xml.etree.ElementTree as ET
from email.utils import parsedate_to_datetime
import urllib.error
from urllib.parse import quote, unquote, urlparse
from zoneinfo import ZoneInfo

import local_authors
import science_sources

# Feed URLs that were already set by hand. These win over everything else.
FEED_OVERRIDES = {
    "Phys.org": "https://phys.org/rss-feed/",
    "Medical Xpress": "https://medicalxpress.com/rss-feed/",
    "Tech Xplore": "https://techxplore.com/rss-feed/",
    "NASA": "https://www.nasa.gov/news-release/feed/",
    "Utah State University Today": "https://www.usu.edu/today/rss/UtahStateToday.xml",
    "KUER Science & Environment": "https://www.kuer.org/science-environment.rss",
    "NPR Science": "https://feeds.npr.org/1007/rss.xml",
    "Gizmodo": "https://gizmodo.com/science/feed",
    "KSL": "https://www.ksl.com/rss/news",
    "High Country News": "https://www.hcn.org/feed/",
    "Boise State Public Radio Environment": "https://www.boisestatepublicradio.org/environment.rss",
    "WyoFile": "https://wyofile.com/feed/",
    "Montana Free Press": "https://montanafreepress.org/feed/",
    "Boise State News": "https://www.boisestate.edu/news/feed/",
    "University of Wyoming News": "https://www.uwyo.edu/news/rss/index.xml",
    "Colorado State Engineering": "https://engr.source.colostate.edu/feed/",
    "Northern Arizona University News": "https://in.nau.edu/news/feed/",
}
FEED_CACHE = "feeds.json"      # {name: {"feed": url or "", "checked": unix time}}
RECHECK_MISSING_DAYS = 7       # look again for a feed on sites where none was found
MAX_DISCOVER_PER_RUN = 120     # sites searched for a feed per run; the rest wait for the next run
MAX_NEW_PER_FEED = 10          # new stories taken from one feed per run (the rest come next run)
FETCH_WORKERS = 12             # feeds downloaded at the same time
FEED_TIMEOUT = 20              # seconds to wait for one feed
TZ = ZoneInfo("America/Denver")

# ---- One-time backfill: tick "backfill" when running the workflow by hand (sets BACKFILL_DAYS) ----
# Reads older pages of the local outlets' feeds and raises the per-run limits so last month's papers
# get their DOI, author and local checks in one go. Anything unfinished continues in the hourly runs.
BACKFILL_DAYS = int(os.environ.get("BACKFILL_DAYS") or 0)
BACKFILL_PAGES = 15            # most pages read per feed
# Local outlets whose feeds have older pages (?paged=2, 3 ...). The others offer only their latest stories.
PAGED_FEEDS = {"University of Utah (@theU)", "Utah Geological Survey", "High Country News", "WyoFile",
               "Montana Free Press", "Boise State News", "Colorado State Engineering",
               "Northern Arizona University News"}
# Whole words only. Add or remove words as you like.
BAD = re.compile(r"\b(fuck\w*|shit\w*|bitch\w*|asshole\w*|bastard\w*|damn\w*|crap|piss\w*|cunt\w*)\b", re.I)

# Science fields for the News filter. Keep this list the same as FIELDS in script.js.
FIELDS = ["Space & Astronomy", "Physics", "Chemistry", "Biology", "Health & Medicine",
          "Earth & Environment", "Technology & Engineering", "Social Sciences", "Other"]
# A small open model run on the workflow's own runner with Ollama (see .github/workflows/news.yml).
# No account, API key or rate limit. The model name is set once, as OLLAMA_MODEL in news.yml.
OLLAMA = "http://localhost:11434"
OLLAMA_MODEL = os.environ.get("OLLAMA_MODEL", "qwen2.5:3b")
# Stories screened at the same time. Must not exceed OLLAMA_NUM_PARALLEL, which news.yml sets from the
# same SCREEN_WORKERS value. On a small CPU-only runner more than 2 or 3 gives little extra speed.
SCREEN_WORKERS = max(1, int(os.environ.get("SCREEN_WORKERS", "2")))
MAX_TAGS_PER_RUN = 1500 if BACKFILL_DAYS else 300       # the time budget below is the real limit; the rest wait for the next run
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

# Stories the model judges to be "Not science" are removed, and their links are remembered
# (archive.json "rejected") so they never come back. Edit the rules below to change what counts.
NOT_SCIENCE = "Not science"
SCREEN_RULES = (
    f"Choose '{NOT_SCIENCE}' if the story is not about scientific research, new findings, studies, "
    "technology or engineering research, medicine or health science, or the natural world. "
    "Examples of not science: celebrity or entertainment news, politics, sports, business or product news, "
    "shopping and deals, lifestyle, travel, opinion, job listings, event or webinar notices, ads, and "
    "general-interest stories with no science in them. "
    "Stories about a study, a discovery, science policy or funding, or how science is done are science.")
# Every outlet is screened; none is exempt.
SCREEN_EXEMPT = set()
# These outlets used to be exempt, so stories saved from them earlier were sorted into a field but never
# screened. Each of those stories is screened once (newest first, a few hundred per run), then marked.
WAS_EXEMPT = {"Phys.org", "Medical Xpress", "Tech Xplore", "ScienceDaily", "arXiv", "eLife",
              "PLOS", "PLOS ONE", "PLOS Biology"}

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
    """Ask the local model for one field, or "Not science". Its answer is forced to be one of the choices."""
    exempt = s.get("source") in SCREEN_EXEMPT
    choices = FIELDS if exempt else FIELDS + [NOT_SCIENCE]
    system = "You sort science news stories into fields. Pick the one field that fits the story best."
    if not exempt:
        system += " " + SCREEN_RULES
    body = {"model": OLLAMA_MODEL, "stream": False, "options": {"temperature": 0},
            "format": {"type": "object", "required": ["field"],
                       "properties": {"field": {"type": "string", "enum": choices}}},
            "messages": [
                {"role": "system", "content": system},
                {"role": "user", "content": "Choices: " + "; ".join(choices) +
                 f"\n\nSource: {s.get('source', '')}\nTitle: {s['title']}\nSummary: {s['summary'][:500]}"}]}
    req = urllib.request.Request(OLLAMA + "/api/chat", data=json.dumps(body).encode(),
                                 headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=120) as r:
        content = json.load(r)["message"]["content"]
    f = json.loads(content)["field"]
    if f in choices:
        s["screened"] = True
        s["rescreened"] = True
        if f == NOT_SCIENCE:
            s["_drop"] = True
        else:
            s["field"] = f
            s.pop("field_by", None)

def tag_untagged(data, archive):
    items = data["items"] + archive["items"]
    # Everything the model has not screened yet (new, keyword-tagged, tagged before screening existed, or from an
    # outlet that used to be exempt); newest first
    todo = sorted((i for i in items if not i.get("screened") or (i.get("source") in WAS_EXEMPT and not i.get("rescreened"))),
                  key=lambda i: -i["time"])[:MAX_TAGS_PER_RUN]
    print(len(todo), "stories to screen and tag")
    if todo and not ollama_up():
        print("The local model isn't running, so no model tags this run")
        todo = []
    start, lock, stop, state = time.monotonic(), threading.Lock(), threading.Event(), {"fails": 0, "done": 0}

    def work(s):
        if stop.is_set():
            return
        if time.monotonic() - start > TIME_BUDGET:
            if not stop.is_set():
                stop.set()
                print("Out of time for this run; the rest will be handled next run")
            return
        try:
            classify_one(s)
            with lock:
                state["fails"] = 0
                state["done"] += 1
        except Exception as e:
            with lock:
                state["fails"] += 1
                print("Tagging failed for one story:", repr(e))
                if state["fails"] >= 3 and not stop.is_set():
                    stop.set()
                    print("Three failures in a row, stopping; will retry next run")

    if todo:
        with cf.ThreadPoolExecutor(SCREEN_WORKERS) as pool:   # several stories at the same time
            list(pool.map(work, todo))
        print(f"Screened {state['done']} of {len(todo)} stories in {time.monotonic() - start:.0f}s "
              f"({SCREEN_WORKERS} at a time)")
    for i in items:   # rules in science_sources.py; the field counts only if the model chose it
        if science_sources.off_topic(i["source"], i["title"], i["link"], i.get("field") if i.get("screened") else None):
            i["_drop"] = True
    dropped = [i for i in items if i.get("_drop")]
    if dropped:
        print(f"===== Removed as not science ({len(dropped)}) =====")
        for i in sorted(dropped, key=lambda i: (i["source"], i["title"])):
            print(f"  [{i['source']}] {i['title']}\n      {i['link']}")
        print("===== End of removed list =====")
        data["items"] = [i for i in data["items"] if not i.get("_drop")]
        archive["items"] = [i for i in archive["items"] if not i.get("_drop")]
        archive["rejected"] = (archive.get("rejected", []) + [i["link"] for i in dropped])[-20000:]
        items = data["items"] + archive["items"]
        print(len(dropped), "stories screened out as not science")
    if USE_KEYWORD_FALLBACK:
        n = 0
        for i in items:
            if "field" not in i:
                i["field"], i["field_by"] = keyword_field(i), "keywords"
                n += 1
        if n:
            print(n, "stories tagged by keywords instead")
    print(sum(not i.get("screened") for i in items), "stories not yet screened,",
          sum(i.get("field_by") == "keywords" for i in items), "tagged by keywords")

# ---- DOIs: the first DOI mentioned on each story's page ----
DOI_RE = re.compile(r"10\.\d{4,9}(?:/|%2[Ff])[^\s\"'<>]+")
MAX_DOI_LOOKUPS = 4000 if BACKFILL_DAYS else 40       # story pages checked per run; the rest wait for the next run
DOI_PAUSE = 1.0            # seconds between page requests to the same site, to be polite
DOI_HOSTS = 8              # different sites checked at the same time (never two requests to one site)
DOI_TIME_BUDGET = (15 if BACKFILL_DAYS else 5) * 60   # seconds spent on DOI lookups per run

# Page-address endings that sometimes get glued onto the end of a DOI
DOI_URL_TAIL = re.compile(r"/(full|abstract|pdf|epdf|html|meta|figures|references|related|suppl\w*)$", re.I)

def clean_doi(doi):
    """Strip what is not part of a DOI: ?referrer=..., #abstract, &utm_..., /full, trailing punctuation.
    Returns '' if nothing DOI-like is left."""
    doi = re.split(r"[?#&\\\s]", html.unescape(doi or ""), maxsplit=1)[0]
    if "%" in doi:
        doi = unquote(doi)
        doi = re.split(r"[?#&\\\s\"'<>]", doi, maxsplit=1)[0]
    doi = DOI_URL_TAIL.sub("", doi)
    # Trim punctuation that belongs to the sentence, not the DOI
    while doi and (doi[-1] in ".,;:'\"]}" or (doi[-1] == ")" and doi.count(")") > doi.count("("))):
        doi = doi[:-1]
    return doi if re.match(r"10\.\d{4,9}/\S{3,}$", doi) else ""

def find_doi(text):
    """Return the first DOI in the text ('' if none), ignoring scripts and styles."""
    text = re.sub(r"(?is)<(script|style)\b.*?</\1>", " ", text)
    for m in DOI_RE.finditer(html.unescape(text)):
        doi = clean_doi(m.group(0))
        if doi:
            return doi
    return ""

def doi_from_link(link):
    """The DOI when the story's address already gives it (journal pages), so no page request is needed."""
    m = re.match(r"https://www\.nature\.com/articles/([sd]\d{5}-\d{3}-\d{5}-\w)(?:[?#/]|$)", link)
    if m:
        return "10.1038/" + m.group(1)
    m = re.match(r"https://elifesciences\.org/articles/(\d+)", link)
    if m:
        return "10.7554/eLife." + m.group(1)
    m = re.match(r"https?://arxiv\.org/abs/(\d{4}\.\d{4,5})", link)
    if m:
        return "10.48550/arXiv." + m.group(1)
    m = DOI_RE.search(link)
    return re.sub(r"v\d+$", "", clean_doi(m.group(0))) if m else ""

def add_dois(items):
    """Give each story a 'doi' ('' means none was found). Newest stories first, one request per site at a time."""
    todo = sorted((i for i in items if "doi" not in i), key=lambda i: -i["time"])
    print(len(todo), "stories need a DOI check")
    start, found, by_host, pages = time.monotonic(), 0, {}, 0
    for i in todo:
        doi = find_doi(f"{i['title']} {i['summary']}") or doi_from_link(i["link"])  # needs no page request
        if doi:
            i["doi"] = doi
            i.pop("doi_tries", None)
            found += 1
        elif pages < MAX_DOI_LOOKUPS:
            pages += 1
            by_host.setdefault(urlparse(i["link"]).netloc, []).append(i)

    def check_site(stories):
        failures = n = 0
        for i in stories:
            if time.monotonic() - start > DOI_TIME_BUDGET or failures >= 3:
                break   # out of time, or the site is refusing: the rest wait for the next run
            try:
                req = urllib.request.Request(i["link"], headers={"User-Agent": "BonnevilleBeaker/1.0"})
                with urllib.request.urlopen(req, timeout=20) as r:
                    i["doi"] = find_doi(r.read(2_000_000).decode("utf-8", errors="replace"))
                i.pop("doi_tries", None)
                failures, n = 0, n + bool(i["doi"])
            except Exception as e:
                failures += 1
                i["doi_tries"] = i.get("doi_tries", 0) + 1
                if i["doi_tries"] >= 3:  # give up on pages that keep failing
                    i["doi"] = ""
                    del i["doi_tries"]
                print("DOI lookup failed:", i["link"], e)
            time.sleep(DOI_PAUSE)
        return n

    with cf.ThreadPoolExecutor(DOI_HOSTS) as pool:   # busiest sites first, so none is left to run alone at the end
        found += sum(pool.map(check_site, sorted(by_host.values(), key=len, reverse=True)))
    print(found, "DOIs found,", sum("doi" not in i for i in items), "stories still unchecked")


# ---- First authors: looked up from each story's DOI (Crossref first, then DataCite) ----
MAX_AUTHOR_LOOKUPS = 2000 if BACKFILL_DAYS else 100   # DOIs looked up per run; the rest wait for the next run
AUTHOR_PAUSE = 0.3         # seconds between lookups
AUTHOR_TIME_BUDGET = (10 if BACKFILL_DAYS else 3) * 60
# Crossref asks for a contact address in the User-Agent. Put yours in place of the example.
AUTHOR_AGENT = "BonnevilleBeaker/1.0 (mailto:you@example.com)"

def _person(given="", family="", name=""):
    full = name or f"{given} {family}"
    return " ".join(full.split())

def _get_json(url):
    req = urllib.request.Request(url, headers={"User-Agent": AUTHOR_AGENT})
    with urllib.request.urlopen(req, timeout=20) as r:
        return json.load(r)

def first_author(doi):
    """Name of the first author of the paper with this DOI, or '' if no registry lists one.
    Network errors are raised so the lookup can be retried on a later run."""
    q = quote(doi, safe="/")
    try:
        authors = _get_json(f"https://api.crossref.org/works/{q}")["message"].get("author", [])
        if authors:
            a = next((x for x in authors if x.get("sequence") == "first"), authors[0])
            return _person(a.get("given", ""), a.get("family", ""), a.get("name", ""))
    except urllib.error.HTTPError as e:
        if e.code != 404:   # 404 just means Crossref doesn't have it (arXiv, Zenodo etc.)
            raise
    try:
        creators = _get_json(f"https://api.datacite.org/dois/{q}")["data"]["attributes"].get("creators", [])
        if creators:
            c = creators[0]
            return _person(c.get("givenName", ""), c.get("familyName", ""), "" if c.get("familyName") else c.get("name", ""))
    except urllib.error.HTTPError as e:
        if e.code != 404:
            raise
    return ""

def add_authors(items):
    """Give each story that has a DOI an 'author' ('' means none was found). Newest stories first."""
    todo = sorted((i for i in items if i.get("doi") and "author" not in i), key=lambda i: -i["time"])
    print(len(todo), "stories need a first-author lookup")
    start, found = time.monotonic(), 0
    for i in todo[:MAX_AUTHOR_LOOKUPS]:
        if time.monotonic() - start > AUTHOR_TIME_BUDGET:
            print("Out of time for author lookups; the rest wait for the next run")
            break
        try:
            i["author"] = first_author(i["doi"])
            i.pop("author_tries", None)
            found += bool(i["author"])
        except Exception as e:
            i["author_tries"] = i.get("author_tries", 0) + 1
            if i["author_tries"] >= 3:  # give up on DOIs that keep failing
                i["author"] = ""
                del i["author_tries"]
            print("Author lookup failed:", i["doi"], repr(e)[:120])
        time.sleep(AUTHOR_PAUSE)
    print(found, "first authors found")


def thumb(entry):
    for el in entry.iter():
        if _local(el.tag) == "thumbnail" and el.get("url", "").startswith("https://"):
            return el.get("url")
    return ""

def day(ts):
    return dt.datetime.fromtimestamp(ts, TZ).date().isoformat()

# ---- Feeds: find each source's feed URL, download them all, read RSS / RDF / Atom ----
def _local(tag):
    return tag.rsplit("}", 1)[-1] if isinstance(tag, str) else ""

def safe_feed_url(url):
    """Only public https addresses: no localhost, no raw IP addresses."""
    p = urlparse(url)
    host = (p.hostname or "").lower()
    if p.scheme != "https" or not host or host == "localhost" or host.endswith(".local"):
        return False
    try:
        ipaddress.ip_address(host)
        return False
    except ValueError:
        return True

def load_json(name, default):
    try:
        with open(name, encoding="utf-8") as f:
            return json.load(f)
    except FileNotFoundError:
        return default  # a damaged file stops the run instead of being overwritten

def resolve_feeds(active):
    """Return {source name: feed url} for every active source whose feed is known."""
    cache = load_json(FEED_CACHE, {})
    feeds, need = {}, []
    now = time.time()
    for name, src in active.items():
        url = FEED_OVERRIDES.get(name) or src.get("feed")
        if url:
            feeds[name] = url
            continue
        hit = cache.get(name, {})
        if hit.get("feed"):
            feeds[name] = hit["feed"]
        elif now - hit.get("checked", 0) > RECHECK_MISSING_DAYS * 86400:
            need.append(name)
    need = need[:MAX_DISCOVER_PER_RUN]
    print(len(need), "sites to search for a feed")

    def find(name):
        try:
            found = [u for u in science_sources.discover(active[name]["url"])
                     if safe_feed_url(u) and "comment" not in u.lower()]
        except Exception as e:
            print("No feed found for", name, "-", repr(e)[:120])
            found = []
        return name, (found[0] if found else "")

    with cf.ThreadPoolExecutor(FETCH_WORKERS) as pool:
        for name, url in pool.map(find, need):
            cache[name] = {"feed": url, "checked": int(now)}
            if url:
                feeds[name] = url
    if need:
        with open(FEED_CACHE, "w", encoding="utf-8") as f:
            json.dump(cache, f, ensure_ascii=False, indent=1, sort_keys=True)
    print(len(feeds), "of", len(active), "sources have a feed")
    return feeds

def download(url):
    req = urllib.request.Request(url, headers={"User-Agent": "BonnevilleBeaker/1.0"})
    with urllib.request.urlopen(req, timeout=FEED_TIMEOUT) as r:
        return r.read(5_000_000)

def parse_date(text):
    text = (text or "").strip()
    if not text:
        return None
    try:
        d = parsedate_to_datetime(text)
    except Exception:
        try:
            d = dt.datetime.fromisoformat(text.replace("Z", "+00:00"))
        except Exception:
            return None
    if d.tzinfo is None:
        d = d.replace(tzinfo=dt.timezone.utc)
    return min(int(d.timestamp()), int(time.time()))  # never in the future

def entry_link(entry):
    href = ""
    for el in entry:
        if _local(el.tag) != "link":
            continue
        if (el.text or "").strip():
            return el.text.strip()
        if el.get("href") and el.get("rel", "alternate") == "alternate" and not href:
            href = el.get("href").strip()
    return href

def plain(fragment):
    """Feed HTML as plain text (tags removed, entities decoded)."""
    return html.unescape(re.sub(r"<[^>]+>", " ", fragment or "")).strip()


def creators(e):
    """The writer names a feed item supplies (dc:creator, or Atom author/name), joined with 'and'."""
    names = []
    for c in e:
        tag = _local(c.tag)
        if tag == "creator" and (c.text or "").strip():
            names.append(plain(c.text))
        elif tag == "author":
            n = next((plain(g.text) for g in c if _local(g.tag) == "name" and (g.text or "").strip()), "")
            n = n or plain(c.text)
            if n and "@" not in n:          # RSS <author> is often just an email address: not a name
                names.append(n)
    seen = []
    for n in names:
        n = " ".join(n.split())
        if n and n not in seen and not any(n in other for other in seen):
            seen.append(n)
    return " and ".join(seen)


def summary_links(fragment):
    """Hyperlinks inside a feed summary, as [anchor text, https URL], so the page can keep them."""
    out = []
    for m in re.finditer(r'<a\s[^>]*?href\s*=\s*["\']([^"\']+)["\'][^>]*>(.*?)</a\s*>', fragment or "", re.S | re.I):
        href, label = html.unescape(m.group(1)).strip(), " ".join(plain(m.group(2)).split())
        if href.startswith("https://") and label:
            out.append([label, href])
    return out


def read_feed(raw):
    """Parse RSS 2.0, RSS 1.0 (RDF) or Atom into plain dicts."""
    out = []
    for e in ET.fromstring(raw).iter():
        if _local(e.tag) not in ("item", "entry"):
            continue
        text = lambda names: next(((c.text or "").strip() for c in e
                                  if _local(c.tag) in names and (c.text or "").strip()), "")
        # Only the feed's summary is used, never the full-article field (content:encoded): several sources
        # forbid showing full text, and a full article brings its own extra republishing rules.
        body = text(("description", "summary"))
        out.append({"title": html.unescape(re.sub(r"<[^>]+>", " ", text(("title",)))).strip(),
                    "link": entry_link(e),
                    "blurb": plain(body),
                    "by": creators(e),
                    "links": summary_links(body),
                    "time": parse_date(text(("pubDate", "published", "updated", "date", "issued"))),
                    "image": thumb(e)})
    return out

# ---- Local stories: an Intermountain West outlet, or a paper with an author from the region ----
LOCAL_DAYS = 31            # how long a story stays in local.json (the Local button on the News page)

def mark_region(items):
    """"region": True on stories from Intermountain West outlets (the Local button uses it)."""
    for i in items:
        if i["source"] in science_sources.LOCAL_SOURCES and i.get("field") != "Other":
            i["region"] = True
        else:
            i.pop("region", None)

def local_stories(items):
    since, out = time.time() - LOCAL_DAYS * 86400, {}
    for i in items:
        if i["time"] >= since and i.get("screened") and (i.get("local") or i.get("region")):
            out[i["link"]] = i
    return sorted(out.values(), key=lambda i: -i["time"])

def older_pages(name, url, first):
    """Older pages of a feed, back to BACKFILL_DAYS ago."""
    cutoff, out, seen = time.time() - BACKFILL_DAYS * 86400, [], {e["link"] for e in first}
    for page in range(2, BACKFILL_PAGES + 1):
        time.sleep(1)
        try:
            entries = [e for e in read_feed(download(f"{url}?paged={page}")) if e["link"] not in seen]
        except Exception as e:
            print(f"Backfill: {name} stopped at page {page}: {e!r}"[:200])
            break
        out += [e for e in entries if e["time"] and e["time"] >= cutoff]
        seen |= {e["link"] for e in entries}
        if not any(e["time"] and e["time"] >= cutoff for e in entries):
            break
    print(f"Backfill: {len(out)} older stories from {name}")
    return out

def main():
    today = dt.datetime.now(TZ).date().isoformat()
    data = load_json("news.json", {"date": today, "items": [], "rejected": []})
    archive = load_json("archive.json", {"items": []})
    archived = {i["link"] for i in archive["items"]}
    if data["date"] != today:
        archive["items"] += [i for i in data["items"] if i["link"] not in archived]
        archived |= {i["link"] for i in data["items"]}
        data = {"date": today, "items": [], "rejected": []}
    active = science_sources.active_sources()
    data["items"] = [i for i in data["items"] if i["source"] in active]
    seen = {i["link"] for i in data["items"]} | set(data["rejected"]) | set(archive.get("rejected", [])) | archived

    feeds = resolve_feeds(active)

    def fetch(name):
        try:
            entries = read_feed(download(feeds[name]))
            if BACKFILL_DAYS and name in PAGED_FEEDS:
                entries += older_pages(name, feeds[name], entries)
            return name, entries, None
        except Exception as e:
            return name, [], e

    with cf.ThreadPoolExecutor(FETCH_WORKERS) as pool:
        results = list(pool.map(fetch, feeds))  # pool.map keeps the order of `feeds`
    failed = 0
    for source, entries, error in results:
        if error:
            failed += 1
            print(f"{source} failed: {error!r}"[:200])
            continue
        images = {e["link"]: e["image"] for e in entries}
        fresh = {e["link"]: e for e in entries}
        for i in data["items"] + archive["items"]:  # fill in stories saved earlier
            if i["source"] == source and images.get(i["link"]):
                i["image"] = images[i["link"]]
            e = fresh.get(i["link"]) if i["source"] == source else None
            if e and not i.get("attr"):          # the feed still has it: record its byline and links
                i.update(summary=e["blurb"], by=e["by"], links=e["links"], attr=1)
        added = 0
        for e in entries:
            title, link, blurb = e["title"], e["link"], e["blurb"]
            if not (title and link.startswith("https://")) or link in seen:
                continue
            if science_sources.off_topic(source, title, link):
                continue   # known non-science: never saved, and the model needn't read it
            if added >= MAX_NEW_PER_FEED and not (BACKFILL_DAYS and source in science_sources.LOCAL_SOURCES):
                break
            ts = e["time"] or int(time.time())
            seen.add(link)
            added += 1
            if not BAD.search(f"{title} {blurb}"):
                (data if day(ts) == today else archive)["items"].append(
                    {"source": source, "title": title, "link": link, "time": ts,
                     "summary": blurb, "track": True, "image": e["image"],
                     "by": e["by"], "links": e["links"], "attr": 1})
            elif day(ts) == today:
                data["rejected"].append(link)
    print(len(results) - failed, "feeds read,", failed, "failed")
    tag_untagged(data, archive)
    for i in data["items"] + archive["items"]:  # repair DOIs saved with junk on the end by earlier runs
        if i.get("doi"):
            i["doi"] = clean_doi(i["doi"])
    add_dois(data["items"] + archive["items"])
    add_authors(data["items"] + archive["items"])
    local_authors.add_local(data["items"] + archive["items"])
    mark_region(data["items"] + archive["items"])
    print(len(data["items"]), "stories,", len(data["rejected"]), "skipped")
    with open("news.json", "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
    with open("archive.json", "w", encoding="utf-8") as f:
        json.dump(archive, f, ensure_ascii=False, indent=1)
    with open("local.json", "w", encoding="utf-8") as f:
        json.dump({"items": local_stories(data["items"] + archive["items"])}, f, ensure_ascii=False, indent=1)

if __name__ == "__main__":
    main()
