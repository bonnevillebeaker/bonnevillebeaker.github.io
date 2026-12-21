"""Strip anything science_sources.py does not allow from the published JSON.

Run after fetch_news.py and before the commit. If this fails, nothing is committed.
  - unknown or held source: the item is removed
  - summary not allowed: blanked
  - image: always blanked unless the source allows thumbnails AND image_ok() passes
"""
import json
import os
import sys

from science_sources import allowed

FILES = ["news.json", "archive.json", "local.json"]


def image_ok(item):
    """No per-image credit/licence check exists yet, so no image passes."""
    return False


def clean(node, counts):
    if isinstance(node, list):
        kept = []
        for child in node:
            if isinstance(child, dict) and "source" in child and allowed(child["source"]) is None:
                counts["removed"] += 1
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
        if node.get("image") and not (rules.get("thumbnail_check") and image_ok(node)):
            node["image"] = ""
            counts["images"] += 1
    return node


def main(paths):
    for path in paths:
        if not os.path.exists(path):
            continue
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
        counts = dict(removed=0, summaries=0, images=0)
        data = clean(data, counts)
        if any(counts.values()):
            with open(path, "w", encoding="utf-8") as f:
                json.dump(data, f, ensure_ascii=False, indent=1)
        print(path, counts)


if __name__ == "__main__":
    main(sys.argv[1:] or FILES)
