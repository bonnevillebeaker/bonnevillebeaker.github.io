#!/usr/bin/env python3
"""
Builds giscus-theme.css from verified-users.txt.

Giscus shows comments inside its own iframe, so the only way to change how
comments look is a CSS theme file. CSS can't read a text file, so this script
turns verified-users.txt into CSS. GitHub runs it automatically whenever
verified-users.txt changes (see .github/workflows/verified-theme.yml), or you
can run it yourself:   python3 build_verified_theme.py
"""
import hashlib
import pathlib
import re
import sys
from urllib.parse import urlparse

ROOT = pathlib.Path(__file__).resolve().parent
SRC = ROOT / "verified-users.txt"
OUT = ROOT / "giscus-theme.css"
FORMAL_FILE = ROOT / "formal-comments.txt"   # kept up to date by moderate_comment.py

USERNAME_RE = re.compile(r"^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$")

# Pictures inside comments are never taller than this many pixels.
# Roughly 1.5x the height of the smallest (one-line) comment. Raise or lower to taste.
IMAGE_MAX_HEIGHT_PX = 160

# Teal badge in the top right of a post or reply that ends in (formal), for verified users
# with an institution. Hovering shows the sentence, with the institution on the line below.
# Messages without the badge are covered by the statement in the rules on Community.html.
FORMAL_BADGE = "Official"
FORMAL_TEXT = "Speaking in an official capacity for:"
FORMAL_COLOR = "#2DABBA"


def read_users():
    users = {}  # lowercase username -> (username, real name or "")
    text = SRC.read_text(encoding="utf-8-sig")
    for n, raw in enumerate(text.splitlines(), 1):
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        head = line.split(";")[0]          # anything after a ";" is a profile link (see read_links)
        user, _, name = head.partition(",")
        user, name = user.strip(), name.strip()
        if not USERNAME_RE.match(user):
            sys.exit(f"verified-users.txt line {n}: '{user}' is not a valid GitHub username "
                     "(letters, numbers and hyphens only). Format is: username, Real Name")
        if user.lower() in users:
            print(f"Note: '{user}' is listed twice; using the last entry.")
        users[user.lower()] = (user, name)
    return list(users.values())


# ---- Profile links: small clickable icons at the end of a verified member's comments ----
# In verified-users.txt, links follow the label, each after a ";", written  name: address
#   bonnevillebeaker, Coleman Nielsen - PhD | Thermo Fisher Scientific; linkedin: "https://www.linkedin.com/in/..."
# Quotes are optional. Only the names below are used, only https addresses on that site are
# accepted (an ORCID iD on its own, like 0000-0002-1825-0097, works too), and a member
# with no links gets no icons. moderate_comment.py adds the icons to each new or edited
# comment; refresh_profile_links.py updates older comments when this list changes.
SITE = "https://bonnevillebeaker.com"
ICON_DIR = ROOT / "icons"          # icons/<name>.png, or icons/<name>.svg if there is no .png
ICON_HEIGHT_PX = 18
PROFILE_SITES = {                  # name: (label, allowed hosts), in the order the icons appear
    "linkedin":  ("LinkedIn",       ("linkedin.com",)),
    "orcid":     ("ORCID",          ("orcid.org",)),
    "scholar":   ("Google Scholar", ("scholar.google.com",)),
    "youtube":   ("YouTube",        ("youtube.com", "youtu.be")),
    "facebook":  ("Facebook",       ("facebook.com", "fb.com")),
    "instagram": ("Instagram",      ("instagram.com",)),
}
NAME_ALIASES = {"google scholar": "scholar", "googlescholar": "scholar", "google-scholar": "scholar"}
ORCID_ID = re.compile(r"^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$")
LINKS_START, LINKS_END = "<!-- bb-links -->", "<!-- /bb-links -->"
LINKS_BLOCK_RX = re.compile(r"\s*<!--\s*bb-links\s*-->.*?<!--\s*/bb-links\s*-->\s*", re.S | re.I)


def clean_link(name, value):
    """A safe https address for this site, or None."""
    value = value.strip().strip('"\'\u201c\u201d\u2018\u2019\u00ab\u00bb').strip()   # straight or curly quotes
    if name == "orcid" and ORCID_ID.match(value):
        value = "https://orcid.org/" + value
    if value and "://" not in value:
        value = "https://" + value
    if not value or re.search(r'[\s<>"\'`\\]', value):
        return None
    try:
        u = urlparse(value)
        host = (u.hostname or "").lower()
        if u.scheme != "https" or u.username or u.password or u.port:
            return None
    except ValueError:         # a malformed address, such as a bad port
        return None
    if not any(host == h or host.endswith("." + h) for h in PROFILE_SITES[name][1]):
        if not (name == "scholar" and re.fullmatch(r"scholar\.google\.[a-z]{2,3}(\.[a-z]{2})?", host)):
            return None
    # Drop tracking codes that apps add to shared links (utm_source=share_via and the like)
    q = [p for p in u.query.split("&") if p and not p.lower().startswith(("utm_", "trk=", "fbclid=", "igsh=", "si="))]
    return u._replace(query="&".join(q), fragment="").geturl()


def read_links():
    """{lowercase username: [(name, address), ...]} in PROFILE_SITES order."""
    out = {}
    if not SRC.exists():
        return out
    for n, raw in enumerate(SRC.read_text(encoding="utf-8-sig").splitlines(), 1):
        line = raw.strip()
        if not line or line.startswith("#") or ";" not in line:
            continue
        head, *fields = line.split(";")
        user = head.partition(",")[0].strip().lower()
        found = {}
        for f in fields:
            name, sep, value = f.partition(":")
            name = name.strip().strip('"\u201c\u201d').lower()
            name = NAME_ALIASES.get(name, name)
            if not sep or name not in PROFILE_SITES:
                if f.strip():
                    print(f"Note: verified-users.txt line {n}: skipped '{name or f.strip()[:20]}' (unknown link name).")
                continue
            url = clean_link(name, value)
            if url:
                found[name] = url
            else:
                print(f"Note: verified-users.txt line {n}: skipped the {name} link (not an https address on that site).")
        if found:
            out[user] = [(k, found[k]) for k in PROFILE_SITES if k in found]
    return out


def icon_url(name):
    """The icon's address, with a version number that changes when the file does."""
    for ext in ("png", "svg"):
        f = ICON_DIR / f"{name}.{ext}"
        if f.exists():
            v = hashlib.sha1(f.read_bytes()).hexdigest()[:8]
            return f"{SITE}/icons/{name}.{ext}?v={v}"
    return None


def links_block(user, links=None):
    """The icon row for this member's comments, or "" if they shared no links."""
    links = (read_links() if links is None else links).get(user.lower(), [])
    items = []
    for name, url in links:
        img = icon_url(name)
        if not img:
            continue
        label = PROFILE_SITES[name][0]
        items.append(f'<a href="{url.replace("&", "&amp;")}" title="{label}"><img src="{img}" height="{ICON_HEIGHT_PX}" '
                     f'alt="{label} profile"></a>')
    if not items:
        return ""
    return f'{LINKS_START}\n<p align="right">{" ".join(items)}</p>\n{LINKS_END}'


def strip_links(text):
    """The comment without its icon row."""
    return LINKS_BLOCK_RX.sub("\n\n", text).strip()


def current_links(text):
    m = LINKS_BLOCK_RX.search(text)
    return m.group(0).strip() if m else ""


def with_links(text, block):
    """text (without an icon row) with this icon row at the end."""
    return text.rstrip() + ("\n\n" + block if block else "")


# In verified-users.txt, " | " in a label starts a new line under the name, e.g.
#   bonnevillebeaker, Coleman Nielsen - PhD, Proteomics Scientist | Thermo Fisher Scientific
# shows the institution on its own line.
LINE_BREAK = " | "


def css_string(s):
    s = "".join(ch for ch in s if ch.isprintable())
    parts = [p.strip().replace("\\", "\\\\").replace('"', '\\"') for p in s.split(LINE_BREAK)]
    # \A is a CSS line break; the space after it ends the escape and is not shown.
    return "\\A ".join(p for p in parts if p)


def institution(label):
    """The part after the last " | ", or "" if there isn't one."""
    return label.rpartition(LINE_BREAK)[2].strip() if LINE_BREAK in label else ""


def read_formal():
    """formal-comments.txt as {comment id: lowercase username}."""
    formal = {}
    if FORMAL_FILE.exists():
        for raw in FORMAL_FILE.read_text(encoding="utf-8-sig").splitlines():
            cid, _, user = raw.partition(",")
            cid, user = cid.strip(), user.strip()
            if cid.isdigit() and USERNAME_RE.match(user):
                formal[int(cid)] = user.lower()
    return formal


def capacity_css(users):
    """The "Official" badge and its hover text, for messages that end in (formal)."""
    by_user = {}
    for cid, user in sorted(read_formal().items()):
        by_user.setdefault(user, []).append(cid)

    HEADERS = ":is(.gsc-comment-header, .gsc-reply-header)"
    formal = []   # (selector, institution)
    for u, label in users:
        ids, place = by_user.get(u.lower()), institution(label)
        if ids and place:
            links = ", ".join(f'a[href$="#discussioncomment-{i}"]' for i in ids)
            formal.append((f'{HEADERS}:has(a[href="https://github.com/{u}" i]):has({links})', place))
    if not formal:
        return ""

    def rule(suffix, body):
        return ",\n".join(h + suffix for h, _ in formal) + " {\n" + body + "}\n"

    return "\n".join([
        "/* \"Official\" badge, top right of messages that end in (formal).\n"
        "   ::after is the badge, ::before is the sentence shown on hover. */\n" +
        # Only the badge itself reacts to the mouse, not the empty space around it
        rule("", "  position: relative;\n  pointer-events: none;\n") +
        f"{HEADERS} > * {{ pointer-events: auto; }}\n",
        rule("::after", f"""  content: "{css_string(FORMAL_BADGE)}";
  pointer-events: auto;
  cursor: pointer;
  flex: 0 0 auto;
  align-self: flex-start;
  margin-left: auto;
  padding: 1px 8px;
  border: 1px solid currentColor;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 700;
  line-height: 16px;
  white-space: nowrap;
  color: {FORMAL_COLOR};
"""),
        rule("::before", f"""  position: absolute;
  top: 32px;
  right: 8px;
  z-index: 20;
  max-width: calc(100% - 16px);
  padding: 6px 10px;
  border: 1px solid #d0d7de;
  border-radius: 6px;
  background: #fff;
  box-shadow: 0 3px 10px rgba(0, 0, 0, .15);
  font-size: 12px;
  font-weight: 700;
  line-height: 1.4;
  text-align: right;
  white-space: pre-line;
  color: {FORMAL_COLOR};
  visibility: hidden;
"""),
        f"{HEADERS}:hover:not(:has(:hover))::before {{ visibility: visible !important; }}\n",
        "\n".join(f'{h}::before {{ content: "{css_string(FORMAL_TEXT + LINE_BREAK + place)}"; }}'
                  for h, place in formal) + "\n"])


def main():
    users = read_users()

    def comment_link(u):
        return f'.gsc-comment-author-avatar[href="https://github.com/{u}" i]'

    def reply_link(u):
        return f'.gsc-reply-author a[href="https://github.com/{u}" i]'

    def joined(items):
        return ",\n".join(items)

    named = [(u, n) for u, n in users if n]

    parts = []
    parts.append('@charset "UTF-8";')
    parts.append("""/* ==========================================================
   The Bonneville Beaker: custom giscus theme
   GENERATED by build_verified_theme.py from verified-users.txt.
   Do not edit this file by hand; edit verified-users.txt instead.
   ========================================================== */
@import url("https://giscus.app/themes/light.css");
""")

    parts.append(f"""/* Pictures in comments: kept small */
.markdown img:not(.emoji),
.gsc-comment-content img:not(.emoji),
.gsc-reply-content img:not(.emoji) {{
  width: auto !important;
  height: auto !important;
  max-width: 100% !important;
  max-height: {IMAGE_MAX_HEIGHT_PX}px !important;
  object-fit: contain;
  border-radius: 6px;
}}
""")

    alts = ", ".join(f'img[alt="{lab} profile"]' for lab, _ in PROFILE_SITES.values())
    parts.append(f"""/* Profile icons at the end of a verified member's comment (added by moderate_comment.py).
   Right-aligned on their own line; each icon has a larger invisible tap area on touch screens. */
.markdown p[align="right"]:has(> a > :is({alts})) {{
  text-align: right;
  margin: 8px 0 0 !important;
  line-height: 1;
}}
.markdown p[align="right"] > a:has(> :is({alts})) {{
  display: inline-block;
  padding: 3px;
  margin-left: 4px;
  border-radius: 4px;
  text-decoration: none !important;
}}
.markdown p[align="right"] > a > :is({alts}) {{
  width: auto !important;
  height: {ICON_HEIGHT_PX}px !important;
  max-height: {ICON_HEIGHT_PX}px !important;
  border-radius: 3px;
  vertical-align: middle;
  display: block;
}}
@media (pointer: coarse) {{
  .markdown p[align="right"] > a:has(> :is({alts})) {{ padding: 8px; margin-left: 0; }}
  .markdown p[align="right"]:has(> a > :is({alts})) {{ margin: 2px -8px -8px 0 !important; }}
}}
""")

    parts.append("""/* Hide the "edited" label (still shown on GitHub) */
.gsc-comment-edited,
.gsc-reply-edited {
  display: none !important;
}
""")

    if users:
        badge = []
        for u, _ in users:
            badge.append(f"{comment_link(u)} > span.link-primary::after")
            badge.append(f"{reply_link(u)} > span.link-primary::after")
        parts.append("/* Check mark next to each verified username */\n" + joined(badge) + """ {
  content: "\\2713";
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  margin-left: 6px;
  border-radius: 50%;
  background: #2DABBA;
  color: #fff;
  font-size: 10px;
  font-weight: 700;
  line-height: 1;
  flex: 0 0 auto;
  vertical-align: middle;
}
""")

    if named:
        links = []
        for u, _ in named:
            links.append(comment_link(u))
            links.append(reply_link(u))
        parts.append("/* Real name on a second line under the username */\n" + joined(links) + """ {
  display: grid;
  column-gap: 0;
  justify-items: start;
  align-items: center;
}
""")
        parts.append("/* Comments: avatar on the left spanning both lines */\n" +
                     joined(f"{comment_link(u)} > img" for u, _ in named) + """ {
  grid-column: 1;
  grid-row: 1 / span 2;
}
""")
        parts.append(joined(f"{comment_link(u)} > span.link-primary" for u, _ in named) + """ {
  grid-column: 2;
  grid-row: 1;
}
""")
        parts.append(joined(f"{comment_link(u)}::after" for u, _ in named) + """ {
  grid-column: 2;
  grid-row: 2;
}
""")
        parts.append("/* Style of the real-name line */\n" +
                     joined(f"{l}::after" for l in links) + """ {
  display: block;
  margin-top: 1px;
  font-size: 12px;
  font-weight: 400;
  line-height: 1.2;
  color: #57606a;
  white-space: pre-line;
}
""")
        parts.append("/* The real names themselves */\n" + "\n".join(
            f'{comment_link(u)}::after,\n{reply_link(u)}::after {{ content: "{css_string(n)}"; }}'
            for u, n in named) + "\n")

    if users:
        parts.append("""/* Replies: match the gap after the check mark to the 6px gap before it */
.gsc-reply-author a[href^="https://github.com/"]::after {
  margin-left: 6px;
}
""")

    capacity = capacity_css(users)
    if capacity:
        parts.append(capacity)

    OUT.write_text("\n".join(parts), encoding="utf-8")
    print(f"Wrote {OUT.name}: {len(users)} verified user(s), {len(named)} with a real name.")


if __name__ == "__main__":
    main()
