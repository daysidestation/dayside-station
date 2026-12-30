# The restart page

When a page cannot be opened because the station is restarting or out of reach,
the browser shows Dayside's own page instead of the proxy's error. It checks
until the station answers and then opens the page that was asked for, at the same
address, including the query and the part after `#`.

| Part | Where |
| --- | --- |
| Page: markup, styles, face, mark and script in one file | `frontend/public/restarting.html` |
| When it is shown | the navigation handler in `frontend/public/sw.js` |
| Tests | `tests/unit/frontend/serviceWorkerRestartPage.test.mjs`, `tests/isolated/e2e/browser-platform/restart-page.runtime.test.mjs` |

## When it is shown

| The browser gets | The page says |
| --- | --- |
| 502, 503 or 504 from the proxy | "The station is restarting" |
| 502, 503 or 504 from the station itself | What the station sent. First-time setup answers `/` with 503 on purpose |
| No answer at all | "The station can't be reached", except Feed, which opens from the device when its app is stored |
| Anything else | What the station sent |

The station's own answers carry `Cross-Origin-Embedder-Policy` or
`Document-Policy` (`platformHttp.mjs`). A proxy's error page has neither. That is
how the worker tells them apart, so keep one of them on every page response.

The page itself is sent with status 503. It asks `/build.txt` every 4 to 6
seconds, and every 10 to 15 after three minutes, when it also offers **Try again**. Only a plain-text 200 counts
as the station. If the station answers that but not the page, each new attempt
waits longer, up to a minute.

A person sees only the logo, small and in the middle, with its sun turning slowly
behind the horizon (`__docs/assets/branding/motion/mark-idle.svg`). It fades in after
a moment, as the app's own boot mark does. The words are there for a screen reader
from the start. They are shown under the logo, in one small line, after 20 seconds
when the station can't be reached and after three minutes when it is restarting.
The sun stands still for a person who asks for less motion.

## Limits

- A browser that has never opened the station has no service worker and still sees
  the proxy's page.
- A page that is already open is not touched. Its live connection reconnects by
  itself. See [A page from before the update](#a-page-from-before-the-update).
- The page must not link any font, image or icon. The proxy can store a failure
  under such an address: [the reverse proxy caches 502s](../../runbooks/infra/npm-caches-502s.md).

## A page from before the update

An open page keeps the build it loaded. When it opens something new, a game for
instance, it asks for that build's own file, whose name carries the build.

- **The station keeps serving earlier builds' files.** The deploy script mounts
  them, read-only, as `previous-assets` in `frontend/`; `createFrontendStaticRouter`
  looks there when the live build has no such file under `/assets`. How long they
  are kept is the deploy script's choice. Without the folder there are none.
- **If the file is gone anyway**, `frontend/src/lib/chunkReload.js` reloads the
  page once. It first calls what `onChunkReload` was given, then sends the waiting
  log lines, so `chunk-reload.reloading` arrives.
- **The office piano opens the game again.** `reopenGame.js` keeps the picked game
  in the tab for two minutes, and `PianoResumeOverlay` opens it
  (`piano.game.reopened`). A saved lesson comes first.

## Kiosks

- **Android:** if the WebView reports the 503, the kiosk app shows its own error
  page and retries as it does for any failed load. If it does not, the restart
  page is on the screen and recovers by itself.
- **Linux terminal:** a `KIOSK_READY` selector does not match the restart page, so
  the window is made again every `KIOSK_TIMEOUT`. The time the outage began is
  kept across those windows.
