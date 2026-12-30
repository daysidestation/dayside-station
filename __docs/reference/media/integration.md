# Media Integrations

This document records the patterns external media services are integrated by.
An integration resolves a Dayside Station content ID into the normal media contracts;
it does not change the player or the remote-surface protocol. Services are
described by kind, not by name: the patterns below are what a new integration
of the same kind follows.

## Provider capability boundary

One policy holds for every service: **the proxy relays only media we may lawfully
relay.** A DRM-protected provider cannot satisfy it, and that is the correct
outcome rather than a gap to fill.

Three rules follow, and they apply to every provider:

1. **Protection is checked at fulfillment, never inferred from metadata.**
   A provider may serve some titles in the clear and others under DRM from the
   same catalogue and the same API, with nothing in the metadata to
   distinguish them. An adapter must inspect the actual manifest and fail closed
   on any protection signal: a DASH `ContentProtection` element, an HLS
   `EXT-X-KEY` or `EXT-X-SESSION-KEY`, or `encryption` / `license` on a
   fulfillment spine.
2. **Refusal is the answer, not another route.** When a title is protected, the
   integration stops. It does not look for a different endpoint, a lower
   tier, or an unprotected copy of the same work.
3. **An absent lock is not a licence.** Where a provider's manifest happens to
   need no authentication, the adapter still authenticates and still records
   the view through the provider's own accounting path. Library services are
   free to the household because a library pays per circulation; consuming
   that without being counted is not a technicality.

A provider that cannot meet these is not thereby excluded from the app; it is
excluded from *the proxy*. Catalogue and deep-link integrations remain
available, and are the right home for DRM-protected services.

## Pattern: catalogue video with mixed protection

**Designed, not implemented.** The design is in the ops docs (`_wip/plans`,
2026-09-22 video adapter design).

A catalogue video service is addressed as:

```text
<source>:video/<video-id>
```

This is the case the capability boundary above was written for. Verified
against a live account of one such service: one title is served as plaintext
HLS with no `EXT-X-KEY` in any variant and MPEG-TS segments carrying no
encryption boxes, while another is DASH under two DRM systems. Nothing in the
title's metadata distinguishes them, so protection is knowable only by fetching
the manifest.

Consequences for the adapter:

- Fulfillment fetches the HLS manifest and refuses anything carrying a
  protection signal, or anything offered only as DASH.
- A view is recorded through the service's own play endpoint before
  fulfillment. Where the manifest endpoint requires no credential at all, the
  adapter authenticates and records the play regardless, per rule 3 above.
- Delivery is a playlist over many segments rather than discrete parts, so the
  proxy serves a rewritten playlist whose segment URLs point back at itself.
  Provider URLs stay process-local: a client only ever gets an opaque lease.

For the wire-level content-resolution contract, see
[`media-app-technical.md`](./media-app-technical.md#21-content-resolution).
