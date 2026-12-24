"""Strip anything science_sources.py does not allow from the published JSON.

Run after fetch_news.py and before the commit. If this fails, nothing is committed.
  - unknown or held source: the item is removed
  - summary not allowed: blanked
  - summary whose required credit cannot be given (no byline where one is required, or saved before
    bylines and links were recorded for a source that needs them): blanked
  - every remaining summary gets a "credit" entry: exactly what the page must show beside it
  - a source with a storage limit (STORE_MAX): only its newest stories, counted across all the files
    together, are kept; older ones are removed (embed_stories.py then drops their vectors)
  - image: always blanked unless the source allows thumbnails AND image_ok() passes
"""
import json
import os
import sys

from science_sources import STORE_MAX, allowed

FILES = ["news.json", "archive.json", "local.json"]


def image_ok(item):
    """No per-image credit/licence check exists yet, so no image passes."""
    return False


def credit(a, item):
    """What the page shows next to a summary, built only from the source's rules and the feed's own data."""
    c = {"t": a.get("prefix", "") + a["credit"]}
    if a.get("byline") and item.get("by"):
        c["by"] = a.get("by_fmt", "By {by}").format(by=item["by"])
    if a.get("license"):
        c["lic"] = list(a["license"])
    for k in ("origin", "cta"):
        if a.get(k):
            c[k] = a[k]
    if a.get("credit_links"):
        c["cl"] = 1
    return c


def items_of(node):
    """Every story dict in a file, wherever it sits."""
    if isinstance(node, list):
        for child in node:
            yield from items_of(child)
    elif isinstance(node, dict):
        if "source" in node and "link" in node:
            yield node
        for v in node.values():
            if isinstance(v, (list, dict)):
                yield from items_of(v)


def storage_keep(datas):
    """For each source with a storage limit, the links of its newest stories across all files."""
    keep = {}
    for source, limit in STORE_MAX.items():
        newest = {}
        for data in datas:
            for i in items_of(data):
                if i["source"] == source:
                    newest[i["link"]] = max(newest.get(i["link"], 0), i.get("time") or 0)
        keep[source] = set(sorted(newest, key=lambda l: -newest[l])[:limit])
    return keep


KEEP = {}


def clean(node, counts):
    if isinstance(node, list):
        kept = []
        for child in node:
            if isinstance(child, dict) and "source" in child and allowed(child["source"]) is None:
                counts["removed"] += 1
                continue
            if (isinstance(child, dict) and child.get("source") in KEEP and "link" in child
                    and child["link"] not in KEEP[child["source"]]):
                counts["over_limit"] += 1
                continue
            kept.append(clean(child, counts))
        return kept
    if not isinstance(node, dict):
        return node
    node = {k: clean(v, counts) for k, v in node.items()}
    if "source" in node and "link" in node:
        rules = allowed(node["source"]) or {}
        if node.get("summary") and not rules.get("summary"):
            node["summary"] = ""
            counts["summaries"] += 1
        a = rules.get("attrib") or {}
        if node.get("summary") and ((a.get("gate") and not node.get("attr"))
                                    or (a.get("byline") == "required" and not node.get("by"))):
            node["summary"] = ""
            counts["uncredited"] += 1
        if node.get("summary"):
            node["credit"] = credit(a, node)
            if not a.get("links"):
                node.pop("links", None)
        else:
            node.pop("credit", None)
            node.pop("links", None)
        if node.get("image") and not (rules.get("thumbnail_check") and image_ok(node)):
            node["image"] = ""
            counts["images"] += 1
    return node


def main(paths):
    datas = {}
    for path in paths:
        if os.path.exists(path):
            with open(path, encoding="utf-8") as f:
                datas[path] = json.load(f)
    KEEP.clear()
    KEEP.update(storage_keep(datas.values()))
    for path in paths:
        if not os.path.exists(path):
            continue
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
        counts = dict(removed=0, over_limit=0, summaries=0, uncredited=0, images=0)
        data = clean(data, counts)
        if any(counts.values()):
            with open(path, "w", encoding="utf-8") as f:
                json.dump(data, f, ensure_ascii=False, indent=1)
        print(path, counts)


if __name__ == "__main__":
    main(sys.argv[1:] or FILES)
