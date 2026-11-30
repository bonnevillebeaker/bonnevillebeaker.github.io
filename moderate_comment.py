#!/usr/bin/env python3
"""
Auto-moderation for giscus comments. Run by .github/workflows/moderate-community.yml
whenever a Discussion comment is created or edited.

Rules:
  1. In the "Introductions" thread, only people in verified-users.txt may start a
     new comment. Anyone may reply. Other top-level comments are deleted.
  2. Comments containing profanity are deleted for EVERYONE, verified users included.
     The word list comes from the open-source 'better-profanity' package, so no
     offensive words live in this repo.
  3. Only verified users may use Markdown formatting, images or links. Comments from
     anyone else that contain any of these are deleted. Plain text is fine.
  4. When a verified user's new comment contains a link, the bot replies under it
     with a preview card (image, title, description) built from the page's
     Open Graph tags. Previews containing profanity are skipped.
"""
import re
import ipaddress
import json
import os
import socket
import sys
import urllib.request
from html.parser import HTMLParser
from urllib.parse import urljoin, urlparse

from better_profanity import profanity
from build_verified_theme import read_users

INTRO_TITLE = "Introductions"

FORMATTING = [re.compile(p, re.M | re.S) for p in (
    r"!\[[^\]]*\][(\[]",                      # ![alt](url) images
    r"<\s*/?\s*[a-zA-Z][^>]*>",                  # raw HTML, including <img>
    r"https?://\S+\.(?:png|jpe?g|gif|webp|svg)\b",   # bare image links
    r"user-attachments/",                       # GitHub-hosted uploads
    r"(?:https?://|ftp://|www\.)\S",             # any link, including bare URLs
    r"\b[\w.+-]+@[\w-]+\.[\w.-]+",              # email addresses (GitHub auto-links these)
    r"\[[^\]]+\]\([^)]+\)",                     # [text](url) links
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


def uses_formatting(text):
    return any(rx.search(text) for rx in FORMATTING)

URL_RE = re.compile(r"https?://[^\s<>)\]]+")
IMAGE_EXT = re.compile(r"\.(?:png|jpe?g|gif|webp|svg)(?:\?.*)?$", re.I)


def gql(query, variables):
    req = urllib.request.Request(
        "https://api.github.com/graphql",
        data=json.dumps({"query": query, "variables": variables}).encode(),
        headers={"Authorization": f"Bearer {os.environ['GITHUB_TOKEN']}",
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

reason = None
if profanity.contains_profanity(body):
    reason = "profanity"
elif discussion["title"].strip().lower() == INTRO_TITLE.lower() and not is_reply and not is_verified:
    reason = "top-level comment in Introductions from a non-verified user"
elif not is_verified and uses_formatting(body):
    reason = "Markdown, image or link from a non-verified user"

if reason:
    gql("mutation($id:ID!){deleteDiscussionComment(input:{id:$id}){clientMutationId}}",
        {"id": comment["node_id"]})
    print(f"Deleted comment by {author} ({reason}).")
    sys.exit(0)

# ---- Link previews: only for new comments from verified users ----
if not is_verified or event.get("action") != "created":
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
