---
id: guide.assign-tag
audience: self-hoster
publication: withheld
operations: [nfc.household~map]
related: [guide.inspect-tags]
---
# Assign content to an NFC tag

1. [Sign in and inspect the tag](guide.inspect-tags#choose-a-household) on
   the disposable station. Use the synthetic content record `plex:111`
   titled Synthetic book in the same household.
2. Ask the owner to check `nfc.household.map` alongside Admin entry and read
   permission in Access. Stop if `admin.canMap` is false.
3. Repeat the [detail request](nfc.household~read) for `04cc`. Confirm you
   want to replace the current assignment. If it has changed, [review the revision](api.docs/tag-revisions.md#check-a-conflict).
4. Open the [assignment request](nfc.household~map) example `map`.
   Copy the fresh revision into `revision` and check the UID and content ID.
   Sending this request replaces the tag's assignment. Send it once.
   If the response is lost, read the tag again before deciding whether to retry.
   Stop if it already points to the intended content.
5. Expect **200** and `admin.state` of `mapped`. Read the UID again and check
   that `admin.mapping.contentId` equals `plex:111`. This verifies the saved
   assignment without starting playback.

For **401** or **403**, the denied write leaves the assignment unchanged.
[Recover access](guide.inspect-tags#recover-access) and verify both read and
assignment permissions before getting a new revision.
