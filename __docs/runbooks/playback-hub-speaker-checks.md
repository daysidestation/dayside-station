# Speaker playback checks

## Synthetic replay

Use artificial IDs, generated audio, loopback HTTP, fake Bluetooth and switch state, and an isolated phone profile. Keep credentials, device IDs, session URLs and search terms out of logs. Never purge the cache or reset hardware for a test.

- On Linux, run `bash tests/run_tests.sh` from `__capabilities/playback/services/playback-hub` with mpv, ffmpeg, Lua 5.4 and Python 3 installed.
- From the repository root, run `npx vitest run --config tests/_infrastructure/config/vitest.config.mjs __capabilities/content-catalog/server/application/ClipSearch.test.mjs`.
- From `__platforms/android`, run `./gradlew :capabilities:media-service:shell:testDebugUnitTest :capabilities:media-service:payload:testDebugUnitTest`.

Check cold and warm starts. A playlist body served as audio must fail validation. A previous player, paused clock or stale dispatch must never confirm a new selection. Match the selected item to advancing output on the current dispatch. Keep fixture timings separate from device measurements.

## Recovery

A lone failed LAN probe with a valid route cannot justify a reconnect. Check IPv4, route and a distinct gateway. A backend 502 alone should leave authorized cached playback running. Reconnect the phone by reading fresh state without sending another load. A switched speaker must stop if power is off, unknown or has changed since start. Restoring power requires a new play request.

Leave idle headsets alone. Scheduled demand retries with backoff and alerts once after five misses. Automatic Bluetooth resets require sustained demand, a confirmed page-scan fault and a free adapter with no pairing in progress. Allow three minutes before the first reset and between resets, up to four per outage.

## Rollout and device acceptance

Deploy station, then hub, then phone. Check compatibility at each step. If a check fails, roll back the changed components in reverse order. Use an authorized test device and generated clips for the following checks.

1. Find a clip by its relative filename and a singular or plural variant. Select a later item and listen for the correct clip. For a bad source, check that failure and Retry appear.
2. Seek, pause, resume and change volume. Check for backward jumps, moving controls and duplicate audio during transfer. Reject a transfer from a remote source. Return to the named source, verify the item and position, then tap Play manually if it was playing and remains paused. Leave a previously paused source paused.
3. Simulate a backend interruption while power can still be verified. Check that the phone shows Reconnecting and catches up without restarting playback. Stop, reconnect and verify silence. Repeat with a missing power reading and confirm the switched speaker stays stopped.

## How long it takes

A change on a speaker, from the hub's word to the page's data. Nine in ten should take less than 1500 ms:

```bash
curl -s {env.log_store_url}/select/logsql/query --data-urlencode \
  'query=_time:1d _msg:"playback-hub.change_shown" | stats count() n, quantile(0.5, "data.ms") p50, quantile(0.9, "data.ms") p90'
```

A start, from the request to music, for each speaker:

```bash
curl -s {env.log_store_url}/select/logsql/query --data-urlencode \
  'query=_time:7d _msg:"wake-and-load.hub-speaker.confirmed" | stats by ("data.deviceId") count() n, quantile(0.5, "data.ms") p50, quantile(0.9, "data.ms") p90'
```
