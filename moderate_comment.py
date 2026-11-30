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
"""
import re
import json
import os
import sys
import urllib.request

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

if not reason:
    sys.exit(0)

req = urllib.request.Request(
    "https://api.github.com/graphql",
    data=json.dumps({
        "query": "mutation($id:ID!){deleteDiscussionComment(input:{id:$id}){clientMutationId}}",
        "variables": {"id": comment["node_id"]},
    }).encode(),
    headers={"Authorization": f"Bearer {os.environ['GITHUB_TOKEN']}",
             "Content-Type": "application/json"},
)
result = json.load(urllib.request.urlopen(req))
if "errors" in result:
    sys.exit(f"Delete failed: {result['errors']}")
print(f"Deleted comment by {author} ({reason}).")
