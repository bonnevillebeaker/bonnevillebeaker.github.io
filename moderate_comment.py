#!/usr/bin/env python3
"""
Auto-moderation for giscus comments. Run by .github/workflows/moderate-community.yml
whenever a Discussion comment is created or edited.

Rules:
  1. In the "Introductions" and "Research Sharing" threads, only people in
     verified-users.txt may start a new comment. Anyone may reply. Other top-level
     comments are deleted (no strike).
  2. Comments containing profanity are deleted for EVERYONE, verified users included.
     The word list comes from the open-source 'better-profanity' package, so no
     offensive words live in this repo.
  3. Only verified users may use Markdown formatting, images or links. Comments from
     anyone else that contain any of these are deleted. Plain text is fine.
  4. When a verified user's new comment contains a link, the bot replies under it
     with a preview card (image, title, description) built from the page's
     Open Graph tags. Previews containing profanity are skipped.
  5. Strikes: automatic removals for profanity, or for two or more links in one comment,
     add one strike to the author in strikes.txt. Removals for images, formatting, a single
     link, or a non-verified top-level post in Introductions or Research Sharing do not. The first two strikes are graces. At 3 strikes the user is silenced and
     ALL of their comments and replies are removed automatically. To restore someone,
     set their number in strikes.txt to 0 (or delete their line). The repository
     owner is never given strikes. Harassment is handled manually.
  6. When a verified user's comment ends in "(formal)", its ID is saved in
     formal-comments.txt and the theme is rebuilt, so that comment gets a teal
     "Official" badge. The visible "(formal)" is then swapped for a hidden
     <!-- formal --> note. Editing that note out removes the badge.
"""
import re
import ipaddress
import json
import os
import pathlib
import socket
import sys
import urllib.request
from html.parser import HTMLParser
from urllib.parse import urljoin, urlparse

from better_profanity import profanity
from build_verified_theme import FORMAL_FILE, main as build_theme, read_formal, read_users

# Lowercase thread titles where only verified users may start a post. Anyone may reply.
VERIFIED_POSTS_TITLES = {"introductions", "research sharing"}

# Images: removed, but NOT a strike.
IMAGES = [re.compile(p, re.I) for p in (
    r"!\[[^\]]*\][(\[]",                       # ![alt](url)
    r"<\s*img\b",                               # <img ...>
    r"https?://\S+\.(?:png|jpe?g|gif|webp|svg)\b",   # bare image links
    r"user-attachments/",                        # GitHub-hosted uploads
)]

# Other formatting: removed, but NOT a strike.
FORMATTING = [re.compile(p, re.M | re.S) for p in (
    r"<(?!\s*(?:https?|ftp)://)\s*/?\s*[a-zA-Z][^>]*>",  # raw HTML (not <https://...>)
    r"^\s{0,3}\[[^\]]+\]:\s*\S+",               # [ref]: url definitions
    r"^\s{0,3}#{1,6}\s",                       # headings
    r"(?:\*\*|__)\S(?:.*?\S)?(?:\*\*|__)",       # **bold** / __bold__
    r"(?<![\w*_])([*_])\S(?:[^\n]*?\S)?\1(?![\w*_])",  # *italic* / _italic_
    r"~~[^\n]+?~~",                            # ~~strikethrough~~
    r"`",                                       # code
    r"^\s{0,3}(?:[-*+]|\d+[.)])\s+\S",           # lists
    r"^\s{0,3}>",                               # quotes
    r"^\s*\|.*\|",                              # tables
    r"^\s{0,3}(?:-{3,}|\*{3,}|_{3,})\s*$",       # horizontal rules
)]

# One match per link: [text](url), bare URL, or email address.
LINK_RX = re.compile(
    r"\[[^\]]+\]\([^)]+\)"
    r"|(?:https?://|ftp://|www\.)[^\s<>)\]]+"
    r"|\b[\w.+-]+@[\w-]+\.[\w.-]+")


def check_formatting(text):
    """None = fine. "strike" = two or more links (removed, strike).
    "removed" = an image, formatting or a single link (removed, no strike)."""
    links = len(LINK_RX.findall(text))
    if links >= 2:
        return "strike"
    if links == 1 or any(rx.search(text) for rx in IMAGES) or any(rx.search(text) for rx in FORMATTING):
        return "removed"
    return None


URL_RE = re.compile(r"https?://[^\s<>)\]]+")
IMAGE_EXT = re.compile(r"\.(?:png|jpe?g|gif|webp|svg)(?:\?.*)?$", re.I)


def gql(query, variables, token=None):
    req = urllib.request.Request(
        "https://api.github.com/graphql",
        data=json.dumps({"query": query, "variables": variables}).encode(),
        headers={"Authorization": f"Bearer {token or os.environ['GITHUB_TOKEN']}",
                 "Content-Type": "application/json"},
    )
    result = json.load(urllib.request.urlopen(req))
    if "errors" in result:
        sys.exit(f"GitHub API error: {result['errors']}")
    return result["data"]


class MetaParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.meta, self.title, self._in_title = {}, "", False

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == "meta":
            key = (a.get("property") or a.get("name") or "").lower()
            if key and a.get("content") and key not in self.meta:
                self.meta[key] = a["content"].strip()
        elif tag == "title":
            self._in_title = True

    def handle_endtag(self, tag):
        if tag == "title":
            self._in_title = False

    def handle_data(self, data):
        if self._in_title:
            self.title += data


def host_is_public(url):
    try:
        host = urlparse(url).hostname
        for info in socket.getaddrinfo(host, None):
            ip = ipaddress.ip_address(info[4][0])
            if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved:
                return False
        return True
    except Exception:
        return False


def fetch_preview(url):
    if not host_is_public(url):
        return None
    req = urllib.request.Request(url, headers={
        "User-Agent": "Mozilla/5.0 (compatible; BonnevilleBeakerBot/1.0; link preview)",
        "Accept": "text/html"})
    try:
        with urllib.request.urlopen(req, timeout=10) as r:
            if "html" not in r.headers.get("Content-Type", ""):
                return None
            raw = r.read(500_000)
            final = r.geturl()
            charset = r.headers.get_content_charset() or "utf-8"
        try:
            text = raw.decode(charset, errors="replace")
        except LookupError:
            text = raw.decode("utf-8", errors="replace")
        parser = MetaParser()
        parser.feed(text)
    except Exception:
        return None
    m = parser.meta
    title = m.get("og:title") or m.get("twitter:title") or parser.title.strip()
    if not title:
        return None
    image = m.get("og:image") or m.get("twitter:image") or ""
    return {
        "title": title,
        "desc": m.get("og:description") or m.get("twitter:description") or m.get("description") or "",
        "image": urljoin(final, image) if image else "",
        "site": m.get("og:site_name") or urlparse(final).netloc,
    }


def esc(text, limit):
    text = " ".join(text.split())
    if len(text) > limit:
        text = text[:limit - 1].rstrip() + "\u2026"
    text = re.sub(r"([\\`*_\[\]<>|#~])", r"\\\1", text)
    return text.replace("@", "@\u200b")


def card(url, pv):
    safe_url = url.replace('"', "%22")
    out = []
    img = pv["image"]
    if img.startswith("https://"):
        img = img.replace('"', "%22").replace("<", "%3C").replace(">", "%3E").replace(" ", "%20")
        out.append(f'> <img src="{img}" width="360" alt="">')
        out.append(">")
    out.append(f"> **[{esc(pv['title'], 120)}]({safe_url})**")
    if pv["desc"]:
        out += [">", f"> {esc(pv['desc'], 220)}"]
    out += [">", f"> <sub>{esc(pv['site'], 60)}</sub>"]
    return "\n".join(out)


STRIKES_FILE = pathlib.Path(__file__).resolve().parent / "strikes.txt"
SILENCE_AT = 3
STRIKES_HEADER = """# Strikes (maintained automatically by moderate_comment.py)
#
# One person per line, written as:   github-username, number-of-strikes
#
#   - Each automatic removal adds 1. The first two strikes are a grace period.
#   - At 3 or more, ALL of that person's comments and replies are removed.
#   - To restore someone, set their number to 0 or delete their line, then commit.
#   - The repository owner is never given strikes.
#
"""


def read_strikes():
    strikes = {}
    if STRIKES_FILE.exists():
        for raw in STRIKES_FILE.read_text(encoding="utf-8-sig").splitlines():
            line = raw.strip()
            if not line or line.startswith("#"):
                continue
            user, _, num = line.partition(",")
            try:
                strikes[user.strip().lower()] = int(num.strip())
            except ValueError:
                pass
    return strikes


def write_strikes(strikes):
    lines = [f"{u}, {n}" for u, n in sorted(strikes.items()) if n > 0]
    STRIKES_FILE.write_text(STRIKES_HEADER + "\n".join(lines) + ("\n" if lines else ""),
                            encoding="utf-8")


FORMAL_RX = re.compile(r"\(\s*formal\s*\)[\s.!*_]*\Z", re.I)   # what people type
FORMAL_NOTE = "<!-- formal -->"                                  # what the bot leaves, invisible on the page
FORMAL_NOTE_RX = re.compile(r"<!--\s*formal\s*-->\s*\Z", re.I)


def hide_marker(text):
    """Swap a visible "(formal)" at the end for the hidden note."""
    # "(formal)" on its own in bold/italics: drop the asterisks too
    new, n = re.subn(r"\s*(\*\*|__|\*|_)\(\s*formal\s*\)\1(?=[\s.!]*\Z)", "", text, flags=re.I)
    if not n:
        new = re.sub(r"\s*\(\s*formal\s*\)(?=[\s.!*_]*\Z)", "", text, flags=re.I)
    return new.rstrip() + "\n\n" + FORMAL_NOTE


FORMAL_HEADER = """# Comments made in an official capacity (maintained automatically by moderate_comment.py)
#
# One comment per line, written as:   comment-id, github-username
# A verified member's comment is listed here when its text ends in (formal).
#
"""


def set_formal(comment_id, user, is_formal):
    """Add or remove a comment, and rebuild the theme only if something changed."""
    formal = read_formal()
    if (comment_id in formal) == is_formal:
        return
    if is_formal:
        formal[comment_id] = user.lower()
    else:
        del formal[comment_id]
    FORMAL_FILE.write_text(
        FORMAL_HEADER + "".join(f"{i}, {u}\n" for i, u in sorted(formal.items())),
        encoding="utf-8")
    build_theme()
    print(f"Comment {comment_id} by {user} is " + ("now" if is_formal else "no longer") + " formal.")


event = json.load(open(os.environ["GITHUB_EVENT_PATH"], encoding="utf-8"))
comment = event["comment"]
discussion = event["discussion"]
author = comment["user"]["login"]

if comment["user"].get("type") == "Bot":
    sys.exit(0)

verified = {u.lower() for u, _ in read_users()}
is_verified = author.lower() in verified
is_reply = comment.get("parent_id") is not None

body = comment.get("body", "")
profanity.load_censor_words()

owner = event["repository"]["owner"]["login"].lower()
key = author.lower()
strikes = read_strikes()
silenced = strikes.get(key, 0) >= SILENCE_AT and key != owner

reason, gives_strike = None, True
if silenced:
    reason, gives_strike = "silenced user", False
elif profanity.contains_profanity(body):
    reason = "profanity"
elif discussion["title"].strip().lower() in VERIFIED_POSTS_TITLES and not is_reply and not is_verified:
    reason, gives_strike = f"top-level comment in {discussion['title']} from a non-verified user", False
elif not is_verified and check_formatting(body):
    reason = "link, image or formatting from a non-verified user"
    gives_strike = check_formatting(body) == "strike"

typed_formal = bool(FORMAL_RX.search(body))
is_formal = is_verified and not reason and (typed_formal or bool(FORMAL_NOTE_RX.search(body)))
set_formal(comment["id"], author, is_formal)

if is_formal and typed_formal and not os.environ.get("RETRY"):
    try:
        # Use the text as it is right now, in case it was edited since this run started
        now = gql("query($id:ID!){node(id:$id){... on DiscussionComment{body}}}",
                  {"id": comment["node_id"]})["node"]["body"]
        if FORMAL_RX.search(now):
            gql("mutation($id:ID!,$b:String!){updateDiscussionComment(input:{commentId:$id,body:$b}){comment{id}}}",
                {"id": comment["node_id"], "b": hide_marker(now)},
                # GitHub doesn't let the built-in token edit people's comments, so this uses
                # the EDIT_TOKEN secret (a personal token with only Discussions access)
                token=os.environ.get("EDIT_TOKEN"))
            print("Hid the (formal) text.")
    except (Exception, SystemExit) as e:   # the badge matters more, so carry on
        print(f"::warning::Could not hide the (formal) text: {e}"
              + ("" if os.environ.get("EDIT_TOKEN") else " (the EDIT_TOKEN secret is not set)"))

if reason:
    if gives_strike and key != owner:
        strikes[key] = strikes.get(key, 0) + 1
        write_strikes(strikes)
        print(f"{author} now has {strikes[key]} strike(s)"
              + (" and is silenced." if strikes[key] >= SILENCE_AT else "."))
    if not os.environ.get("RETRY"):  # a retry only re-applies the strike; the comment is already gone
        gql("mutation($id:ID!){deleteDiscussionComment(input:{id:$id}){clientMutationId}}",
            {"id": comment["node_id"]})
        print(f"Deleted comment by {author} ({reason}).")
    sys.exit(0)

# ---- Link previews: only for new comments from verified users ----
# (a retry only re-applies saved files; the preview is already posted)
if not is_verified or event.get("action") != "created" or os.environ.get("RETRY"):
    sys.exit(0)

urls = []
for u in URL_RE.findall(body):
    u = u.rstrip(".,;:!?'\"")
    if u not in urls and not IMAGE_EXT.search(u):
        urls.append(u)

cards = []
for u in urls[:3]:
    pv = fetch_preview(u)
    if not pv:
        continue
    if profanity.contains_profanity(" ".join([pv["title"], pv["desc"], pv["site"]])):
        continue
    cards.append(card(u, pv))

if not cards:
    sys.exit(0)

# Replies must attach to the top-level comment, so look that up if needed.
reply_to = comment["node_id"]
if is_reply:
    data = gql("query($id:ID!){node(id:$id){... on DiscussionComment{replyTo{id}}}}",
               {"id": comment["node_id"]})
    reply_to = ((data.get("node") or {}).get("replyTo") or {}).get("id") or reply_to

gql("mutation($d:ID!,$r:ID!,$b:String!){addDiscussionComment(input:{discussionId:$d,replyToId:$r,body:$b}){comment{id}}}",
    {"d": discussion["node_id"], "r": reply_to, "b": "\n\n---\n\n".join(cards)})
print(f"Posted {len(cards)} link preview(s) for {author}.")
