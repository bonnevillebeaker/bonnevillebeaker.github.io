#!/usr/bin/env python3
"""Count the comments on each news story's Discussion and write comments.json.

Run by .github/workflows/update-comment-counts.yml. News threads are the
Discussions whose title is a story link (giscus titles them with the link),
so Community topics like "Introductions" are skipped. Deleted and hidden
comments are not counted; replies are.
"""
import json
import os
import urllib.request

QUERY = """query($owner:String!,$name:String!,$after:String){
  repository(owner:$owner,name:$name){
    discussions(first:25,after:$after){
      pageInfo{hasNextPage endCursor}
      nodes{
        title
        comments(first:50){
          nodes{
            deletedAt isMinimized
            replies(first:50){nodes{deletedAt isMinimized}}
          }
        }
      }
    }
  }
}"""


def gql(variables):
    req = urllib.request.Request(
        "https://api.github.com/graphql",
        data=json.dumps({"query": QUERY, "variables": variables}).encode(),
        headers={"Authorization": f"Bearer {os.environ['GITHUB_TOKEN']}",
                 "Content-Type": "application/json"},
    )
    result = json.load(urllib.request.urlopen(req, timeout=30))
    if "errors" in result:
        raise SystemExit(f"GitHub API error: {result['errors']}")
    return result["data"]


def visible(c):
    return not c["deletedAt"] and not c["isMinimized"]


owner, name = os.environ["GITHUB_REPOSITORY"].split("/")
counts, after = {}, None
while True:
    page = gql({"owner": owner, "name": name, "after": after})["repository"]["discussions"]
    for d in page["nodes"]:
        link = d["title"].strip()
        if not link.startswith("https://"):
            continue
        n = 0
        for c in d["comments"]["nodes"]:
            n += visible(c)
            n += sum(visible(r) for r in c["replies"]["nodes"])
        if n:
            counts[link] = n
    if not page["pageInfo"]["hasNextPage"]:
        break
    after = page["pageInfo"]["endCursor"]

with open("comments.json", "w", encoding="utf-8") as f:
    json.dump(dict(sorted(counts.items())), f, ensure_ascii=False, indent=1)
    f.write("\n")
print(len(counts), "stories with comments")
