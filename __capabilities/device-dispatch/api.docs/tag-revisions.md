---
id: note.tag-revisions
audience: self-hoster
publication: withheld
operations: [nfc.household~map]
related: []
---
## Check a conflict

A **409** with `STALE_REVISION` and `refreshRequired` means this write did
not replace the newer assignment. Read the same UID again. If it already
points to the intended content, stop. Otherwise check with the other editor
before replacing their work. Only retry after confirming the change, using
the revision from that fresh detail response. Never reuse the stale request.
Stop if you cannot confirm the change or retrieve a fresh revision.
