# DASH Video Resilience

Troubleshooting guide for DASH video stall and seek issues. Plex streams are HLS
by default; Plex DASH is minted only when the caller asks for it
(`transport=dash`, as a surround clip does), and a YouTube rung is DASH too.
Plex DASH always re-encodes. HLS starts at the asked position and needs none of
the seeking below.

---

## How Plex DASH streaming works

1. The Player asks our stream route for `start=N` (seconds); the backend builds the Plex transcode URL with `offset=N`
2. Plex starts transcoding from the offset but declares the **full video timeline** in the MPD (0 to total duration)
3. Segments before the offset are empty/0-byte — Plex didn't transcode that range
4. The client **must** seek to the offset position so dash.js requests segments where real data exists

```
MPD timeline:  [0 ──────── offset ──────── duration]
Segment data:  [  empty/0-byte  |  real transcoded  ]
                                ^
                        client must seek here
```

### Key files

| File | Role |
|------|------|
| `PlexAdapter.mjs` (`_buildTranscodeUrl`) | Builds DASH URL with offset, profile, session IDs |
| `useCommonMediaController.js` | DASH seek logic — reads `start=` from the stream URL, seeks on loadedmetadata |
| `useMediaResilience.js` (`triggerRecovery`) | Recovery seek fallback chain |
| `VideoPlayer.jsx` (`hardReset`) | In-place recovery — sets currentTime + load + play |
| `lib/recoveryLedger.js` | How many recovery actions are allowed, and how far apart |

---

## Common failure modes

### 1. 0-byte fragments on startup (most common)

**Symptom:** `dash.transcode-warming` fires (at 6 empty fragments in a row) with a high `consecutiveEmpty` count. Video never starts.

**Cause:** Client didn't seek to the offset position. dash.js starts at segment 0 which is in the empty range.

**Check:** Look for `playback.start-time-applied` in logs. The `intent` field should match the offset. If `method: "direct"` and `intent: 0`, the DASH seek path wasn't triggered.

**Rule:** the controller seeks even though the URL names a start, because Plex does not start the timeline there. It takes the position from the URL when the `startTime` prop is 0. The one exception is a `transport=dash` stream whose clock already stands within 0.25 s of the target (`method: 'dash-server-offset'`).

### 2. Recovery loop seeking to 0

**Symptom:** `playback.player-remount` logs show `seekSeconds: 0` repeatedly. Video restarts from beginning on each recovery attempt.

**Cause:** The seek fallback chain `(targetTimeSeconds || lastProgress || seconds || initialStart || 0)` came to 0. A video that never progressed has only `initialStart`, so check that the resume position reached the resilience hook.

### 3. Stale Plex transcode session

**Symptom:** New video returns 0-byte fragments even though the file is fine. Often happens after switching videos.

**Cause:** Plex has a single-transcoder limitation. A stale session from a previous video blocks the new one.

**Diagnose:**
```bash
# Check active transcode sessions
TOKEN=$(grep token data/household/auth/plex.yml | head -1 | sed 's/.*: *//')
curl -s "http://plex:32400/transcode/sessions?X-Plex-Token=$TOKEN" -H "Accept: application/json"

# Kill all transcode sessions
curl -s -X DELETE "http://plex:32400/transcode/sessions?X-Plex-Token=$TOKEN"
```

### 4. Plex returns 400 on transcode request

**Cause:** Missing required query parameters. Plex needs all of these:
- `X-Plex-Client-Identifier` (per-session UUID)
- `X-Plex-Session-Identifier` (per-request UUID)
- `X-Plex-Platform` (defaults to `Chrome`)
- `X-Plex-Client-Profile-Extra` (codec profile — URL-encoded)

These are all set by `PlexAdapter._buildTranscodeUrl()`. If testing manually with curl, include them.

### 5. moov atom at end of file (large files)

**Symptom:** Plex takes 60-90s to start transcoding a large file (10GB+).

**Cause:** The MP4 `moov` atom (seek index) is at the end of the file. Plex must scan the entire file before it can start transcoding.

**Fix:** Run faststart to move moov to the front:
```bash
ffmpeg -i input.mp4 -c copy -movflags +faststart output.mp4
```

**Check:** `ffprobe -v quiet -show_entries format_tags=compatible_brands input.mp4` or use `AtomicParsley input.mp4 -T` to see atom positions.

---

## Seek architecture

### Initial load seek

```
startTime (prop) > 0  →  seek to startTime
startTime = 0, URL has start=N  →  seek to N (read from the URL)
no start  →  play from beginning
```

The seek is applied at the earliest reliable point:
1. `loadedmetadata` event (primary)
2. `timeupdate` with `currentTime >= 0.5` (fallback)
3. Immediate if `readyState >= 1` (e.g., after hardReset)

Uses `container.api.seek()` (dash.js API) over `mediaEl.currentTime` to avoid SourceBuffer corruption.

### Recovery seek

When resilience triggers recovery (stall, startup deadline exceeded):

```
seekToIntentMs = (targetTimeSeconds || lastProgressSeconds || seconds || initialStart || 0) * 1000
```

- `targetTimeSeconds` — explicit seek target from session store
- `lastProgressSeconds` — last known playback position
- `seconds` — current media element time
- `initialStart` — original resume offset passed to the resilience hook

After two failures at the same position the next recovery seek goes 6 s further on.

### How often recovery may act

Every recovery action goes through one shared ledger: three actions per
incident, six per rolling ten minutes, at least four seconds apart, one at a
time. The full rules are in
[The shared recovery ledger](../player/README.md#the-shared-recovery-ledger).

---

## Debugging checklist

1. **Check logs for `playback.start-time-applied`** — confirms seek target and method
2. **Check `dash.transcode-warming`** — high `consecutiveEmpty` means dash.js is in the empty segment range
3. **Check `playback.player-remount`** — `seekSeconds` should match the resume offset, not 0
4. **Check for stale transcode sessions** — kill them if present
5. **Check the MPD manifest** — verify `mediaPresentationDuration` and segment structure match expectations
6. **Test the stream URL directly** — `curl -s -o /dev/null -w "status=%{http_code} bytes=%{size_download}"` on the MPD URL with full Plex params

### Testing with governance bypass

Add `?nogovern` to any fitness URL to bypass governance lock and sequential show redirect. The flag is sticky for the session:
```
/fitness?nogovern              # persists as you navigate
/fitness/play/649319?nogovern  # direct play
```

---

## Related docs

- `__docs/reference/content/content-playback.md` — DASH Video Playback section
- `__docs/reference/player/README.md` — the Player and its recovery layers
