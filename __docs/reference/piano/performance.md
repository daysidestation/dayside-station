# Piano Kiosk — Performance and jank

The piano tablet (Samsung SM-T590, Android 10, ~3 GB RAM) runs the app full-screen in
the Dayside Station Android app. Some investigations below were made under the retired Fully
Kiosk Browser and its companion app; their findings about the tablet and its WebView still
hold. `dd` below is `node tools/cli/dayside-device.cli.mjs piano`. The SPA is light, so when
it feels slow the cause is almost never
React render load, and the GPU's raw speed is not the limit either. This document
records what limits frame rate, how to diagnose it on-device, and the watchdog
that observes frame health.

## The root cause: a forced single hardware layer

The dominant historical symptom was brutal, systemic jank — **every** mode (menu, games,
waterfall, Music) stuttering with "a little flash," frames landing at 60–300ms, and the
state persisting until the WebView was reloaded or the device rebooted. It looked like a
CPU or GPU ceiling, but it was neither:

- **CPU was idle** during the jank — `top -H` showed ~6 of 8 cores idle; no thread pegged.
- **The GPU draws fast** — `dumpsys gfxinfo` showed only a handful of "Slow issue draw
  commands"; many frames rendered in 5ms (the panel is capable of 200fps).
- **Yet nearly every frame did a "Slow bitmap upload"** of a single **full-screen
  (1920×1200×4 ≈ 9.2 MB) texture.**

That fingerprint is **a WebView host that calls
`WebView.setLayerType(LAYER_TYPE_HARDWARE)`** (Fully Kiosk's `graphicsAccelerationMode = 1`), which collapses the entire WebView into one
Android hardware layer. That **bypasses Chromium's tiled compositing**: instead of
re-uploading only the dirty 256×256 tiles, Android's hwui `RenderThread` re-captures and
re-uploads the **whole screen** as one 9.2 MB texture on every invalidate. The CPU and GPU
sit idle waiting on that wholesale DMA upload — hence idle cores, fast draws, and 60–300ms
frames, on every screen at once.

**The fix is the system default layer** (hardware-accelerated *with*
tiled partial updates). Measured impact, same session, same interaction:

| | mode = 1 (forced HW layer) | mode = 0 (default, tiled) |
|---|---|---|
| Slow bitmap uploads | 299 / 371 frames | **0 / 234** |
| Slow UI thread | 306 | 16 |
| Missed Vsync | 241 | 2 |
| 50th pct frame | 77 ms | 27 ms |
| 90th pct frame | 300 ms | 38 ms |

> The Dayside Station app's WebView never calls `setLayerType`, so it runs in the default tiled
> mode. A WebView host that forces a hardware layer brings this symptom back.

### Measuring jank (the right way — and a pitfall)

**`dd jank [minFps]`** is the canonical check: it wakes the screen, samples the live
page's frame rate for a second and exits 0 at or above the threshold (default 20), 1 below
it, and 2 with no reading (display off, no page, device unreachable). It does not reload
the page, so it measures the aged page the user actually lives on. `dd fps [ms] [--min n]`
samples for longer. Healthy steady-state on this tablet is **~60 fps**.

> **Measurement pitfalls:** (1) Do not reload the page before measuring: a fresh page can read
> 60 fps while the aged page has decayed to ~10 fps (see the keep-alive section below).
> Aged-page decay is also visible in the passive `piano.watchdog` telemetry. (2) Confirm the
> screen is on first: rAF throttles to ~1 fps while the backlight is off.

### Main-thread frame clamp: nothing in the page fixes it (measured 2026-07-01)

The SM-T590 at times clamps the WebView's
**main-thread frame delivery to ~4-8 fps** when there has been no **touch** input for a while:

- **Everything main-thread** (rAF, React commits, key highlights) hits a hard ~120-250 ms/frame
  floor; **compositor-thread CSS animations stay smooth at 60** (visibly: the header pill is
  butter while the app janks) — so "the CSS driver looks fine" proves nothing about the app.
- **BLE-MIDI is NOT user activity** to Android/Chromium — only touch/keys are. A piano kiosk is
  "idle" *while being played*: measured MIDI→pixels lag ≈ 250 ms avg / 0.8 s worst during play.
- **Real touch lifts it to 60 fps instantly** (adb `input tap` test: idle 2.5 → 60 fps, 0% janky);
  load/navigation and reboot give a temporary boost window — which is why fresh-page probes lie.

**Page-side levers all FAILED** (each verified live via the always-on telemetry): compositor CSS
animation ✗, playing muted video (with an empty AAC track, exempt from the video-only power-pause) ✗,
30 Hz `setInterval` canvas main-thread paint damage ✗, **unmuted audible playback** (subsonic
40 Hz @ −35 dB) ✗. The keep-alive dot in `KeepAliveVideo.jsx` stays because it covers other
starvation modes, but no page content defeats this clamp.

**Injected touch is not a lever either** (confirmed 2026-08-23): accessibility-injected swipes
of 34 px and of 400 px over 250 ms did not raise the frame rate. Samsung's touch boost hooks the
touchscreen driver, below accessibility injection. The two sections below give the causes found
later: power saving, and heat.

### Adaptive power saving must stay off; the clamp is episodic (measured 2026-07-07)

A settings audit and a controlled aged-page measurement, run while the kiosk was healthy:

| Check | Result |
|---|---|
| `low_power` / `low_power_sticky` (battery saver) | 0 / 0 at check time |
| **`adaptive_power_saving_setting`** | **Was 1. Samsung then flips battery saver on and off by itself from "usage patterns."** (check: `adb shell settings get global adaptive_power_saving_setting`). **Must stay 0.** |
| `app_standby_enabled` | 1 (usage buckets active — a never-touched kiosk can decay buckets; bucket read needs adb) |
| GOS (`com.samsung.android.game.gos`) | present; whether the kiosk app is game-classified is unchecked (needs adb) |
| Thermal | all sensors ~26 °C, battery 24.9 °C — ruled out with data |
| CPU | all cores at max 1.8 GHz |
| `stay_on_while_plugged_in`=7, `wifi_sleep_policy`=2 | keepawake settings intact |

**Why adaptive power saving matters:** Chromium changes *main-thread* scheduling when the OS
reports power-save (timer wake-up alignment/throttling) while **compositor-thread animations
keep running** — exactly the observed signature (keep-alive dot smooth, app unresponsive).
And the Samsung automation is (a) episodic by design and (b) a **persisted setting that
survives reboot** — matching both "the jank comes and goes with no page-side cause" and
"sometimes a reboot doesn't fix it."

**Control measurement that reframes the throttle:** a **2.5-hour-old page** (screen off in
daydream ~2 h) was woken remotely, *without touch*, and immediately read
**60 fps, held at every 1-minute sample for a full 10 minutes with zero input**. So the 4–8 fps clamp is NOT
a constant "no-touch-for-N-minutes" clock; it is **episodic**, active only under some system
state — consistent with power-save-gated scheduling. The earlier "input-recency" framing
likely described the *boost that masks* the state, not the throttle's own timer. During a
live episode, check `adb shell settings get global low_power` first (1 means power saving is on).

**Settings need ADB:** `dd exec` runs as the app, which may not run the `settings` command,
so global settings are read and written over ADB. `dd get /diagnostics` gives thermal, battery and CPU, and
`dd jank` measures the aged page without reloading it.

Nothing checks these two settings automatically. One UI screens can turn them back on, so check
them by hand when jank returns.

### The cause found on 2026-08-23: heat. A hot WiFi amplifier gets the GPU and memory clamped

A ~2-hour 2-5 fps episode gave a mechanism that fits every observation:

| Ruled OUT, with data | Evidence |
|---|---|
| Power-save scheduling | `PowerManager.isPowerSaveMode()` = **false** during the episode |
| Every Samsung power toggle | `low_power` 0, `adaptive_power_saving_setting` 0, `restricted_device_performance` 0,0 (found 1,1 once, repaired — repair changed nothing) |
| Page decay / app state / device state | Episode survived page reload, app restart, full reboot, screen-off/on cycle |
| Injected touch | Neither a 34px micro-swipe nor a 400px/250ms swipe raised fps |
| The keep-alive dot / shimmer / page content | Hiding the dot changed nothing; `about:blank` idles the GPU (0%) — the page only *reveals* the state, per-frame cost is the disease |
| CPU clamp / thermal on CPU sensors | All cores pinned 1.8 GHz, tsens ~42°C |
| WebView 151 update (landed 08-19) | Episodes predate it all week (`piano.watchdog.jank-start` daily 08-17..08-23) |

**What was measured:** every produced frame cost ~250 ms of GPU time regardless of damage
(523 changed pixels/s on a static menu, yet GPU 60-99% busy; screenshot-diff proved how
little was repainting). Meanwhile **`pa_therm0` — the WiFi power-amp thermistor — sat at
80-84°C** (everything else ~42°C), `getCurrentThermalStatus()` = LIGHT, WiFi RTT to a LAN
peer spiked 240ms-2.3s, and **the GPU sat at 320-400 MHz of 600 under 99% load** with
`thermal_pwrlevel` still 0 — a cap applied *outside* the kgsl thermal knob, i.e. Samsung's
thermal engine. A 2x frequency cap alone can't make a menu frame cost 250 ms; the working
theory for the amplifier is the same mitigation clamping **DDR/bus bandwidth votes**, which
makes the per-frame full-screen texture upload crawl. As the radio recovered (RTT back to
5-120 ms), fps drifted 2 → 13 with zero config changes — the episode breathes with the
radio, not with anything in software.

**Causal chain:** struggling WiFi link → radio TX duty/power maxed → PA thermistor 80°C+ →
Samsung thermal engine caps GPU freq (and, per the 250 ms/frame math, memory bandwidth) →
every WebView frame costs 5-10x → main-thread frame delivery floors at 2-5 fps while
compositor-only animation stays smooth. All software levers downstream of that are noise.

**Standing instrumentation:** every heartbeat carries
`pageRafFps`, `thermalStatus`, `powerSaveMode`, `hotZone`/`hotZoneC` (hottest thermal zone,
normalized), `gpuMhz`, `gpuBusyPct`. The correlation is one LogsQL query:
`context.app:dayside-piano AND _msg:bridge.heartbeat | fields _time, data.pageRafFps, data.hotZoneC, data.gpuMhz`.

**Remedies (mostly physical — flag to the operator):** improve the tablet's WiFi situation
(AP placement/band; the link is chronically poor), give the tablet airflow (it runs
plugged-in at 100% against the piano), and consider trimming the kiosk's log-shipping
volume during episodes (radio duty cycle is the heat source; `perf.diagnostics` densifies
to 2s cadence exactly when the radio is already struggling — a feedback loop worth
breaking). If `hotZoneC` reads a flat 80-84 for days regardless of load, suspect a
degraded/stuck sensor pinning the thermal engine in mitigation — that would need service.

### The keep-alive dot, and page decay with age

Chromium stops scheduling frames for a page with no visible change on it. On this tablet such
pages load at ~60 fps and decay to ~10 as they age (a hard ~100 ms/frame floor; CPU idle, RAM
free, cool, heap and DOM flat), and a long decayed spell can latch the whole WebView until a
device reboot. So the app always keeps one small compositor animation running: a **3×2 px dot at
`rgba(255,255,255,0.22)`** that crawls on a 6 s loop (`KeepAliveVideo.jsx`,
`.piano-keepalive-crawl` in `PianoApp.scss`). There is no video behind it, despite the file name.

An animation that is too faint (`opacity 0.012`) or covered by another element is treated as
imperceptible and unscheduled, and the decay returns. If aged-page decay comes back, raise the
dot's contrast first. Judge any change to it on an **aged page** (over 30 minutes) with
`piano.watchdog`, never on a fresh one.

### Self-heal a dead kiosk page

A transient load failure (e.g. the app restarts mid-load) can strand the WebView on Chrome's
**"Webpage not available"** page. Because our JS is gone at that point, nothing in the SPA can
recover it — the screensaver, MIDI wake, everything is dead until the page reloads. The
symptom looks like "the screensaver stopped working" (screen stuck on), but the whole app is
down. Confirm by fetching the DOM (`dd html` shows the error page instead of `id="root"`);
recover immediately with `dd load-start`.

The app recovers this by itself: a page that fails to load gets a local error
page naming the URL and the error, and is retried with doubling backoff. A healthy page is
not reloaded when the network returns; only a page in a failed state is (see "Differences
from Fully Kiosk Browser" in `__docs/reference/android/kiosk.md`).

## Diagnosing on-device (what worked, what misled)

The decisive tools were **adb** (via the server's `AdbAdapter`) for the device, and `dd eval`,
`dd html`, `dd shot` and `dd fps` for the page:

- **`adb shell dumpsys gfxinfo <kiosk package>`** — its per-stage counters
  (*Slow UI thread*, *Slow bitmap uploads*, *Slow issue draw commands*) split the frame time
  into CPU-UI vs texture-upload vs GPU-draw. "Slow bitmap uploads on nearly every frame" +
  a single full-screen texture in the GPU cache named the cause directly.
- **`adb shell top -H`** — per-thread CPU. Showed the render threads *blocked*, not burning
  CPU (idle cores), proving it was an upload/wait stall, not compute.
- **What misled:** the **JS Self-Profiling API** (`window.Profiler`, enabled via the
  `Document-Policy: js-profiling` header) showed the JS main thread ~idle, and the in-page
  rAF probe showed low fps — both true but both pointed *away* from JS, because the stall
  was in the native upload path the JS profiler can't see. Heap and DOM node counts were
  flat (ruling out leaks). Do not conclude "compositor ceiling / weak hardware" from a
  low-fps + idle-JS reading; confirm with `gfxinfo` before blaming paint cost or the GPU.

The app's own `exec` diagnostics are limited to its own process (SELinux blocks
other-app `/proc` from `untrusted_app`); other apps' CPU needs adb (shell uid). When adb-over-wifi
is off (it does not survive reboots on this tablet), re-enable it (Developer Options →
wireless debugging / `adb tcpip 5555`); the container's `AdbAdapter` reaches it from there.

## Paint cost is the secondary lever

With tiling restored, frames sit at ~27ms during interaction — usable but short of 60. The
remaining cost is ordinary paint, and the playbook in
[`webview-paint-performance.md`](../core/webview-paint-performance.md) applies: flat colors
over gradients, no per-element `box-shadow`/`filter: blur` on repeated elements,
`transform`-only animation, and `contain: layout style paint` to bound repaints. The
keyboard (rendered in every mode) uses solid key fills with no gradients and no per-note
blurred glow, and the Music cover-wash blur is 8px.

## How jank is measured in-app

Two in-app instruments sample `requestAnimationFrame`:

- **The render watchdog** (`useRenderWatchdog`) runs for the life of the app as a passive
  sensor, logging jank **episodes** (`piano.watchdog.jank-start` / `jank-end` with worst
  fps). Its self-heal restart is **gated off** (`SELF_HEAL_RESTART = false`): restarting the
  WebView did not recover frame presentation and turned into a remount loop (every
  ~40s), which was its own felt lag.
- **Process diagnostics** (`perf.diagnostics`, from the shared logger) periodically report
  fps, frame timing, jank-frame count, heap, and DOM node count.

These give fps and rule out JS/memory, but they cannot see the native upload stall — that is
what `dumpsys gfxinfo` is for.

**The limit of the in-app instruments:** they live *inside* the WebView. When the WebView
latches or its JS loop starves, the sensor stops with it. Health from outside the page comes
from the Android app: its shell restarts a dead payload (keep-alive alarm, lifeline), `CrashLog`
keeps a durable death record (`dd get /diagnostics` → `crash`), the heartbeat carries
`pageRafFps`, and the backend's bridge supervisor restarts the payload when the control port
stops answering.

## Playback timing vs. rendering (sheet music)

MIDI playback rhythm must never depend on the frame clock: on this tablet rAF is the throttled
clock. So playback has two planes. The **audio plane** (note sends) is scheduled ahead. The
**visual plane** (cursor and key light-up) fires at musical due-time and is *allowed to be late*.

- **On the tablet** the app's own clock plays the notes: the page hands it a sequence and
  follows its position ([midi-architecture.md § 2.1](./midi-architecture.md#21-studio-playback-and-recording-run-on-the-apps-clock)
  and § 2.2). Pausing flushes on that clock.
- **Everywhere else** the page schedules timestamped Web MIDI sends about 400 ms ahead from a
  coarse `setInterval`, never from rAF. Sends already handed to the MIDI service cannot be
  recalled, so a pause sends note-offs at once and then a delayed `sendPanic()` (CC120 + 123)
  after `lookahead + 60 ms`. A quick resume cancels the delayed panic.

The metronome click runs on the AudioContext clock. Live notes stay out of the MIDI context
value, so a note re-renders only the components that show live notes. OSMD geometry extraction is
time-boxed (8 ms a slice) and deferred while the transport is playing (`musicxml.extract-deferred`
/ `musicxml.extract-released`); overlays stay hidden until the geometry catches up.

`score.playback.stats` carries `meanLeadMs` / `minLeadMs` / `schedLate` for page-clock playback.
Leads of ~300–400 ms and `schedLate` near 0 mean the rhythm is healthy even when the frame-drift
numbers are poor.

The pause, restart and chooser rules of the Learn drill are in
[sheet-music-player.md](./sheet-music-player.md). Learn telemetry carries score, revision,
configuration and run identity; it must never include raw MIDI events.

---

*Subsystem overview: [README.md](./README.md). Hardware and tablet setup: `ops:docs/reference/piano/kiosk-setup.md`.*
