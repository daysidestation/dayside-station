# DaysideStation Android: the kiosk

The six kiosk capabilities of a device: the kiosk
window and its page bridge (`webview-host`), `lockdown`, `screen-power`, `volume`,
`app-launcher` and `debug-tools`. This page is their reference: every route with
its error codes, every setting, the page bridge, the lockdown modes per device,
the one-time ADB grants, and how they differ from Fully Kiosk Browser, which ran
these kiosks until 2026-12-08.

The rest of the app (shell and payload, the two ports, authentication, the core
routes, the settings model and the complete settings table, the helper
capabilities, the lifeline, the fleet CLI) is in
`__docs/reference/android/README.md`, which also says what to do when a kiosk
is dark or unreachable.

All routes are on the control port and need the `X-Dayside-Token` header. The
error shapes and the codes every route shares (`401`, `400`, `404`, `405`, `501`)
are in the main reference under "Control API".

## Response statuses that changed

The backend's client maps a response by its HTTP status, so a failure answers with
one. The JSON body of each answer is the one it always had (`ok:false`, `error`,
and the route's own fields). The statuses mean: `400` the request is incomplete or
not allowed as written, `409` it cannot be done in the state the device is in,
`502` something the device depends on answered badly or could not be reached,
`504` it did not answer in time, `500` an unexpected failure.

| Route | Case | Was | Now |
|---|---|---|---|
| `POST /kiosk/foreground` | The kiosk could not be brought up (`no_kiosk_activity`, `not_in_foreground`) | 200 | 409 |
| `POST /kiosk/renderer/reset` | No kiosk Activity (`no_kiosk_activity`) | 200 | 409 |
| `POST /kiosk/renderer/reset` | The page failed to load in the new renderer | 200 | 502 |
| `POST /kiosk/renderer/reset` | The page did not finish in time (`timeout`) | 200, or 500 `internal` when the wait itself ran out | 504 |
| `POST /kiosk/load`, `/kiosk/load-start`, `/kiosk/reload` with `wait:false` | No kiosk Activity | 200 `ok:false`, `accepted:false`, `no_kiosk_activity` | 200 `ok:true`, `accepted:true`, `queued:true` (the load is queued; the latest wins) |
| `POST /kiosk/load` | A URL outside the start origin and `webview.allowedOrigins` | loaded | 400 `bad_request`, message `origin_not_allowed: …` |
| `GET /debug/screenshot` | A native-home build with a game (`game_in_front`) or no Dayside screen (`not_in_front`) in front | 200 | 409 |
| `GET /debug/screenshot`, `POST /debug/eval`, `GET /debug/html`, `GET /debug/fps` | No kiosk Activity (`no_kiosk_activity`) | 200 | 409 |
| `POST /sound` | A redirect leaves the trusted origins, or more than three redirects | followed | 400 `bad_request` |
| `POST /sound` | The URL could not be reached while its redirects were followed (`sound_unreachable`) | 200 `sound_failed` | 502 |
| `POST /mic/restart` | No stream to restart (`not_ready`) | 200 | 409 |
| `POST /mic/restart` | The stream did not come back (`lastError` says why) | 200 | 500 |
| `POST /payload` | `url` or `sha256` missing | 200 | 400 |
| `POST /update` | `url` missing | 200 | 400 |
| `POST /update` | No installer in this state (`not_ready`) | 200 | 409 |
| `POST /update` | The APK was refused (hash mismatch, another package, a lower version) | 200 | 409 |
| `POST /update` | The download failed | 200 | 502 |
| `POST /update` | The download timed out | 200 | 504 |
| `POST /update` | Any other failure | 200 | 500 |
| `POST /settings` `lockdown.enabled` false, where `lockdown.required` is compiled true | | 200 | 400 `invalid_setting` |
| `POST /settings` `mic.port` equal to the control or lifeline port | | 200 | 400 `invalid_setting` |

Not changed, and still `200` with `ok:false`: a waited `POST /kiosk/load` that
fails (`loaded:false`; the contract answers this way), `POST /kiosk/overlay`
(`overlay_not_shown`), `POST /launch` refusals, `POST /screen`
(`screen_state_unchanged`), `POST /volume` (`volume_unchanged`), `/debug/eval`'s
`js_error`, `/speak`'s `speak_refused`, `/sound`'s `sound_failed`.
`POST /kiosk/restart` has no failure it can report: it answers and then asks the
shell to restart the payload, and a refusal by the shell is in the shell log.

`GET /update` now carries `sha256Verified` and `confirming`, as the contract lists.

New routes: `POST /lockdown/home`, `POST /lockdown/owner/transfer`, and on the lifeline
`POST /owner/release`. They are described under `lockdown` below. Releasing and resuming
owner policy moved to `device-owner` (`POST /device-owner/release`,
`/device-owner/resume`, `README.md`, "`device-owner`"), which releases every capability
that applies owner policy at once.

## `webview-host`

The kiosk window. The shell half declares `KioskActivity` (the app's one launcher
entry: a build that lists `webview-host` takes the launcher filter off the shell's
setup Activity) and ships `androidx.webkit`. The Activity decides nothing; it hands
itself to the payload, which builds the WebView in it on the main thread. A payload
swap or restart detaches and re-attaches without the Activity going away, and with
no payload the Activity shows one line of grey text on black.

`webview.startUrl` is the start page. Empty means not configured: the screen says
so, and `GET /kiosk/status` answers `ready:false` with `reason`. Each device file
sets it to a placeholder (`{piano_start_url}`, `{portal_start_url}`,
`{shield_start_url}`) that is resolved from `{private-tokens-file}` when that
device is built; a build test fails a start URL that is not https.

| Setting | Default | Meaning |
|---|---|---|
| `webview.startUrl` | empty | Start page, https |
| `webview.previousUrl` | empty | The start page before this screen moved to another address. What pages saved there is copied once, and a page asked for there opens at the new address ([moving a screen](../core/finding-the-station.md#changing-a-screens-address)) |
| `webview.bridgeOrigins` | empty | Comma-separated origins given the bridge, the microphone and the camera. Empty means the origin of the start URL |
| `webview.allowedOrigins` | empty | Comma-separated origins the main frame may navigate to beyond the start URL's own. Empty (every device's default) means the start origin only |
| `webview.backButton` | `reload` | `reload`, `page` (the page gets `dayside:back`), `ignore`, `history` (step back through the page history, then put the app behind the previous one; the phone's value), or `history-stay` (step back through the page history and stop at its start; the Shield's value, whose menus are page history). A device file usually sets it in its `keys:` block (see the Android README) |
| `webview.homeButton` | `ignore` | What a Home press does once lockdown has made the kiosk the home app (see "The home app" under `lockdown`): `reload` (load the start URL), `page` (the page gets `dayside:home`), or `ignore` (the page comes forward unchanged). Read at each press. Presses within 2 s count as one. `devices/shield.yml` sets `reload`; every other device keeps `ignore` |
| `webview.interceptKeys` | empty | Key names sent to the page as `dayside:key` and kept from the system, for example `VolumeUp,VolumeDown` |
| `webview.keyActions` | empty | Keys the kiosk acts on itself, as comma-separated `Name=action` pairs. The one action is `start`: load the start URL, as a Home press in `reload` mode does. The key acts on its first press; its repeats and its release are kept from the page and the system, and it wins over `webview.interceptKeys`. Like a Home press, a key acts once within 2 s: the Shield's remote sends two Rewind keydowns about 180 ms apart for one press. A name may be `Key` and a key code; a code that has a name is that key (`Key89` is `MediaRewind`, `Key4` is `Back`). `Back` is refused (`webview.backButton` decides it); a list that does not parse is refused when set. Each press logs `kiosk.key-action` `{key, action}`, `action` `start`, `debounced`, `no-window` or `failed`. `devices/shield.yml` sets `MediaRewind=start`, the mapping Fully had (see "Differences from Fully Kiosk Browser") |
| `webview.loadTimeoutSec` | 20 | A load not finished by then is stopped and counted as failed |
| `webview.allowMic`, `webview.allowCamera` | false | Grant a page request from an allowed origin, when the app holds the Android permission and the page was not opened by a link without the install key (the phone's rule; a kiosk has no link activity). The three kiosk device files set both to true |
| `webview.showWhenLocked` | false | Show the window over the lock screen. The Activity does not until the payload tells it; applied when the Activity attaches and when the setting changes. The three kiosk device files set it to true (a kiosk with a swipe keyguard shows its page after a wake); the phone's says false |
| `webview.allowMixedContent` | false | |
| `webview.debugging` | false | Remote WebView inspection |
| `webview.launchOnBoot` | false | Start the kiosk Activity when the payload starts and none exists: at boot, after a payload update, and when the process is restarted. On the Shield it is a coexistence switch, true since its cutover |
| `recovery.reloadOnPageFailureSec` | 30 | First retry of a failed page; doubles up to `recovery.maxRetrySec` (300). 0 disables page retries; a renderer that keeps dying is slowed down all the same |
| `recovery.reloadOnNetworkReturn` | true | Load again when the network returns: a failed page, or one that began loading with no network and has shown nothing (a restart, before Wi-Fi is up). A page that is showing is left alone. A page opened from its offline cache counts as loaded; if a part of it could not be downloaded, the page itself waits for the server and reloads |
| `recovery.rendererUnresponsiveSec` | 30 | End a renderer unresponsive this long; 0 disables |

Origin, bridge, navigation, mixed-content and debugging settings are read when the
WebView is built; `POST /kiosk/renderer/reset` applies a change.

**Where the main frame may go.** Only to the start URL's origin and the origins in
`webview.allowedOrigins`. A link, a script or a redirect that would take the main
frame anywhere else is refused, and the refusal is logged with the origin only
(a path can carry a token). The same rule is applied to `POST /kiosk/load` and to
a link opened through the phone's link activity, which answer `400`. The phone
adds the origins in its `links.origins`. Sub-resources and iframes are not held to
this rule: the page embeds media and frames from other origins, and those load as
before. Schemes other than http and https never load in any frame.

A main-frame load that reaches another origin all the same (a redirect the first
check did not see) is stopped when it starts, and the kiosk loads its start page.
If the start page itself leads away, as one that redirects to a sign-in host not
on the list would, that would repeat at the speed of the network; after three
such stops inside a minute the load is settled as failed, the local error page
names the origin, and the start page is tried again on the usual doubling delay.
Adding the origin to `webview.allowedOrigins` is the fix.

Routes, beyond what the control API contract lists:

- Every load has a `loadId`. The waiting answer, the `wait:false` acknowledgement
  and `lastLoad` carry it. `GET /kiosk/status` also has `loading`, `loadingUrl` and
  `loadingId` for a load that has not settled, `errorPage`, and `reason` (null when
  ready).
- A waited load asked for while no kiosk Activity exists answers
  `error:"no_kiosk_activity"`. With `wait:false` it is queued instead: the answer
  is `accepted:true`, `queued:true` with its `loadId`, the app starts the
  Activity, and that Activity loads the queued URL in place of the start page.
  One URL waits at a time (a later request replaces it) and for a minute at most.
- `GET /kiosk/status` also has `bridge` (`available`, `unavailable`, or `unknown`
  before a WebView exists) with `bridgeReason`, and `rendererLosses` (renderer
  crashes in a row; 0 once the renderer has stayed up five minutes) with
  `rendererLossesTotal`.
- A finish reported by the WebView counts only for the load whose start was seen.
  Starting a load while another is in progress makes the WebView report the first
  one's finish; that no longer settles the second as loaded.
- `POST /kiosk/overlay` has two layers. `{text}` sets the message, `{url, gravity?}`
  the web overlay, an empty value clears that layer, `{}` clears both. Each layer is
  drawn above other apps when `SYSTEM_ALERT_WINDOW` is granted
  (`appops set <package> SYSTEM_ALERT_WINDOW allow`) and inside the kiosk window
  otherwise; the answer says which with `overOtherApps`. A layer that was asked for
  and has nowhere to draw answers `ok:false`, `error:"overlay_not_shown"`. The web
  overlay fills the screen, takes no touch or focus and has no page bridge. Both
  layers are cleared when the payload stops.
- `POST /kiosk/restart` answers and then restarts the payload in place; the kiosk
  Activity stays up and shows "Dayside is restarting…" in between.
- `POST /kiosk/foreground` repairs a kiosk that is not in front. It wakes the
  display first (`screen-power`), starts the kiosk Activity when none is attached
  (at the page it was on, as below) and waits up to 8 s for it, then recalls it to
  the front. The answer adds `attached`, `screenOn` (null when unknown) and
  `relaunched`. It is ok once the kiosk is in front, or attached behind a display
  that could not be woken (`screenOn:false`): an Activity under a dark display is
  never resumed. `409` says `no_kiosk_activity` when no Activity attached in time,
  `not_in_foreground` when one is attached and could not be brought forward.

**A destroyed kiosk Activity is started again.** Android can destroy the kiosk
Activity while the app process lives on (a reclaim under memory pressure, a removed
task). Nothing else brings it back: lockdown's watcher does not recall over a dark
display or the keyguard, and the keep-screen-on flag left with the window. On a
kiosk (`webview.launchOnBoot`, or lockdown locked) the app starts it again once it
has been gone 5 s, the time a configuration change takes to re-create it by itself.
It opens the page it was on when that page is on the start URL's origin, else the
start page, unless a link or load asked for meanwhile is waiting; the page is kept
for the next window up to 10 min, and forgotten once a window is back. Web storage
and the cache are never cleared. Relaunches are at most one per 30 s, and every 5 min after five in a row.
While the device is not a kiosk at that moment (a timed unlock is open) it looks
again every 30 s, so a lock that comes back with the window still gone is repaired.
A build with no `lockdown` and `webview.launchOnBoot` false (the phone) is not
watched at all.
Nothing is started while lockdown sees another app in front (a game the kiosk
allows), for as long as it is there. An unknown front holds the relaunch only after
the kiosk launched an app it has not been back in front since, only while the
display is on with no keyguard, and at most 5 min from the loss; a dark display or
the keyguard never holds it. A held relaunch logs `kiosk.activity.relaunch-held`
(`{reason, absentMs}`) once per loss. Nothing is started after the kiosk closed its
own window (Back, idle close).
A kiosk stopped behind another app is never touched. The display is not consulted:
the page must exist before the next wake. Log store lines: `kiosk.activity.lost`
(warn, `{absentMs}`, once per loss), `kiosk.activity.relaunched` (`{attempt, how,
absentMs}`; `how` is `lockdown-recall`, `service-start` or `failed`, with
`-unconfirmed` (warn) when no Activity appeared within 3 s),
`kiosk.activity.relaunch-gave-up` (warn, once, at five in a row) and
`kiosk.activity.recovered` (`{absentMs, attempts}`).
**A window replaced with no gap.** With the display on, Android's HOME can create and
publish a new kiosk window before the old one is destroyed, so the watchdog never
sees the window gone. It logs `kiosk.activity.replaced` (`{absentMs:0, by:"system"}`)
and opens no loss. Each window is handed its own binding to the session, and only
the window that is the session's current host is heard. The old window's late
stop, focus loss and destroy are dropped and logged as `kiosk.lifecycle.stale-ignored`
(`{event, hasHost}`), so they cannot tear down the session the new window now holds.
An older window that retries its attach cannot take the session back from the
published one either. The new window's attach lets the old page go
(`kiosk.lifecycle` `replaced`, `cause:"replaced-by-new-window"`) and comes back to
the page it was on. After the kiosk closed its own window, it opens fresh instead
(`kiosk.lifecycle` `closed`, `cause:"closed-by-kiosk"`).
A `recovered` that arrives while a relaunch is still waiting to see its Activity is
logged after that `relaunched`, so the chain always reads lost → relaunched → recovered.

**The kiosk-loss drill.** `POST /kiosk/drill/loss` (console action
`drill-kiosk-loss`) proves all of the above with no USB debugging: the app removes
its own kiosk task (`ActivityManager.AppTask.finishAndRemoveTask`, from the control
API thread), the way the system removes one. It marks the next loss as the drill's
and never sets the "closed on purpose" flag, so the watchdog takes it as a loss. A
drilled loss skips the 5 s grace (it is known not to be a configuration change) and
is otherwise a loss in every respect: a game in front still holds the relaunch.
The device refuses with `409` and a fixed word unless every check passes:
`not_a_kiosk` (no watchdog would bring the window back, or a timed unlock is open),
`kiosk_loss_in_progress`, `no_kiosk_activity`, `another_app_in_front` (a game, or
an unknown front after the kiosk launched an app it has not been back in front
since: the watchdog's own hold), `just_started` (the payload has been up less than
5 min, too short to know nobody is there), `child_active` (a touch or key in the
window, or a note on the keyboard, in the last 5 min), `no_kiosk_task` (the task
could not be found). A window that attaches ends a drill's label, so a real loss
right after is not called a drill. The answer is
`{ok:true, drillId, how}`. Log store lines: `kiosk.drill.started` (`{drillId, task,
screenOn, keyguardLocked}`), `kiosk.drill.refused` (`{reason}`) and
`kiosk.drill.failed`; then `kiosk.lifecycle` `destroyed` with `cause:"drill"`, and
`kiosk.activity.lost`, `relaunched` and `recovered`, each with `drill:true` and the
`drillId`. When Android's own HOME re-creates the window before the watchdog's first
look, the drill still ends with `kiosk.activity.recovered` (`attempts:0`,
`by:"system"`); a real loss that comes back on its own stays silent. When HOME
publishes the new window before the old one is destroyed (the display on), there
is no loss: the drill ends with `kiosk.lifecycle` `replaced`,
`kiosk.activity.replaced` (with `drill:true` and the `drillId`) and the old window's
`kiosk.lifecycle.stale-ignored` lines. The backend
adds the household idle rule before it sends the action (see the device console
reference).

**Lifecycle lines.** `kiosk.lifecycle` records the kiosk window's lifecycle so a loss
names its cause: `event` is `hidden`, `visible`, `focus-lost`, `destroyed` (warn),
`detached` (a detach without a destroy, `cause:"replaced-or-fault"`: a payload swap
or a payload fault), `replaced` (a newer window took the session while this one was
still up), `closed` (the same, after the kiosk closed this window itself) or `trim` (`trimLevel`, `trimName`; only RUNNING_LOW,
RUNNING_CRITICAL and BACKGROUND or above). Each carries `finishing` and
`changingConfig` (on a destroy), `frontPackage`, `screenOn`, `keyguardLocked`,
`ramFreeMb` and `uptimeSec`; what cannot be read is null. A window the kiosk closed
itself has `cause:"closed-by-kiosk"`.

`GET /kiosk/status` has `kioskActivity` (a kiosk Activity exists, whatever its
page is doing). Each heartbeat carries `kioskActivity`, `kioskInForeground` and
`rendererAlive`. The backend's content adapter reads `kioskActivity` into
`kioskWindow` (`present`, `missing`, `unknown`); callers read that, not the
readiness `reason`. Its foreground request waits 20 s for the answer.

**The page bridge.** `window.dayside` is given only to frames of an allowed
origin (`webview.bridgeOrigins`, or the start URL's origin when that is empty). The
shim that defines it is injected at document start, into frames of those origins
only. **Without that WebView feature there is no bridge at all**:
`GET /kiosk/status` reads `bridge: "unavailable"` with the reason, the shell log
has one line saying so, and the page finds no `window.dayside`. There is no
fallback, because the only other way to place the shim runs it in the document
that is being left, whatever its origin. Updating Android System WebView is the
remedy.

The native object behind the bridge is visible to every frame (an Android rule),
so it answers only to a token. The shim carries a session key, with which each
document asks for a token of its own at its first call (saying whether it is the
top frame, which only `pinMedia` and `canPinMedia` read); every call presents that
token, and the key is never sent with a call. A token is tied to the document it was issued to: each
main-frame navigation starts a new generation, and a token is refused once the
document it was issued to has been replaced. Because the navigation callback and a
new document's first call can arrive in either order, a token is honored in the
generation it was issued in and the one after, and never later. A call is also
refused unless the main frame is on an allowed origin at that moment. A page on
another origin has no `window.dayside`. The bridge is rebuilt with the WebView, so
`POST /kiosk/renderer/reset` applies a changed origin list.

| Member | Answer |
|---|---|
| `dayside.version`, `dayside.deviceId` | The payload version and the device id, as strings |
| `dayside.capabilities()` | A JSON array string of this build's capability names |
| `dayside.launch(json)` | `true` when accepted. `json` is `{package, activity?, action?, extras?}` or `{intent}`; the same checks as `POST /launch` |
| `dayside.screen(on)` | `true` when accepted; `false` on a device with no way to do it |
| `dayside.restartApp()` | Restarts the payload in place |
| `dayside.reboot()` | `false` unless this app is device owner |
| `dayside.setBackMode(mode)` | `"page"`, `"reload"` or `"ignore"`; anything else is ignored |
| `dayside.volume(stream)` | A JSON string `{level, index, maxIndex}`, or `{}` in a build with no `volume` |
| `dayside.activity(kind, on)` | `true` when taken. Something happened in the page, so an idle window (`webview.closeIdleSec`) stays: `"command"` (a screen command came in), `"move"` with `on` true when a move begins and false when it ends (held at most 2 min), `"media"`. Any other kind is `false` |
| `dayside.canPinMedia()`, `dayside.pinMedia(json)` | Only in a build that lists `media-service` (the phone); a kiosk's page has neither. See "Page bridge on the phone: pinning media" in `phone.md` |
| `dayside.confirmOwner(json)` | Only in a build that lists `biometric`. Asks the owner for a finger or the screen lock to open Admin; `true` when `dayside:confirmed` will follow. See [ownership](../devices/ownership.md) |

Calls return at once; what they start happens afterwards. Events are DOM
`CustomEvent`s on `window`:

| Event | `detail` | When |
|---|---|---|
| `dayside:confirmed` | `{subject, proof}` or `{subject, reason}` | The answer to `confirmOwner`. `reason` is `cancelled`, `no_lock`, `not_ready` or `failed` |
| `dayside:resume` | `{awayMs, from}` | The kiosk Activity came back to the front; `from` is the package that was there, or null |
| `dayside:pause` | `{to}` | Another app took the front |
| `dayside:back` | `{}` | Back was pressed, in back mode `page` only |
| `dayside:home` | `{}` | Home was pressed, in home mode `page` only, and not within 2 s of the last press acted on |
| `dayside:screen` | `{on}` | The display turned on or off |
| `dayside:key` | `{code, action}` | A key in `webview.interceptKeys` |
| `dayside:network` | `{connected}` | The network came or went |

Remote and keyboard keys that Android delivers to the WebView are not
intercepted; the page receives them as ordinary `keydown` events.

The bridge is that list and no more. It cannot read or write a setting, unlock
the kiosk, run a script or a command, or reach any `debug-tools` route; those are
the control API's, behind the device token. The same holds for the WebSocket: a
client can send only the message types the main reference lists, and none of
them reaches these.

**What reloads the page, and what does not.** A page is reloaded by the app only
when it is already dead: its load failed (retry after
`recovery.reloadOnPageFailureSec`, doubling to `recovery.maxRetrySec`), the network
returned while the page was in that failed state, its renderer process went away,
or its renderer stayed unresponsive for `recovery.rendererUnresponsiveSec`.

Two of those have limits. An address the page navigated to itself that fails three
times in a row is given up: the kiosk loads its start page. The start page is
retried for as long as it takes. And a renderer that dies again within five minutes
of its page being loaded is not rebuilt and reloaded at once: the second loss waits
`recovery.reloadOnPageFailureSec`, the third and later wait `recovery.maxRetrySec`,
and the local error page shows while it waits. A load that succeeds in between
does not clear that count; five minutes of a live renderer does. A reset asked for
with `POST /kiosk/renderer/reset` is not counted. A slow
page is alive and is left alone, and so is a healthy page while the network comes
and goes: the page's own sockets reconnect. There is no heartbeat or frame-rate
watchdog that reloads.

Not proven until it runs on a device: every WebView behavior above, which
`androidx.webkit` features each device's WebView reports, the overlay windows over
another app, and the vector TV banner on the Shield's home row.

## `lockdown`

Needs `webview-host`, `accessibility` and `device-owner`, which declares the
device-admin receiver and provides the admin and owner facts (`README.md`,
"`device-owner`"). **Nothing in this section has run on a
device.** It keeps the kiosk in front. Once a second a watcher reads the windows on
screen through the accessibility service and decides whether to bring the kiosk
back. The decision, in order:

1. Not locked, or the display is off: stay. A display whose state cannot be read
   counts as on.
2. This second's sample found another package's application window active:
   - closed by a package gate (`lease-gate`): **recall**, whatever the lists say;
   - it matches `lockdown.allowedApps` or a live exemption: stay;
   - it is Android Settings while a pairing the page started waits on the
     system's pairing dialog: stay;
   - the kiosk Activity is not resumed and this is inside
     `lockdown.recallGraceMs` of first leaving the kiosk: stay;
   - otherwise: **recall**. This holds whether or not the kiosk Activity is
     resumed. On Android 10 and later every visible activity is resumed, so with
     another app beside the kiosk in split screen the kiosk's own lifecycle says
     "in front" while the other app is in use.
3. The kiosk Activity is resumed: stay.
4. Android's lock screen is showing: **recall**. The page shows over it, PIN or not.
5. The accessibility service is not bound, or this second's sample identified no
   application window: **recall**. The watcher fails closed. The front is what
   this sample saw and never the last package seen earlier.
6. This app's own package is the active window: stay.

A build that lists `lockdown` also declares the kiosk Activity not resizable and
without picture-in-picture, so split screen cannot be entered with it.

A recall starts the kiosk Activity from the accessibility service (the one way
measured to work from the background on Android 10), then tries HOME, then a plain
start. `lastRecall` says how: `accessibility`, or `service-start-unverified` (with
`home+` in front when HOME was pressed) when the accessibility service is not
bound. A start from the service does not fail when Android ignores it, so that
value means "asked", and `lastRecall.a11yBound` is false with it.

Recalls are paced. The first three of an unbroken run go out a second apart; after
that the gap doubles from two seconds to thirty, and no minute holds more than
twelve. A tick with nothing to recall ends the run. `recallsHeldBack` in
`GET /lockdown` counts the ticks that wanted a recall and waited. The watcher runs
at a fixed delay, so a device waking from a long sleep runs one tick, not one for
every second it slept. A tick that throws is logged and still ends in a recall
when the kiosk is locked. Each foreground change is written to the shell log with
the windows that came before it.

**Modes.** `lockdown.mode` is `auto` (default), `app` or `owner`; the mode in force
is read at run time and reported by `GET /lockdown`. `app` needs no special
authority. `owner` runs only where this app is device owner and adds lock task, a
persistent HOME preference (once the HOME alias is enabled), a disabled status bar
and keyguard, and (with `lockdown.ownerRestrictions`) the safe-boot, factory-reset,
add-user and apps-control restrictions, plus hiding the packages in
`lockdown.ownerHidePackages`. The package that provides the WebView and this app
are never hidden. Asking for `owner` without ownership runs `app` and says so in
`modeError`.

**Owner mode has two exits, and no PIN.** Children overlook, guess and remember PINs,
and a shared code cannot say who used it.

1. **Unlock** from Admin or `POST /lockdown/unlock`, while the server or a trusted
   computer reaches the device. It ends by itself.
2. **Owner release over ADB** from a computer the device trusts, which works over a
   cable with no network: `adb forward tcp:18781 tcp:8781`, then `POST /owner/release`
   on that port with the recovery token. `POST /device-owner/resume` undoes it. With
   expired tokens, pair again first (`README.md`, "Authentication").

Prove the ADB exit once on a device before leaving it in owner mode.

**Settings are applied when they change.** `lockdown.enabled`, `lockdown.mode`,
`lockdown.immersive`, `lockdown.statusBarShield`, the owner settings and
the allowlist take effect when they are set. Turning lockdown off in owner
mode leaves lock task and gives the status bar back without a payload restart.

| Device | What is possible |
|---|---|
| Shield | `app` only. It has no `android.software.device_admin` feature: no device admin, no device owner, no lock task |
| Portal | `owner`: this app has been device owner since the cutover (2026-12-08). `app` while an owner hold is set, until `POST /device-owner/resume`. Its admin declares `support-transfer-ownership` |
| Piano tablet | `app`, with a device admin for screen-off once it is activated |

**The home app.** Installing a build that lists `lockdown` adds no home candidate.
The HOME filter is on an activity-alias of the kiosk Activity
(`<package>/dev.daysidestation.dayside.cap.lockdown.shell.KioskHome`) that is declared
disabled, and a disabled component is not offered as a home app. A HOME filter
live at install would give the device a second candidate; on Android 9 that can
clear the current default and put a chooser in front of an unattended kiosk at
the next Home press. The build reads each device's merged manifest back and fails
when a HOME filter is anywhere but on that disabled alias, and `verify-build`
checks the APK the same way.

`POST /lockdown/home` `{enabled: true|false}` enables or disables the alias on the
device (`PackageManager.setComponentEnabledSetting`, without killing the app). It
is the only thing that does. Enabled, this app is a candidate; it becomes the home
app when chosen on the device (`cmd package set-home-activity` with the alias's
name). `GET /lockdown` reports `homeAlias` (`enabled` or `disabled`) beside
`homeIsKiosk`, which is what the system resolves HOME to, read every five seconds.

**A Home press.** Once the alias is the home app, a Home press starts the kiosk
Activity through it. The Activity is `singleTask`, so a running one gets the
intent in `onNewIntent`, which the shell forwards to the payload
(`KioskController.onHostNewIntent`). Without `webview.homeButton` that only brought
the page forward. Now the payload looks at the intent:

- Only an `ACTION_MAIN` intent with `CATEGORY_HOME` counts. The shell's own start,
  a recall (`kioskIntent()`, an explicit intent with no category), a load asked for
  over the API and a link all leave the page alone.
- Lockdown's recall can fall back to pressing Home itself through the accessibility
  service (when the start from the accessibility context failed and HOME is the
  kiosk). It says so first (`KioskSurface.syntheticHomeAhead()`), and the one HOME
  intent within 3 s after that is taken to be the recall's and is not acted on.
  When the accessibility press is not sent after all, lockdown takes the
  announcement back (`syntheticHomeCancelled()`), so a person's Home in those 3 s
  still counts.
- `webview.homeButton` decides the rest: `reload` loads the start URL (not the
  current page, as Back's `reload` does), `page` sends `dayside:home`, `ignore` does
  nothing. Presses within 2 s of the last one acted on are dropped, so a held or
  repeated Home reloads once. A link that was waiting for the window and was opened
  by the same intent stands, and nothing is reloaded over it.
- A Home press while the kiosk Activity does not exist creates it, and a new
  Activity loads the start URL anyway.
- **Unverified on the Shield:** that a Home press reaches the one running kiosk
  Activity. Android 10 and 11 can start a `singleTask` activity reached through a
  HOME alias as a second instance in the home task, in which case the press
  creates a new Activity (it still loads the start URL) instead of reaching
  `onNewIntent`, and two kiosk windows exist. Check for it with
  `dumpsys activity activities | grep -c KioskActivity`, which must be 1.

Every press is noted in the shell log (`home pressed: <action>`) and sent to the log
store as `kiosk.home-pressed` `{action, mode}`, where `action` is `reload`, `page`,
`ignore`, `debounced`, `recall`, `link`, `no-window` or `failed`. The page's address
is not logged.

| Method | Path | Body | Answer |
|---|---|---|---|
| GET | `/lockdown` | | The contract's `locked`, `mode`, `homeIsKiosk`, `allowedApps`, `foreground`, `foregroundActivity`, `kioskInForeground`, `recallsSinceBoot`, `lastRecall` (null before the first recall; `{atMs, from, reason, how, a11yBound}`). Also `enabled`, `required`, `watcher` (`running` or `stopped`), `homeAlias`, `home`, `exemptions`, `blockedPackages`, `packageHiding` `{supported, reason}`, `pairingDialogAllowed`, `recallsHeldBack`, `a11yBound`, `adminActive`, `deviceOwner`, `lockTaskActive`, `overlayGranted`, `shieldShown`, `inputLock`, `trail`, `ownerHold` (null, or why owner policy is held back), and when they apply `relockAtMs`, `allowedAppsError`, `ownerError`, `modeError` |
| POST | `/lockdown/lock` | | `{locked:true, mode}`; 501 with reason `lockdown.enabled is false` when lockdown is neither enabled nor required |
| POST | `/lockdown/unlock` | `{forMs?}` | `{locked:false, relockAtMs}`; 501 as above; 400 for a `forMs` that is not a positive number |
| POST | `/lockdown/home` | `{enabled}` | `{homeAlias, homeIsKiosk, home, note}`; 400 without a boolean; 409 `not_ready` before lockdown has started; 500 `home_alias_failed` with `message` when the package manager refused |
| POST | `/lockdown/owner/transfer` | `{to:"<package>/<receiver>"}` | `{transferred:true, to, deviceOwner:false}`; 409 `transfer_not_configured` (the setting is empty), `target_not_allowed`, `not_device_owner`; 501 below Android 9; 500 `transfer_failed` with `exception`, `message`, `policyReleased:true` |
| POST | `/lockdown/input` | `{locked, lockedUntil?, revision?}` | `{inputLocked, revision, lockedUntil}`; 409 `stale_revision` for an older or conflicting command |

`GET /lockdown` answers from memory and makes no system call, so it can be polled
every second. `foreground` is this app's package whenever the kiosk Activity is
resumed, else the watcher's sample if it is fresh, else null. `recallsSinceBoot`
counts since the payload started.

**Lockdown that nobody can switch off by accident.** `lockdown.enabled` is on only
through a stored override on a device being switched over, and stored overrides
can be lost: the lifeline's settings reset deletes them, and a file can be
damaged. `lockdown.required` closes that. It is compiled per device (default
false), cannot be changed on the device (`POST /settings` and `DELETE /settings`
answer `400`), and a stored override for it is ignored. When it is true, lockdown
is enforced whatever `lockdown.enabled` says, `POST /settings` refuses
`lockdown.enabled: false` with a `400` that names the reason, and the lifeline's
settings reset leaves the device locked. Only an unlock, which always ends,
relaxes it. It is set in the device file, so changing it takes a rebuild and an
install.

The settings store itself: an overrides file that cannot be read is logged once
(without any value) and reported in `GET /status` as `settingsProblem`; the last
good file is kept beside it as `.bak` and used when the file is unreadable or
missing; and every write is forced to disk before it replaces the file.

**Releasing and moving device ownership.** Where this app is device owner:

- `POST /device-owner/release` (the `device-owner` capability's route, which calls
  lockdown as one of its owner-policy holders) undoes the policies owner mode sets: the
  persistent preferred HOME, the lock-task packages and features, the status-bar
  policy, the four user restrictions and every package in
  `lockdown.ownerHidePackages`. A test over a recording stand-in for
  `DevicePolicyManager` shows the state after apply and release equals the state
  before, but for the keyguard. **Android's lock screen stays off for good**: this app turns it
  off at every start where it is device owner, in either mode and under a hold, and
  no release turns it back on. Android ignores that while a PIN or pattern is set; the
  page then shows over it (`webview.showWhenLocked`), and comes back over it after a Home press. It also sets an **owner hold**: a marker beside the payload's state that
  survives restarts, payload swaps and a settings reset. While it exists this app
  reports `mode: app` and applies no owner policy, though it is still the owner.
  `POST /device-owner/resume` clears it, and lockdown applies its policy again if the
  kiosk is locked.
- An unlock does less: it leaves lock task and gives the status bar back, and
  keeps the home preference, the restrictions and the hidden packages for the
  relock.
- The lifeline's `POST /owner/release` is for a payload that is broken. The shell
  does the minimum itself, with no payload: it sets the hold, clears the home
  preference and the lock-task packages, enables the status bar,
  and asks the kiosk Activity to leave lock task. Restrictions and hidden packages
  are the payload's to undo.
- `POST /lockdown/owner/transfer` hands ownership to another admin with
  `DevicePolicyManager.transferOwnership` (Android 9). It is allowed only when
  `to` equals the setting `lockdown.ownerTransferTarget`, which is empty by
  default, so by default every transfer is refused. This app's policy is released
  first, because a transfer carries the owner's policies to the new owner. If the
  system refuses the transfer, the answer has the exception and this app stays the
  owner with its policy released and held.
- When ownership is transferred **to** this app, its admin receiver sets the owner
  hold and logs the event. Nothing is applied until `POST /device-owner/resume`.
- None of these gives ownership up: after each the app is still device owner. To
  stop being owner, release the policy here first, then use the `device-owner`
  capability's adb release (`clearDeviceOwnerApp`; `README.md`, "`device-owner`").

`transferOwnership` has not run on the Portal's firmware in either direction.

**An unlock always ends.** With no `forMs` it lasts `lockdown.maxUnlockMin`
minutes; a longer `forMs` is cut to that. The setting takes 1 to 60 and cannot be
switched off. The unlock is stored and survives a restart; a stored unlock with no
end, with an end beyond the ceiling, or that cannot be read, is locked. The page
bridge has no way to unlock: unlocking is this route, behind the token.

**`POST /lockdown/input`** is beyond the control API contract. It is the ordered
stop and release the Portal's old helper used to take on `PUT /lockdown`: while the input
lock is active the volume keys do nothing. A release must carry a higher revision
than the stop it clears; a malformed command releases nothing. The backend's
`input-lock` supervision capability calls it (`DaysideAndroidInputLockAdapter`;
see `__docs/reference/supervision/parental-stop.md`).

**Exemptions.** Three things may be in front of a locked kiosk without being on
`lockdown.allowedApps`, each for a limited time: an app `POST /launch` started
(until it has been seen in front and then three samples in a row show something
else there, or 30 seconds if it never appears; one sample of a system dialog
passing over it does not end it),
the system's package installer while `POST /update` waits for its confirmation,
and Android Settings while a pairing the page started waits on the system's
dialog. A timed exemption never lasts more than an hour. `GET /lockdown` lists
those in force under `exemptions`.

The installer's exemption is granted only once an update's APK has been
downloaded and has passed every check, at the moment it is handed to the system
installer. A download that fails, a hash that does not match or an APK of another
package opens nothing. It ends when the update does: at once when the install
fails or nobody confirms it within 90 seconds (as `GET /update` finds out), by
its own two-minute limit otherwise, and with the process when the install goes
through.

**The package gate.** `lockdown` provides the gate `lease-gate` enforces through.
A closed package is recalled whenever it comes to the front and `POST /launch`
refuses it; where this app is device owner it is hidden as well. The gate is ready
only while the kiosk is locked, so with `lockdown.enabled` false, or during an
unlock, nothing is enforced and `GET /lease` reads `ready:false`. A closed app is
only kept from the front; it may keep running in the background.

**The Portal's Control Center.** With `lockdown.dismissControlCenter` on (the
Portal's device file), the swipe-up panel is pushed back down, as the old helper
did: a system window covering most of the display is the signal, and after the
open animation a downward swipe is sent, checked, and repeated up to six times.
It is left alone during an unlock window. The window events it needs are asked of
the accessibility service only while the setting is on.

| Setting | Default | Meaning |
|---|---|---|
| `lockdown.enabled` | true (false in every device file) | Master switch. Off: never locked, nothing recalled, unless `lockdown.required` is true. Cannot be set false while that is true |
| `lockdown.required` | false; compiled only | Enforce lockdown whatever `lockdown.enabled` and the stored overrides say. Cannot be changed on the device |
| `lockdown.ownerTransferTarget` | empty | The one admin component (`<package>/<receiver>`) ownership may be transferred to. Empty refuses every transfer |
| `lockdown.mode` | `auto` | `auto`, `app`, `owner` |
| `lockdown.allowedApps` | empty | What may stay in front: `com.example.app`, `com.example.*`, `com.example.app/.Activity`, comma-separated. A list that does not parse allows nothing and is reported in `allowedAppsError` |
| `lockdown.recallGraceMs` | 0 | Grace before recalling |
| `lockdown.maxUnlockMin` | 60 | Length of an API unlock with no `forMs`, and the ceiling for every unlock. 1 to 60 |
| `lockdown.immersive` | true | Immersive fullscreen while locked |
| `lockdown.statusBarShield` | true | A touch-eating strip over the status bar while locked; needs `SYSTEM_ALERT_WINDOW` |
| `lockdown.selfEnableAccessibility` | true | Put the accessibility service back when it is found unbound; needs `WRITE_SECURE_SETTINGS` |
| `lockdown.ownerRestrictions` | false (true on the Portal) | Owner mode: the four user restrictions. They persist until `POST /device-owner/release` |
| `lockdown.ownerHidePackages` | empty (on the Portal, the list the old helper had) | Owner mode: packages to hide |
| `lockdown.dismissControlCenter` | false (true on the Portal) | Push the Portal's Control Center back down |
| `lockdown.replaceScreensaver` | false (true on the Portal) | Keep Android's screensaver off and this app's empty one chosen, at every start and every 5 s; needs `WRITE_SECURE_SETTINGS`. A Portal starts a screensaver at every sleep even when they are off, and falls back to Meta's, which opens Meta's home screen, when the chosen one is missing. Turning this off leaves the last choice in place |

The grants `lockdown` needs, over ADB. `<package>` is the device's application id.
None has been run. The complete list per device is under "One-time grants" below.

```bash
# Screen off through a device admin (piano tablet, Portal). Not possible on the Shield.
adb shell dpm set-active-admin <package>/dev.daysidestation.dayside.cap.lockdown.shell.DaysideAdminReceiver
# The accessibility service: the watcher, and the Shield's screen off. Append to the existing value.
adb shell settings get secure enabled_accessibility_services
adb shell settings put secure enabled_accessibility_services <existing>:<package>/dev.daysidestation.dayside.cap.accessibility.shell.DaysideAccessibilityService
adb shell settings put secure accessibility_enabled 1
adb shell pm grant <package> android.permission.WRITE_SECURE_SETTINGS
# The status-bar shield and the overlay layers
adb shell appops set <package> SYSTEM_ALERT_WINDOW allow
# Home app, when a device is switched (not before). First POST /lockdown/home {"enabled":true}.
adb shell cmd package set-home-activity <package>/dev.daysidestation.dayside.cap.lockdown.shell.KioskHome
```

The receiver is the `device-owner` capability's; its class name has not changed
since it was lockdown's. This app has been device owner on the Portal since its
cutover (2026-12-08). No command here sets it; `POST /lockdown/owner/transfer`
hands it on. Giving ownership up altogether (`clearDeviceOwnerApp`) is the
`device-owner` capability's adb release, after `POST /device-owner/release`.

## `screen-power`

**Nothing in this section has run on a device.**

| Method | Path | Body | Answer |
|---|---|---|---|
| POST | `/screen` | `{on}` | `{screenOn}`, read back from the display's own state. `ok` is true only when that state is the one asked for; otherwise `ok:false`, `error:"screen_state_unchanged"`. Off on a device with no way to do it: 501 with the reason |
| POST | `/screen/brightness` | `{level}` 0 to 255 | `{level}` read back; 501 with reason `WRITE_SETTINGS is not granted` without the grant |
| POST | `/device/reboot` | | `{rebooting:true}`; 501 with reason `device owner required` otherwise |

How the display is turned off is chosen at each request:

1. An active device admin (the one `lockdown` declares): `lockNow`.
2. Else a bound accessibility service, on Android 9 or later: the lock-screen
   action. This is the Shield's only way.
3. Else 501: `device admin or a bound accessibility service required` (below
   Android 9: `device admin required`).

The display is turned on with a wake lock. Its state is read from
`Display.getState()`. `PowerManager.isInteractive()` is wrong on the Portal and is
not used. Each change is published once as `screen` `{on}`, which the page
receives as `dayside:screen`. While the payload runs the capability holds a
partial wake lock and a Wi-Fi lock (settings below) so the control API still
answers with the display off, and it takes the wake lock for a screen-off even
when the setting is off. Reboot needs device owner: never on the Shield, and on
the Portal only after ownership is transferred.

| Setting | Default | Meaning |
|---|---|---|
| `power.keepScreenOn` | true | Keep the kiosk window's screen on |
| `power.wifiLock` | true | Hold a high-performance Wi-Fi lock |
| `power.preventSleepWhileScreenOff` | true | Hold a partial wake lock |
| `power.screenVerifyMs` | 3000 | How long `/screen` waits for the display to change |
| `power.wakeCooldownMs` | 8000 | Least time between two wakes by a played note |
| `power.noWakeStart`, `power.noWakeEnd` | empty | `HH:mm` local window in which a played note wakes nothing |
| `power.wakeSuppressUntilSec` | 0 | Epoch seconds before which a played note wakes nothing; 0 = no hold. The backend sets it for a manual screen-off hold and clears it with 0 when the panel is woken on purpose (the old piano-bridge APK's `fkbWakeSuppressUntilEpochMs`). Seconds, because settings are 32-bit integers; the range ends in January 2038. A note refused by it uses up no cooldown |

One-time grant: `adb shell appops set <package> WRITE_SETTINGS allow` (brightness).

## `volume`

**Has not run on a device.** `GET /volume?stream=3` and `POST /volume`
`{level: 0..100, stream?}` answer `{stream, level, index, minIndex, maxIndex}`.
A stream whose lowest index is 1 (the alarm and call streams on some devices)
cannot be set to 0: level 0 sets its minimum there, answers `ok:true`, and
`minIndex` says what the minimum is. Below Android 9 the minimum cannot be asked
and is taken as 0. `level` maps
onto the stream's index range rounding down, as Fully did; the `level` read back
is the smallest percentage that sets the same index again, so writing a read value
back moves nothing. `POST` answers `ok:true` only when the index read back is the
one asked for; a stream something else holds answers `ok:false`,
`error:"volume_unchanged"` with what the stream reads. `stream` is an Android
stream number 0 to 10, 3 (music) by default.

## `app-launcher`

**Has not run on a device.** `POST /launch` takes `{package, activity?, action?,
extras?}` or `{intent: "intent:#Intent;...;end"}` and answers `{launched:true,
component}`, or `ok:false` with `error`:

| `error` | Meaning |
|---|---|
| `not_allowed` | The activity the request resolves to is not in `launcher.allowed`, or a package gate has closed its package, or it resolves to the system's chooser |
| `not_installed` | Nothing on the device resolves it |
| `start_refused` | The system refused the start |
| `launch_not_observed` | Started, and not seen in front within `launcher.confirmMs` (only where the foreground can be seen) |

A malformed request is `400`. Every request is resolved to one explicit activity
first, and that activity is what is checked and what is started, so an action-only
request or an `intent:` URI cannot reach an app that is not listed. An `intent:`
URI with a selector, or carrying a `file:` or `content:` URI, is refused as
malformed, and no flag from the request reaches the start. `extras` are strings
only. The page's `dayside.launch()` goes through the same two steps as the route.

A launched package may stay in front until it has been seen there and leaves; it
does not need to be in `lockdown.allowedApps`. When the launch was allowed only by
a rule that names one activity (`com.example.game/.Play`), only that activity is
exempt: another screen of the same package is recalled. A rule for the whole
package, or a wildcard, exempts the package. The answer carries
`observedInFront`: true when the watcher saw it, null when there is no bound
accessibility service to see with.

`launcher.allowed` (default empty: nothing may be launched) uses the allowlist
syntax. It is separate from `lockdown.allowedApps` on purpose: the first is what
may be started, the second what may stay in front with no launch at all. Each
device file sets what that device may launch.

## `debug-tools`

**Has not run on a device.** What an operator needs to see and poke a kiosk
without ADB. Every route needs the device token, like every route, and that is the
only way in: nothing here is offered to the page bridge or the WebSocket.

| Method | Path | Body / query | Answer |
|---|---|---|---|
| GET | `/debug/info` | | `device`, `model`, `sdkInt`, `elapsedRealtimeMs` |
| GET | `/debug/screenshot` | | `image/png` bytes of the WebView's own drawing when the web kiosk is in front; on a native-home build, otherwise, of the Dayside window in front (the home, the kid space, the phone screens), through `WindowCapture` (PixelCopy). A game or another app in front answers 409 `game_in_front` / `not_in_front` |
| POST | `/debug/eval` | `{js, timeoutMs?}` | `{result}`: the script's value from the live page, as JSON |
| GET | `/debug/html` | | `{html}` of the current document |
| GET | `/debug/fps` | `?ms=1000` | `{fps, frames, ms, visible}` sampled in the live page |
| POST | `/debug/exec` | `{cmd, timeoutMs?}` | `{exitCode, stdout, stderr, stdoutTruncated, stderrTruncated, timedOut, ms}` |
| GET | `/debug/logcat` | `?lines=500&filter=` | `text/plain`, with the header `X-Dayside-Log-Scope` |
| POST | `/speak` | `{text, locale?}` | `{queued:true}` |
| POST | `/sound` | `{url, loop?, stream?}` or `{stop:true}` | `{playing}` |

Errors, beyond `401` and a malformed body's `400`:

| Route | Status | `error` | When |
|---|---|---|---|
| screenshot, eval, html, fps | 501 | `unsupported` | The build has no `webview-host` |
| screenshot, eval, html, fps | 409 | `no_kiosk_activity` | The kiosk has no window |
| screenshot | 500 | `capture_failed` | The capture threw, or is not a PNG |
| eval, html, fps | 408 | `timeout` | The page did not answer in time |
| eval, html | 200 | `js_error` | The script threw, or its Promise rejected; `message` has the page's text |
| eval, html | 413 | `result_too_large` | Over the limit; `size` and `max` in characters |
| exec | 501 | `unsupported` | `debug.execEnabled` is false (reason `debug.execEnabled is false`) |
| exec | 500 | `exec_failed` | The command could not be started |
| logcat | 400 | `bad_request` | `lines` is not a whole number from 1 to 5000, or `filter` is over 200 characters or holds a line break |
| logcat | 500 | `logcat_failed` | The log could not be read |
| speak | 501 | `unsupported` | No text-to-speech engine, or none with a voice for `locale` |
| speak | 200 | `speak_refused` | The engine did not take the text |
| speak | 400 | `bad_request` | No text, text over 4000 characters, or a `locale` that is not a language tag |
| sound | 400 | `bad_request` | No URL, a URL that is not http or https, an origin the kiosk does not trust, a redirect that leaves those origins, more than three redirects, or `stream` outside 0 to 10 |
| sound | 502 | `sound_unreachable` | The URL could not be reached while its redirects were followed |
| sound | 200 | `sound_failed` | The player could not prepare the URL within 10 seconds |

**Screenshot.** The WebView is drawn into a bitmap on the main thread. That is the
page's own drawing: a video surface, WebGL content or another app's window may be
black or absent.

**Eval.** The script runs in the live page with no reload. A returned Promise is
waited for. `timeoutMs` is a whole number from 100 to 60000 and defaults to
`debug.evalTimeoutMs`. The result is capped at 1 MiB of JSON text (1048576
characters); the cap is applied inside the page, so a larger value never leaves
it. On a timeout the parked result slot is removed from the page.

**HTML.** The document's `outerHTML`, up to 8 MiB.

**FPS.** Counts `requestAnimationFrame` callbacks in the live page for `ms`
milliseconds (100 to 10000). The page is not reloaded and nothing is added to its
document; the counter keeps one entry on `window.__dlEval` while it runs and
removes it when read. With the display off no frame runs: the route answers `408`
three seconds after the sampling time and cancels its pending frame request.

**Exec.** `sh -c <cmd>` as the app's own uid, so the app sandbox bounds it: no
root, no other app's data. `timeoutMs` is 100 to 60000 and defaults to
`debug.execTimeoutMs` (10 seconds); a command past it has its process killed and
answers `timedOut: true`, `exitCode: -1`. `stdout` and `stderr` are each kept up
to 256 KiB and then cut, ending in a line that says so
(`stdoutTruncated`, `stderrTruncated`). The route answers `501` until
`debug.execEnabled` is true; that setting can be changed only through
`POST /settings`, behind the token.

**Logcat.** `logcat -d -v time -t <lines>` run as an argument list with no shell;
`filter` is a plain, case-insensitive substring applied in the app and never
reaches a command. Other apps' lines need `READ_LOGS`, granted once over ADB.
The header `X-Dayside-Log-Scope` reads `all` with the grant and `own` without
it, when the text holds this app's lines only.

**Speak.** Android's text-to-speech engine, created at the first request.
`queued: true` is answered after the engine accepted the text.

**Sound.** The device fetches the URL itself, so the URL is restricted: http or
https only (never `file:` or `content:`), and only from an origin the kiosk
already trusts, which is the start URL's origin and `webview.bridgeOrigins`.
`debug.soundOrigins` adds origins; `*` there allows any http or https origin.
Redirects are not followed automatically. The app asks each address where it
redirects to, holds every hop to the same origin rule, takes at most three, and
hands the player the address that answered without redirecting. One sound plays
at a time; `playing: true` is answered once it started.

**What is logged.** These routes carry what is on the screen and in the page, so
none of that is written anywhere:

| Route | Event log (`GET /log`) | Log store |
|---|---|---|
| eval | `debug.eval` with `outcome`, `ms`, `resultChars` | The same. Never the script, its result or its error text |
| screenshot | `debug.screenshot bytes=<n>` | Nothing |
| html | `debug.html chars=<n>` | Nothing |
| fps | `debug.fps` with `fps`, `frames`, `ms` | The same |
| exec | `debug.exec exit=<code> ms=<n> cmd=<first 200 characters>`; the command is also in the shell log before it runs | `debug.exec` (warn) with `cmd`, `exitCode`, `ms`, `timedOut`, `from`. Never the output |
| speak, sound | The text's length; whether it played | Nothing |

| Setting | Type | Default | Meaning |
|---|---|---|---|
| `debug.execEnabled` | BOOLEAN | false | Allow `POST /debug/exec` |
| `debug.execTimeoutMs` | INTEGER | 10000 | Its default timeout; 100 to 60000 |
| `debug.evalTimeoutMs` | INTEGER | 5000 | Default timeout of eval and html; 100 to 60000 |
| `debug.soundOrigins` | STRING | empty | Origins `POST /sound` may fetch beyond the kiosk's own; `*` for any |

One-time grants: `pm grant <package> android.permission.READ_LOGS` (other apps'
log lines) and `pm grant <package> android.permission.DUMP` (`dumpsys` through
exec).

## One-time grants

What each device needs once, over ADB, after the app is installed. `<serial>` is
the device's ADB serial and `<package>` its application id. **None of these has
been run.** They survive an update signed with the same key; a fresh install
needs them again.

Every device:

```bash
# The accessibility service: the lockdown watcher, recall, key filtering, the update tap.
# APPEND to the existing value; do not replace another service.
adb -s <serial> shell settings get secure enabled_accessibility_services
adb -s <serial> shell settings put secure enabled_accessibility_services <existing>:<package>/dev.daysidestation.dayside.cap.accessibility.shell.DaysideAccessibilityService
adb -s <serial> shell settings put secure accessibility_enabled 1
# Lets the app put its own service back when Android unbinds it.
adb -s <serial> shell pm grant <package> android.permission.WRITE_SECURE_SETTINGS
# The status-bar shield, the overlay layers, and the Shield's microphone anchor.
adb -s <serial> shell appops set <package> SYSTEM_ALERT_WINDOW allow
# Brightness.
adb -s <serial> shell appops set <package> WRITE_SETTINGS allow
# Page microphone and camera.
adb -s <serial> shell pm grant <package> android.permission.RECORD_AUDIO
adb -s <serial> shell pm grant <package> android.permission.CAMERA
# Other apps' lines in /debug/logcat, and dumpsys through /debug/exec.
adb -s <serial> shell pm grant <package> android.permission.READ_LOGS
adb -s <serial> shell pm grant <package> android.permission.DUMP
# POST /update: install this app's own updates.
adb -s <serial> shell appops set <package> REQUEST_INSTALL_PACKAGES allow
# Keep battery optimization and a vendor's app-sleeping feature away from the service.
adb -s <serial> shell dumpsys deviceidle whitelist +<package>
```

| Device | Also |
|---|---|
| Piano tablet | `dpm set-active-admin <package>/dev.daysidestation.dayside.cap.lockdown.shell.DaysideAdminReceiver` (screen off); `pm grant <package> android.permission.ACCESS_FINE_LOCATION` (Bluetooth scans); `pm grant <package> android.permission.READ_EXTERNAL_STORAGE` |
| Portal | `pm grant <package> android.permission.ACCESS_COARSE_LOCATION` (Bluetooth keyboard diagnostics). This app is device owner; no command here sets it |
| Shield | `pm grant <package> android.permission.ACCESS_FINE_LOCATION` (controller pairing scans). No device admin and no device owner are possible |

When a device is switched, and not before. The alias is enabled first, with
`POST /lockdown/home {"enabled":true}` (`dayside-device <device> lockdown home on`):

```bash
adb -s <serial> shell cmd package set-home-activity <package>/dev.daysidestation.dayside.cap.lockdown.shell.KioskHome
```

`GET /status` (`a11yBound`, `batteryOptExempt`, `switches`, `settingsProblem`) and
`GET /lockdown` (`a11yBound`, `adminActive`, `deviceOwner`, `overlayGranted`,
`homeAlias`, `homeIsKiosk`) report what took.

## Default home watchdog

The backend keeps a kiosk's default HOME app set, over ADB. Unlike the rest of
this page it does not depend on the Android kiosk app: it watches whatever
component the device is told to have, usually `KioskHome`.

**Why.** Android clears the preferred HOME when the set of HOME candidates
changes, and Android 11 does it on any install or update that adds or changes
one. On 2026-12-01 a streaming app (Kocowa) that declares a HOME activity was
updated on the living-room Shield; the default was cleared and the next Home
press put Android's "Select a Home app" chooser over the kiosk. The kiosk cannot
set its own default without device owner, which the Shield cannot have. The
backend already reaches it over ADB, and `cmd package set-home-activity` was the
fix by hand.

**Config.** Per device in `devices.yml`, under `device_control`. Declared, never
inferred: no block, or `watch` other than `true`, and the device is not read.

```yaml
{device-id}:
  device_control:
    home:
      component: com.spocky.projengmenu/.ui.home.MainActivity  # the expected default HOME
      watch: true
  content_control:
    fallback:          # the ADB target; the same block the content adapters use
      provider: adb
      host: {device-address}
      port: 5555
```

On a device running this app the component is
`<package>/dev.daysidestation.dayside.cap.lockdown.shell.KioskHome` (on the Shield,
`dev.daysidestation.dayside.shield/dev.daysidestation.dayside.cap.lockdown.shell.KioskHome`).
A device that declares `watch: true` with no `content_control.fallback` of
`provider: adb`, or a `component` that is not `package/class`, is skipped with
`device.home.not_watched {deviceId, reason}` at startup.

**Changing the home app on purpose.** The watchdog enforces `component` and
nothing else, so every deliberate change of the default HOME is a config change
first:

- **Switching the home app on the device** (`dd lockdown home on` or `off`, then
  `set-home-activity`): switch on the device first, then at once set `component`
  to the new home (or `watch: false`) and restart the backend. devices.yml is read
  once at startup, and the restarted watchdog's first read, at boot, then finds
  HOME already right. In the other order its first read would try to set a
  component that is not yet a candidate and use up its repair budget.
- **Someone picks another launcher with "Always"** on the device, or with
  `set-home-activity` by hand: that is reverted at the next read, like any other
  change (`device.home.repaired`). The way out is `watch: false` (or the new
  `component`) and a backend restart.

**Where it runs.** Only in the prod container with the scheduler on (`isDocker
&& enableScheduler`, the piano bridge supervisor's gate). A dev backend reads the
same devices.yml and can reach the same devices over ADB; it logs
`device.home.watchdog.skipped {reason, isDocker, enableScheduler}` and reads
nothing.

**What it does.** At boot and every 5 minutes, per device:

1. `cmd package resolve-activity --brief -a android.intent.action.MAIN -c android.intent.category.HOME`, last line.
2. The expected component (`pkg/.Cls` and `pkg/pkg.Cls` compare equal): nothing.
3. `android/com.android.internal.app.ResolverActivity` (no default) or any other
   component: `cmd package set-home-activity <expected>`, then read again. The
   repair counts only if the re-read shows the expected component.

A repair changes a preference only. It sends no key event, closes nothing and
launches nothing. If the chooser is on screen at that moment it stays there
(`device.home.chooser_visible`); the next Home press goes to the right app.

There is no separate "came back" hook: the read is the reachability check, so a
device that returns with HOME cleared is repaired by the first read that reaches
it, within one interval.

**Repair cap.** At most 3 repairs per device in any hour. A fourth needed within
the hour means something keeps undoing it; the watchdog logs one error and stops
repairing that device. It also stops after a repair that is refused or does not
show on the re-read. It keeps reading quietly while stopped and resumes once HOME
is right again (set by hand, or by whatever stopped undoing it).

**Logs** (`module: device-home-watchdog`):

| Event | Level | Meaning |
|---|---|---|
| `device.home.watch_started` | info | Once at boot: watched devices, expected components, interval |
| `device.home.not_watched` | warn | A device declared `watch: true` but cannot be watched (`no-adb`, `bad-component`) |
| `device.home.checked` | debug, sampled | Every read: `{deviceId, home, expected, ok}` |
| `device.home.repaired` | info | `{deviceId, was, now, wasChooser, repairsInHour}` |
| `device.home.chooser_visible` | info | The chooser was in front when a repair was needed |
| `device.home.repair_failed` | error | `{deviceId, expected, reason, was, now?, cause}`; `reason` is `repair-cap`, `set-failed` or `verify-failed`. Repairs stop for the device |
| `device.home.held` | debug | A read while stopped that is still wrong |
| `device.home.resumed` | info | HOME is right again after a stop |
| `device.home.watchdog.skipped` | info | Once at boot on any backend that is not the prod container |
| `device.home.unreachable` | warn | First failed read, then once an hour while reads keep failing (`still: true`, `awayMs`, `failures`); the reads in between are `device.home.unreachable_repeat` at debug. Never one warning per poll. Any failed `adb shell` counts, so a command error from a device that did answer is also reported here; the ADB adapter logs that one itself as `adb.exec.error` with the device's message |
| `device.home.reachable` | info | A read succeeds again |
| `device.home.unreadable` | warn | ADB answered but the output named no component. Same rule: once, then once an hour (`device.home.unreadable_repeat` at debug), reset by a good read |

Code: `__backend/src/3_applications/devices/services/HomeActivityWatchdog.mjs`,
`__backend/src/1_adapters/devices/AndroidHomeActivityProbe.mjs`, wired by
`__backend/src/5_composition/modules/homeActivityWatchdog.mjs`.

## Coexistence switches

The app was installed beside the old helper apps before each device was switched
over, and two apps cannot hold the same hardware, so each part of a helper this
app took over has a BOOLEAN switch. It is applied the moment it changes (acquire on
true, release on false), with no payload restart, and reported in `GET /status`
under `switches` as `{setting, active}`, with `error` when the part could not be
taken. Since the cutovers every kiosk device file turns its switches on, except the
Shield's `lease.enabled`.

| Switch | Device | What it holds |
|---|---|---|
| `hid.enabled` | Portal | The USB keyboard claim (and its permission-dialog automation) |
| `volumeKeys.enabled` | Portal | The volume-key filter and the accessibility beep guard |
| `presence.enabled` | Portal | The Bluetooth presence reporter |
| `midi.enabled` | Piano tablet | The BLE-MIDI link to the instrument. This is the existing setting: the connector reads it at every scan and connect decision, and a change reconnects |
| `speaker.enabled` | Piano tablet | The A2DP connector and the audio route guard together |
| `mic.enabled` | Shield | The microphone stream and its port |
| `lease.enabled` | Shield | The lease loop. Off: the lease is not provisioned |
| `webview.launchOnBoot` | Shield | Starting the kiosk Activity when the payload starts, at each boot, payload update and process restart |

`speaker.enabled` used to mean "the Bluetooth panel disconnected the speaker on
purpose" and gated the connector alone. That meaning moved to a new setting,
`speaker.connect`, which the panel's disconnect and assign write; the guard keeps
running through it, so the tablet's own speaker stays clamped. `speaker.enabled`
is now the switch for both halves and is not written by the panel.

## Differences from Fully Kiosk Browser

Fully Kiosk Browser ran these kiosks until 2026-12-08. What an operator used to
it will notice.

| Area | Fully | This app |
|---|---|---|
| Authentication | A password in every URL | A token in the `X-Dayside-Token` header; never in a URL or a log line |
| Back button | Whatever an injected script made of it (a reload, on these kiosks) | `webview.backButton`: `reload` by default, `page` hands it to the page as `dayside:back`, `ignore` drops it. No script is injected |
| Home button | Went to whatever the home app was (Projectivy on the Shield) | `webview.homeButton`: `reload` on the Shield, `ignore` (the page comes forward unchanged) elsewhere, `page` hands it to the page as `dayside:home`. Acts only once lockdown has made the app the home app |
| Rewind key | Mapped to the start page on the Shield: Fully's `keyMappings` was `89=fully://action/loadStartUrl` (read from the live device 2026-12-01), and 30 days of logs show no `MediaRewind` reaching the page | `webview.keyActions`: `MediaRewind=start` on the Shield loads the start URL, once per 2 s; no other device maps a key. The page never sees Rewind, as under Fully. So ArtMode's Rewind cycle (`ArtMode.jsx`, `cycleKeys: [Tab, MediaRewind]` in the living-room screen config) stays shadowed on the Shield as it was under Fully; `Tab` still cycles. See `ops:docs/_wip/bugs/2026-06-19-artmode-mediarewind-double-fire.md` |
| Reload when the network returns | Every page was reloaded (`reloadOnWifiOn`, `reloadOnInternet`) | Only a page in a failed state. A healthy page keeps running and its own sockets reconnect |
| A page that failed to load | Chrome's error page until a timed reload | A local error page naming the URL and the error, retried with doubling backoff |
| Unlock and maintenance mode | Unlocked until someone locked again | An unlock always ends: an hour at most by the API, ten minutes by the PIN. Maintenance mode is an unlock with a duration |
| Overlay | An overlay message and a separate web overlay URL setting | One route with two independent layers; clearing one leaves the other |
| Screensaver | Fully's own screensaver | None. A page that wants one draws it (the piano page does); the screensaver actions answer `INVALID_ACTION` |
| Motion and acoustic detection | Held the camera and microphone unless switched off | Not present |
| Running a script in the page | Stored as a setting and applied by reloading | `POST /debug/eval` runs it in the live page and returns its value |
| Frame rate check | A reload with an injected counter, read back from the page | `GET /debug/fps` samples the live page; no reload |
| Load a URL | Acknowledged before anything loaded | Answers after the main frame finished, with the load time, or with the error; `wait:false` for an acknowledgement |
| Screen state | `isScreenOn` | Read from the display itself, which is right on the Portal too |
| Settings | Several hundred free-form keys | Typed, declared by the capabilities in the build; an unknown key is `404` |
| Launching an app | Any package | Only what `launcher.allowed` lists; the launched app may stay in front until it leaves |
| Following a link to another site | Loaded, unless a URL whitelist was set | Refused in the main frame unless the origin is the start URL's or in `webview.allowedOrigins` |
| The home app | Offered as a home app from install | Not a home candidate until `POST /lockdown/home` enables its alias |
| Sounds | Any URL or file | http and https from an origin the kiosk trusts |
| Shell commands, logcat | Through ADB only | `POST /debug/exec` (off by default) and `GET /debug/logcat`, as the app's own uid |
| Screenshot | The WebView's drawing | The same, with the same limits for video and other apps' windows |
| Updating the app | `mdmApkToInstall` | `POST /update`, which checks the package, the version and an optional hash first |
| A bad update | Reinstall over ADB | A payload that fails to start is rolled back by the shell; the lifeline port stays up |


The focused Portal screen uses `dayside.portal.subscribeVolume` and
`subscribeKeyboard`. Each returns a cleanup callback. Input requires the
configured capability and switch, the current top-level document on the start
origin and an unlocked input revision. The piano page under `/piano` has
scoped Bluetooth state and command methods, MIDI tap, audio-volume check and
Wi-Fi sample methods. Each uses the corresponding native service and its
existing device permission decisions.

The piano page also reaches the piano doctor (`midi-bridge`, see README "The piano
doctor"), from the subscribed top document only:

| Method | Answers |
|---|---|
| `doctor()` | `{verdict, checkedAgoMs, incidentId, advice, fixing, lease, jamcorder, lastFix}`, or null with no doctor. `fixing` is the rung being applied (`check`, `L1`, `L1b`, `L2`, `L3`, `L4`, `page-resubscribe`, `page-reload`) or null. `lease` is `{owner, rung, startedAt, expiresAt}` or null. `jamcorder` is `{up, clients, subscribed, mtu}` or null before the first check. `lastFix` is `{seq, fixed, verdict, rung, reason, advice, after, steps: [{rung, fixed, ms, error}], speakerNeedsPairing?}` |
| `checkDoctor()` | `true` when a check was queued; it answers at once |
| `fixDoctor(from, confirm)` | A person's fix. `from` is null (the verdict picks the first rung; the run ends at L3) or one of `L1`, `L1b`, `L2`, `L3`, `L4`; `confirm` must be `true` for `L4`, which runs alone. `true` when the fix was queued; `false` when one waits, the rung is unknown or L4 is not confirmed. Read `doctor()` until `fixing` is null and `lastFix.seq` has changed |
| `loopback()` | `{outVerified, lastEchoAgoMs, rttMs}` from the echo check (`-1` for no echo yet), or null with no link |
| `probe()` | `true` when an echo probe was started off the UI thread; `false` while one runs or with no link. The result shows in the next `loopback()` |
| `speaker()` | The speaker link's state: `{connected, proxyReady, bondState, lastError, reconnects}`, or null with no speaker link |
| `maintenance(event, detail)` | Logs `piano.maintenance.<event>` (`opened`, `closed`, `action`) with the open incident; `detail` keeps only `action`, `state` and `tool` |

The page's Fix button runs `fixDoctor(null, false)`, and its deep fix `fixDoctor("L4", true)`. When the verdict carries
`advice` (the piano is off USB, or the MIDI box is away), the page shows it in place
of the connection banner, with nothing to press: no automatic fix applies to those
layers. `startRepair` and `repairResult` are gone.
