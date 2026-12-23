#!/usr/bin/env python3
"""Cache filenames and batched queue metadata for the Hub daemon and dashboard."""

import hashlib
import json
import re
import sys

PLEX_ID = re.compile(r"(?:plex:)?([0-9]+)")
NAMESPACED_ID = re.compile(r"[A-Za-z][A-Za-z0-9_-]*:[^\x00-\x1f\x7f]+")
TITLE_SEPARATORS = re.compile(r"[\t\n\r\x1f]")
REPEATED_SPACES = re.compile(r"  +")


def cache_key_for_content(content_id):
    if not isinstance(content_id, (str, int)) or isinstance(content_id, bool):
        return None
    content_id = str(content_id)
    plex = PLEX_ID.fullmatch(content_id)
    if plex:
        return plex[1]
    if not content_id.startswith("plex:") and NAMESPACED_ID.fullmatch(content_id):
        return "media-" + hashlib.sha256(content_id.encode("utf-8")).hexdigest()
    return None


def queue_rows(queue):
    for item in queue["items"]:
        if not isinstance(item, dict):
            continue
        content_id = item.get("contentId")
        key = cache_key_for_content(content_id)
        url = item.get("mediaUrl")
        if not key or not isinstance(url, str) or not url or TITLE_SEPARATORS.search(url):
            continue
        title = str(item.get("title") or str(content_id).removeprefix("plex:"))
        title = REPEATED_SPACES.sub(" ", TITLE_SEPARATORS.sub(" ", title))
        yield key, url, title


def main():
    mode = sys.argv[1] if len(sys.argv) > 1 else "rows"
    if mode not in ("rows", "keys", "first"):
        raise SystemExit("usage: cache_keys.py [rows|keys|first]")
    for row in queue_rows(json.load(sys.stdin)):
        print(row[0] if mode == "keys" else "\x1f".join(row))
        if mode == "first":
            break


if __name__ == "__main__":
    main()
