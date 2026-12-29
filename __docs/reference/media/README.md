# Library app Documentation

The doc set for the Library app (`/library`) — the household's universal content
front door and universal remote. Together these documents are the design
source-of-truth: sufficient to rebuild the app from scratch.

It was the Media app at `/media` until 2026-12-28. That address still opens the Library, on the same page. The app's ID,
permissions, API paths, saved data and logs keep the name `media`; its code is in `__app_modules/media/media-library`.

| Doc | Layer | Contents |
|-----|-------|----------|
| [`media-app.md`](./media-app.md) | **Intent & design** | Why the app exists, objectives, user stories, the nine user journeys (J1–J9), shell anatomy, views, navigation & URL paths, design principles, conceptual subsystems. **Start here.** |
| [`media-app-requirements.md`](./media-app-requirements.md) | **Requirements** | The accepted redesign requirements: principles, the numbered `RQ-*` requirements with P0/P1/P2 priority and traces to the stories, non-functional budgets (`NF-TAP`, `NF-A11Y`, `NF-DEV`, …), the reconciliation of the old C1–C10/N1–N6, and the closed open items. |
| [`media-app-technical.md`](./media-app-technical.md) | **Contracts** | Every wire-level contract: HTTP endpoints, WebSocket topics & envelopes, URL contract, canonical data shapes, log event taxonomy, localStorage schema, error envelopes. |
| [`playback-ux.md`](./playback-ux.md) | **UX contracts** | Playback control surfaces, repeat obligations and verification coverage. |
| [`search-scopes.md`](./search-scopes.md) | **Feature reference** | Config-driven search scope system: YAML structure, params, app behavior. |
| [`dash-video-resilience.md`](./dash-video-resilience.md) | **Troubleshooting** | DASH/Plex transcode stall & seek failure modes and debugging checklist (player-layer, shared with other apps). |
| [`integration.md`](./integration.md) | **Integrations** | Provider media boundaries: what the proxy may relay, and the patterns a new integration follows. |
| [`provenance.md`](./provenance.md) | **Feature reference** | Provenance bumper: the streaming-service logo handoff before a film, Watchmode lookups on play, household tiers, logos, cache and monthly allowance. |
| [`library.md`](./library.md) | **Feature reference** | The Library page: `library.yml` shelves grouped by use, art or cover mosaics, the Other group, shelf kinds over `library_kinds`, `GET /api/v1/library` and `/library/shelf/<key>`. Also how magazines, comics and ebooks are listed, searched and opened (Reading). |
| [`triggers.md`](./triggers.md) | **Feature reference** | Phone media triggers: a handset dial from the completed dial to confirmed playback, override precedence and direct rating keys, media policy, destination selectors, navigation and three volume presets, indicator cues, and the printable listening book (`GET /api/v1/sheets/<id>.pdf`). Fields in [`../trigger/schema.md`](../trigger/schema.md#phone-dials). |
| [`plex-live-tv.md`](./plex-live-tv.md) | **Feature reference** | Plex's free live TV channels as `plex-live:<slug>` items: lineup, proxy, menu entries, live edge on a screen, no progress. |

Related: the content paradigm (`__docs/reference/content/`) defines content IDs,
formats, the Playable Contract, and the Play/Queue/Info/Display/List APIs the
Library app is a thin client over.

### Patterns that live in other docs

The Library app plays these, but their rules are documented with the feature that
owns them:

| Pattern | What the Library app sees | Reference |
|---|---|---|
| **Radio-station playlists** (a pinned head, station IDs between songs, breaks every N items or M minutes) | A playlist with a station sequence is marked `station: true` in `/catalog/audio-lists`; the queue the screen or phone plays is already sequenced | [`../player/surround/sequences.md`](../player/surround/sequences.md) |
| **One-tap playlist playback on the phone** (the 1×1 Dayside Station playlist widget, four-button and one-action widgets, tiles, launcher shortcuts) | A `media:<contentId>` one-tap action plays natively through `PlayActionService` with no window; progress lands in the same household memory | [`../android/phone.md`](../android/phone.md) (`one-tap-actions`, `widgets`, `media-service`) |
| **Quality on YouTube videos** (the phone's quality sheet, Audio only, a screen asked for a rung) | A `youtube:<id>` resolved through Piped or yt-dlp announces `auto`, its rungs to 1080p and `audio` (format `dash`); `auto` plays a muxed stream as before, else a DASH rung at most 720p (`qualitySource: auto-dash`), a rung is a one-rung DASH manifest served by `/api/v1/stream/youtube:<id>?quality=<rung>` | [`../player/playback-quality.md`](../player/playback-quality.md) (`YouTube`) |
| **External content played once** (a YouTube link shared from the phone or pasted into Media's search; YouTube playlists) | A `share:` item: the share intro, fetch or quickstart, then the file; ephemeral, so it is kept in no list (technical §2.4) | [`../core/share.md`](../core/share.md) |

Elsewhere:

- [`../core/share.md`](../core/share.md) — shared and pasted video links played on a screen
  (fetch, quickstart, playlists, the share intro).
- [`../android/phone.md`](../android/phone.md) — the phone: native playback, Keep on this phone,
  the Play-on inbox, Now playing and the screen remote.
- [`../player/`](../player/README.md) — the Player the screens run: playback quality and risk
  memory, subtitles, loudness leveling, source healing.
