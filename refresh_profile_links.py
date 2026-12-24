#!/usr/bin/env python3
"""
Brings the profile icons on existing comments up to date with verified-users.txt.

moderate_comment.py adds a verified member's icon row to each new or edited comment.
This script does the same for comments that were already there: it adds the row where
a member has shared links, updates it where their links or the icon files changed, and
removes it where a commenter is no longer listed. Comment text is never otherwise changed.

Run by .github/workflows/refresh-profile-links.yml when verified-users.txt or the icons
change, or by hand from the Actions tab. Needs the EDIT_TOKEN secret, because GitHub
doesn't let the built-in token edit people's comments.

This repository's Actions logs are public, so only counts are printed, never names.
"""
import json
import os
import sys
import urllib.request

from build_verified_theme import current_links, links_block, read_links, read_users, strip_links, with_links

REPO = os.environ.get("GITHUB_REPOSITORY", "bonnevillebeaker/bonnevillebeaker.github.io")
OWNER, NAME = REPO.split("/")


def gql(query, variables, token):
    req = urllib.request.Request(
        "https://api.github.com/graphql",
        data=json.dumps({"query": query, "variables": variables}).encode(),
        headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
    )
    result = json.load(urllib.request.urlopen(req, timeout=60))
    if "errors" in result:
        sys.exit(f"GitHub API error: {result['errors']}")
    return result["data"]


FIELDS = "id body author { login }"
PAGE = f"""query($o:String!,$n:String!,$after:String){{
  repository(owner:$o, name:$n) {{
    discussions(first:25, after:$after) {{
      pageInfo {{ hasNextPage endCursor }}
      nodes {{
        id
        comments(first:100) {{
          pageInfo {{ hasNextPage endCursor }}
          nodes {{ {FIELDS} replies(first:100) {{ nodes {{ {FIELDS} }} }} }}
        }}
      }}
    }}
  }}
}}"""
MORE_COMMENTS = f"""query($id:ID!,$after:String){{
  node(id:$id) {{ ... on Discussion {{
    comments(first:100, after:$after) {{
      pageInfo {{ hasNextPage endCursor }}
      nodes {{ {FIELDS} replies(first:100) {{ nodes {{ {FIELDS} }} }} }}
    }}
  }} }}
}}"""
EDIT = "mutation($id:ID!,$b:String!){updateDiscussionComment(input:{commentId:$id,body:$b}){comment{id}}}"


def all_comments(token):
    after = None
    while True:
        d = gql(PAGE, {"o": OWNER, "n": NAME, "after": after}, token)["repository"]["discussions"]
        for disc in d["nodes"]:
            page = disc["comments"]
            while True:
                for c in page["nodes"]:
                    yield c
                    yield from c["replies"]["nodes"]
                if not page["pageInfo"]["hasNextPage"]:
                    break
                page = gql(MORE_COMMENTS, {"id": disc["id"], "after": page["pageInfo"]["endCursor"]},
                           token)["node"]["comments"]
        if not d["pageInfo"]["hasNextPage"]:
            return
        after = d["pageInfo"]["endCursor"]


def main():
    token = os.environ.get("EDIT_TOKEN", "").strip()
    if not token:
        sys.exit("The EDIT_TOKEN secret is not set, so comments can't be updated.")
    listed = {u.lower() for u, _ in read_users()}
    links = read_links()
    seen = changed = 0
    for c in all_comments(token):
        seen += 1
        login = ((c.get("author") or {}).get("login") or "").lower()
        body = c.get("body") or ""
        block = links_block(login, links) if login in listed else ""
        if current_links(body) == block and (not block or body.rstrip().endswith(block)):
            continue
        gql(EDIT, {"id": c["id"], "b": with_links(strip_links(body), block)}, token)
        changed += 1
    print(f"Checked {seen} comment(s); updated the profile icons on {changed}.")


if __name__ == "__main__":
    main()
