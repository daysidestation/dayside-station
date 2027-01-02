# Screen Framework

**Related:** [Backend Architecture](./backend-architecture.md) | [Configuration](./configuration.md)

---

## Overview

The screen framework draws kiosk interfaces from configuration. Each physical display gets a YAML config file that declares its layout, widgets, data sources, theme, and event subscriptions.

Route: `/screen/:screenId` — config loaded from `/api/v1/screens/:id`, served from `data/household/screens/{id}.yml`. `/office` and `/tv` redirect to their screens.

## Architecture

```
main.jsx (page load) → prefetch /api/v1/screens/{id}, beside the setup and access checks
  → SetupCheck → Suspense → SupervisionHost/Boundary   (each draws BootSurface while it waits)
ScreenRenderer
  → useScreenConfig: take the prefetched config (or fetch), BootSurface until it lands
  → set --screen-* CSS variables from config.theme
  → ScreenDataProvider (shared data sources)
    → ScreenOverlayProvider (three slots: fullscreen/pip/toast)
      → ScreenActionHandler (ActionBus → overlay bridge)
      → ScreenSubscriptionHandler (WS topics → overlay triggers)
      → PanelRenderer (recursive layout tree)
        → widget nodes → registry lookup → mount component
        → panel nodes → flex div → recurse children
  → InputManager (adapters → ActionBus → widgets)
```

## Screen Config (YAML)

Each screen config has five sections:

| Section | Purpose |
|---------|---------|
| `screen` / `route` / `resolution` / `input` | Identity, resolution, and input device binding |
| `theme` | CSS custom property values for visual styling |
| `data` | Shared data sources with API endpoints and refresh intervals |
| `layout` | Recursive flex panel tree with widget placements |
| `subscriptions` | WebSocket topic responses |

### Example

```yaml
screen: office
route: /screen/office
resolution:
  width: 1280
  height: 720
input:
  type: numpad
  keyboard_id: officekeypad

theme:
  panel-bg: rgba(0, 0, 0, 0.6)
  panel-radius: 8px
  panel-shadow: 0 2px 8px rgba(0,0,0,0.3)
  panel-padding: 1rem
  font-family: Roboto Condensed, sans-serif
  font-color: "#e0e0e0"
  accent-color: "#4fc3f7"

data:
  weather:
    source: /api/v1/home/weather
    refresh: 60

layout:
  direction: row
  gap: 1rem
  children:
    - direction: column
      basis: 25%
      shrink: 0
      children:
        - widget: clock
        - widget: weather
        - widget: weather-forecast
        - widget: entropy
    - direction: column
      grow: 1
      children:
        - widget: calendar
          grow: 2
        - direction: row
          grow: 1
          children:
            - widget: finance
            - widget: health
```

## Ad-hoc screens: any browser

Any browser can be a screen without a household YAML file: open `/screen` (or
`/screen/adhoc`). A bare `/screen` or `/screens` is the ad-hoc screen, so a launch goes
straight in the URL: `/screen?queue=<list>`, `/screen?play=<content id>`,
`/screen?open=party-games/charades:fhe`.

- **Config.** `adhoc` is built in (`__capabilities/screen-host/server/application/builtInScreens.mjs`),
  served by `GET /api/v1/screens/adhoc` when the household has no `screens/adhoc.yml` (a
  household file of that name replaces it). It is a calm face (the clock and "This browser
  is a screen: <name>") with `websocket.guardrails.device: $browser`.
- **Identity.** `ScreenRenderer` puts this browser's own persistent id (`browser:<token>`,
  `frontend/src/lib/deviceIdentity.js`) in place of `$browser` before anything subscribes,
  publishes or acks (`resolveScreenDevice`, screen-host `identity/adhocScreen.js`). Commands
  addressed to that id reach this page alone; its presence, session and acks are reported
  under it. Without a persistent id (private mode) the page renders but takes no commands.
  A computer paired as a household screen already has a name (`fleet:<id>`). It is that
  device here, takes commands under that ID, and does not announce itself as a browser.
- **Name and presence.** `?name=MacBook` names it (remembered by the browser; "Browser"
  until named). While open it announces itself to the household screen list
  (`POST /api/v1/media/screens/announce`) on mount and every 60 s.
- **Opening an app.** The usual launch paths work: `/screen/adhoc/party-games/charades:fhe`
  or `?open=party-games/charades:fhe`, `?play=`, `?queue=`.
- **Full-bleed.** The ad-hoc config carries `fullbleed: true` and no `resolution:`. The
  screen is the browser window: viewport and root `100vw` x `100dvh` (`100vh` where `dvh`
  is unknown), no margin, padding, radius or letterbox, `overflow: hidden` on the root,
  html and body (`lockPageScroll`, restored when the screen goes), and video fits whole
  (`object-fit: contain`, centred on black; `screen-host/browser/fullbleed.css`). It is
  scoped to `.screen-root--fullbleed` (`screenFrame`): configured screens keep their
  design resolution, centred, as below. Any screen YAML may set `fullbleed: true`.
- **A window of one title.** The [standalone title address](../content/library-access.md#one-address-for-browser-windows) uses the built-in window screen (also available at `/screen/window?item=<content id>`). It is full-bleed,
  one widget (`title-window`, `composition/screens/widgets/TitleWindow.jsx`) and no device, so it takes no
  commands, announces nothing and is in no device list. The widget reads the item's record and opens it in what
  its kind opens in: the player, the reader, art mode with that one picture, a windowed emulator or sheet music in Perform. A workout and whatever only has a Library page go on to their own page (`openWayOf`, the Library's
  `lib/openWays.js`). The address keeps the title, so a reload opens it again, and the window closes when the
  title ends or is closed. The Library opens it (**Open in a new window**, [media-app.md](../media/media-app.md)).
- **Remote control.** The device routes take a browser id (`browser:[A-Za-z0-9_-]{4,64}`;
  anything else that starts `browser:` is refused with 400), so `POST /api/v1/device/browser:<token>/input`
  and `GET /api/v1/device/browser:<token>/session` behave as for a configured screen. The
  phone lists a browser screen seen in the last 2 minutes (or reported online) on its
  Connect tab, and its D-pad drives that page.

Charades on a laptop: `/screen?open=party-games/charades:fhe&name=MacBook`. A household
list on any browser: `/screen?queue=<list>`.

## Boot surface

From first paint to the first widget a screen shows one surface: black, with a
spinner that fades in after 600 ms (so a fast boot is plain black). Every gate
above the layout draws the same `BootSurface` (`frontend/src/lib/ui/BootSurface.jsx`)
instead of a placeholder of its own:

| Gate | What it waits on | Where |
|------|------------------|-------|
| Setup check | `GET /api/v1/auth/context` | `SetupCheck` `fallback` in `main.jsx` |
| Route chunk | the lazy screen bundle | the `Suspense` fallback in `main.jsx` |
| Access check | `GET /api/v1/supervision/bootstrap` (and the permit when supervision is on) | `SupervisionBoundary` `renderChecking`, from `SupervisionHost` |
| Screen config | `GET /api/v1/screens/:id` | `ScreenRenderer` (`useScreenConfig`) |
| Initial action | `?play=` / `?queue=` / `?open=` mounting its overlay | `ActionLoadingShell` |

Each gate mounts its own surface. The spinner's reveal and rotation are keyed to
page time (`bootMarkDelays`), not to mount time, so a hand-off does not blink or
restart it. Screen routes boot on black (`tone="screen"`; the theme `screen-bg`
is unknown until the config lands); other routes boot on `--ds-background`
(`tone="app"`).

The surface speaks only when something is wrong:

- **Connection fault during the access check:** "Can’t reach the server. Retrying…"
  (the check polls every second). Seen during every backend restart.
- **Config failed:** an `ErrorState`, "Can’t load this screen", with Retry. It also
  retries by itself after 2, 4, 8, 15, then every 30 s, because a kiosk that boots
  during a restart has nobody to press Retry.
- **No such screen** (404): "This screen isn’t set up", with Retry; no automatic retry.

**The config fetch starts at page load.** `main.jsx` calls `prefetchScreenConfig`
(`frontend/src/composition/screens/screenConfigPrefetch.js`) beside the route
chunk preload, so it runs alongside the setup and access checks instead of after
them. `useScreenConfig` takes that request once if it is under 30 s old;
otherwise it fetches. A response for an earlier `screenId` is aborted and
ignored. It logs `screen.config.requested`, `screen.config.loaded` (`ms`,
`prefetched`) and `screen.config.failed` (`status`, `retryInMs`).

## Resolution & Centering

Screens declare a fixed resolution. The layout renders at that exact pixel size, centered horizontally and vertically in the viewport. This decouples the layout from the browser window size — the dashboard is designed for a specific display resolution.

```yaml
resolution:
  width: 1280
  height: 720
```

If `resolution` is omitted, the screen fills 100% of the viewport.

The `screen-viewport` wrapper handles centering with flexbox. The `screen-root` inside it gets fixed width/height from the config.

### Seeing a room's screen from a desktop browser

```yaml
resolution:
  width: 960
  height: 540
desktop: preview
```

`desktop: preview` says the screen is one physical display. On that display nothing
changes. A desktop browser that opens the same URL gets a **preview**: the same config,
menu, art and proportions, enlarged to fill the window.

- **Who gets it.** `isScreenPreview` (`screen-host/browser/identity/screenPreview.js`) reads
  the user agent: a desktop system that is not Android or a Dayside kiosk. Window size is
  never the test. When it is unclear, the page is the screen.
- **Scaling.** `ScreenPreviewFrame` loads the page again in a frame of exactly `resolution`
  and scales the frame. Viewport units, `innerWidth` and fixed positioning inside it
  therefore measure what the real display measures.
- **No device.** `previewConfig` takes off the device name, commands, playback reports and
  `room`, and leaves out panels bound to a room (`props.location`), so a preview cannot
  answer a session in that room. It is not listed as a device. This differs from an ad-hoc
  screen, which is a device of its own with its own content.
- **Read-only.** `makeReadOnly` wraps the frame's `fetch`. Reads go through. Background
  records (watch progress, menu choices) are dropped, and every other write is refused with
  `SCREEN_PREVIEW`, so a tile cannot launch something in the room. Add a write that only
  asks a question to `ASKS`. Blocked requests are logged as `screen.preview.blocked`.

A preview is an independent copy. It does not show what the display is showing.

### Touch screens stay fixed

A screen with `input: { type: touch }` blocks pinch and double-tap zoom while it is
mounted (`lockTouchZoom`). One-finger scrolling still works.

## Panel Layout System

The layout tree is recursive. Each node is either a **panel** (has `children`) or a **widget** (has `widget`). Panels render as flex containers. Widgets resolve to registered React components.

### Flex Properties

All properties map 1:1 to CSS flexbox. No abstraction layer.

| Property | CSS equivalent | Default |
|----------|---------------|---------|
| `direction` | `flex-direction` | `row` |
| `grow` | `flex-grow` | `0` |
| `shrink` | `flex-shrink` | `1` |
| `basis` | `flex-basis` | `0` for siblings sharing growth, otherwise `auto` |
| `gap` | `gap` | — |
| `justify` | `justify-content` | — |
| `align` | `align-items` | `stretch` |
| `overflow` | `overflow` | — |

When two or more siblings have positive `grow`, those siblings start at zero basis so their proportions stay steady as widgets load. Any explicit `basis` wins. Use `basis: auto` to include the content size before sharing the remaining space.

Panels nest arbitrarily. The root `layout` node fills the screen container.

### Replacing a node at runtime

`useScreen()` returns `replace(nodeId, subtree)` → `{ revert }`, `restore(nodeId)`
and `getNode(nodeId)`. A replacement swaps a node's content (`children`/`widget`/
`props`) while keeping its layout props; replacements stack per node.

To **land** on a screen already showing a replacement, pass
`initialReplacements={{ [nodeId]: subtree }}` to `ScreenProvider`. It is read once
at mount and applied from the first render, so the default content never mounts
only to be swapped out a render later. Clear a seeded entry with `restore(nodeId)`.
Fitness home uses this for the post-session landing and `/fitness/home/session-{id}`
deep links (`__app_modules/wellness/fitness/browser/widgets/FitnessSessionsWidget/sessionDetailPane.js`).

## Theme System

Two layers: structural (flex layout, always the same) and visual (themeable via CSS custom properties).

**Screen-level:** `theme` object sets `--screen-*` CSS variables on the root element.
**Per-panel:** Any node can have a `theme` key that overrides variables for that subtree.

CSS cascade handles inheritance — child panels inherit from parents unless overridden.

### Theme Variables

| Variable | CSS property | Default |
|----------|-------------|---------|
| `panel-bg` | `background` | `transparent` |
| `panel-radius` | `border-radius` | `0` |
| `panel-shadow` | `box-shadow` | `none` |
| `panel-padding` | `padding` | `0` |
| `font-family` | `font-family` | `inherit` |
| `font-color` | `color` | `inherit` |
| `accent-color` | — | `inherit` |

Base styles in `PanelRenderer.css` reference these as `var(--screen-panel-bg, transparent)` etc.

## Widget Registry

Simple name-to-component map. Widgets are mounted directly — the registry resolves YAML names to React components.
Owners declare their widgets, and `npm run registration:generate` writes the list that `widgets/builtins.js` installs.
Common names:

| Name | Component | Data mode |
|------|-----------|-----------|
| `clock` | `Time` | Self-contained |
| `weather` | `Weather` | Coordinated (`useScreenData`) |
| `weather-forecast` | `WeatherForecast` | Coordinated (`useScreenData`) |
| `calendar` | `Upcoming` | Self-contained |
| `finance` | `FinanceChart` | Self-contained |
| `health` | `Weight` | Self-contained |
| `entropy` | `EntropyPanel` | Self-contained |
| `piano` | `PianoVisualizer` | WS subscription (overlay) |
| `art` | `ArtMode` | Self-contained (screensaver/scene; see `../content/features/artmode.md`) |

### Widget Interface

A widget is a React component that:
1. Renders its own UI (no wrapper imposed)
2. Optionally calls `useScreenData(key)` to consume coordinated data
3. Otherwise manages its own data fetching internally

No base class, no HOC, no required props shape.

## Data Coordination

`ScreenDataProvider` wraps the panel tree. It reads the `data` section from the screen config, fetches each unique endpoint once, refreshes on interval, and distributes via context.

```yaml
data:
  weather:
    source: /api/v1/home/weather
    refresh: 60   # seconds
```

Widgets consume via hook: `const data = useScreenData('weather')`. Returns `null` until data arrives. The host draws the widget's declared
[placeholder](./loading-shapes.md) until the sources it waits for have answered, and a
failure with Retry in the same space, so a widget is not mounted without its data. Two widgets referencing the same key share one fetch.

**Stale-while-revalidate cache.** `persistKey` + `persist={['key', ...]}` cache
those sources in localStorage (`screenData:{persistKey}:{key}`). The cached
payload is the value on the first render; the fetch still runs and replaces it
(and rewrites the cache). A cache entry is only used when its stored URL equals
the source's current URL and its `version` equals the running build's
(`cacheVersion` prop, defaulting to `import.meta.env.VITE_BUILD_ID`, which
`frontend/vite.config.js` sets per build). So the first load after a deploy is a
normal cold load — an old-shape payload never reaches a widget — and it rewrites
the entry. The version lives in the entry, not the key: one entry per source, no
orphans piling up per deploy. Logs `screendataprovider.cache-hydrated` (with
`ageMs`) on use and a sampled `screendataprovider.fetched` (with `ms`) per fetch.
Pick persisted sources where a briefly stale value beats a skeleton — Fitness
home persists `sessions` but not `suggestions`.

**A source arriving re-renders every consumer — design for it.** A screen with
a persisted source sees it at least twice on mount (cached, then fetched), and
again on every `refresh` tick and every `refetch`. A consumer that reacts to the
store object itself — refetching its own detail, showing a skeleton, scrolling —
does that each time. Key such reactions on the part of the payload that matters
(the Fitness session detail refreshes only when *its* row in `sessions` changes,
and refreshes in the background without a skeleton), and do one-shot effects
once (the sessions list scrolls to a selection once, not per render).

**Declare only the sources the layout reads.** Every `data` entry is fetched
and re-fetched whether or not any widget on the layout consumes it. FitnessApp
injects the health `dashboard` source only when the layout contains
`fitness:coach` or `fitness:upnext`.

**Pass `ScreenProvider` a stable `config`.** It re-annotates and re-merges the
layout tree whenever `config` changes identity, re-rendering every widget; a
`config={{ ...layout }}` literal in a frequently rendering parent does that on
every parent render. FitnessApp memoizes it per active screen.

**Refetch from outside the tree.** `useScreenDataRefetch()` only reaches a
provider above the caller; outside one it gets a no-op default. A component
rendered beside the provider (e.g. the Fitness player overlay) gets it via the
`actionsRef` prop, which holds `{ refetch }` while the provider is mounted —
FitnessApp re-provides `ScreenDataActionsContext` to the player from that ref.

## Overlay System

Widgets mounted in flex panels are constrained to their panel bounds. The overlay system lets widgets render content **above** the panel tree (e.g., a menu widget spawning a fullscreen player).

### Three Render Slots

`ScreenOverlayProvider` manages three independent overlay slots:

| Slot | Z-Index | Behavior |
|------|---------|----------|
| `fullscreen` | 1000 | Replaces dashboard visually (Piano, Player, MenuStack). One at a time. Dashboard stays mounted underneath. |
| `pip` | 1001 | Floats in a corner (doorbell camera). Fixed 320x240. Doesn't interrupt fullscreen. |
| `toast` | 1002 | Stackable notifications, auto-dismiss after timeout. |

```js
const { showOverlay, dismissOverlay } = useScreenOverlay();

showOverlay(Component, props);                                    // fullscreen (default)
showOverlay(Component, props, { mode: 'pip', position: 'top-right' });
showOverlay(Component, props, { mode: 'toast', timeout: 5000 });
showOverlay(Component, props, { mode: 'fullscreen', priority: 'high' }); // replaces existing

dismissOverlay();         // dismiss fullscreen (default)
dismissOverlay('pip');    // dismiss pip
```

Priority rule: a fullscreen overlay with `priority: 'high'` (like Piano from MIDI) can replace an existing fullscreen overlay. Normal priority is rejected if one is already active.

`useScreenOverlay()` returns no-op functions when used outside the screen framework, so a component that also runs elsewhere does not crash.

### Action Handler

`ScreenActionHandler` bridges ActionBus events to the overlay system and to direct effects. It subscribes to:

| Action | Effect |
|--------|--------|
| `menu:open` | Opens a menu (or a registered app) as a fullscreen overlay; a repeat of the same menu navigates the selection instead of reopening |
| `media:play` | Opens the player with a single content item |
| `media:queue` | Opens the player with a queued content item |
| `media:queue-op` | Queue ops — `play-now` / `play-next` route to the active player (in-place swap / on-deck push) or mount a fresh player when idle |
| `media:playback` | Transport on the active media (play/pause, prev, next, fwd, rew); an idle screen can fall back to a configured secondary action |
| `media:rate` | Cycles playback speed of the active media |
| `display:volume` | Software master volume up/down/mute |
| `display:shader` | Cycles the screen-dimming overlay through fixed levels |
| `display:sleep` | Full-blackout toggle with wake-on-keypress / wake-on-click |
| `display:overlay` | Shows a registered widget by name as a fullscreen overlay |
| `display:content` | Mounts an ad-hoc scene (e.g. an `art:<preset>` ArtMode slideshow) fullscreen. With `stay` it becomes the picture under everything (see "A picture that stays") |
| `pip:doorbell` / `pip:promote` / `pip:dismiss` | Picture-in-picture controls |
| `escape` | Defers to a registered escape interceptor (e.g. MenuStack pops its own stack), then dismisses PIP, then walks a configurable escape chain or dismisses the overlay |
| `home` | Back, level by level, until the screen is at its root view, in one press (see "Home" below) |

A `media:queue-op` `play-now` or a `media:playback` `pause` that carries a move starts
the move layer first ("Move in progress" below).

The handler receives the screen's `inputType`; ad-hoc scenes use it to decide raw-key defaults (remotes get the full interactive surface, macro-keypad screens default it off to avoid companion-key double-triggers). Hardware Back (popstate) is bridged through the menu-navigation context so a "dumb" fullscreen scene above the menu is dismissed by Back before the hidden menu stack is popped.

### A picture that stays

`display:content` with `stay` hangs its scene in a layer below the overlays and above the screen's own content:

- `stay: 'show'` puts it up now, closing whatever is over it. A second one crossfades with the first.
- `stay: 'under'` changes it without touching what plays above it.
- `silent: true` leaves out the preset's music.

A film, a game or a menu opens above it, and closing that uncovers it: the screen's menu never shows between two items,
and no message from the server is needed. While covered, its music is off. A remote `home` command takes it away and
shows the screen's own root view, and so does Back or Escape pressed on the picture itself. It survives a reload
(`sessionStorage`) and expires after 12 hours.

`screen.presence` names the open app in `scene.app`: `{ id, sessionId?, title? }`, with a session when a game shares one.

### WebSocket Subscriptions

Screens declare WS topic subscriptions in YAML config. `ScreenSubscriptionHandler` processes these and triggers overlays on matching events.

```yaml
subscriptions:
  midi:
    on:
      event: session_start
    response:
      overlay: piano
      mode: fullscreen
      priority: high
    dismiss:
      event: session_end
      inactivity: 30
```

Processing: for each topic, subscribe via `useWebSocketSubscription`. When a message arrives, check `on.event` filter (no filter = trigger on any message). On match, resolve `response.overlay` from widget registry, call `showOverlay`. Dismiss via event match, fixed timeout, or inactivity timer.

### Taking a new build

An open screen keeps the page it loaded, so after a deploy it runs the old one. With the setting below it reloads itself
onto the new build once nobody is using it. **It is off unless set to `true`.**

| Page | Setting |
|---|---|
| A screen | `refreshWhenIdle: true` in its screen file |
| The piano kiosk | `refreshWhenIdle: true` in the piano config, for all pianos or under one of `pianos` |
| The fitness kiosk | `refresh_when_idle: true` in the fitness config |

[`ScreenRefresh`](../../../__capabilities/screen-host/browser/refresh/ScreenRefresh.jsx) is the one rule for all of them.
It compares `<meta name="dayside-build">` in the station's page with its own build when the connection comes back, and
every ten minutes. A screen is in use, and is left alone, when any of these is true:

- It has an activity other than a picture, a menu or its own home page. A kind it does not know counts as use, and so
  does a [shared computer screen](share.md#share-your-screen).
- A player is open, playing or paused. An open document is one too.
- Something covers the home page, or it follows a document beside the other screen in the room.
- A page holds off reloads (`wsService.suppressAutoReload`). The reload after three minutes without the station, which is
  separate and always on, honours the same holds.
- Somebody touched it or pressed a key in the last five minutes.

Each screen waits up to two minutes of its own, so they do not all reload together. A build is tried once per tab: a page
that comes back still old waits for the next deploy. `screen.refresh.waiting`, `.reloading`, `.still-old`, `.unknown` and
`.failed` in the log say why it did or did not.

### Two screens in one room

Two screens can be a [pair](../devices/screen-pairs.md), one of them in charge. `useScreenPair` reads
`GET /api/v1/device/:id/screens` and then `device-screens:<id>`. An explicitly unpaired screen runs independently.
While the first answer is pending or uncertain, piano waits. A paired piano opens only with a current grant.
The screen that is not in charge:

- opens nothing for a `subscriptions` topic, and closes the overlay one of them opened;
- ignores its keys and gamepad, and does not take the window focus back;
- makes no sound (the mix's fade is held at 0; the volume the station keeps is not touched);
- still answers every command, so an item handed to it plays whether the new `lead` comes before or after it;
- shows a companion view over its own page, which stays mounted (the monitor only).

The TV of a pair (`tv: true`) never shows a companion view. Not in charge, it is off or coming on and keeps its own page. It
remembers the last event that would have opened something, for 15 seconds, and opens it when in charge. A piano event waits for the grant
within that window so the TV can open the piano without another note.

The household's [`companion:` rules](../content/content-configuration.md#companion-views) say for which libraries and
activities the screen shows something. What it then shows, the primary activity of the other screen's
[DeviceSnapshot](../devices/device-snapshot.md) decides by its own fields, whatever app it comes from.

| Choice | Shows |
|---|---|
| `off` | Black. `<html data-companion="dark">` tells the terminal to turn the display off |
| `mirror` | Nothing of its own. `<html data-companion="mirror">` tells the terminal to copy the other screen |
| `show` | A page made for what is on, see below |

| `show`, when the activity | Page |
|---|---|
| counts through a score (progress with `noun: measure` and a `contentId` this screen can draw) | The score as two open pages with the bars on the other screen marked, under a strip with the title, the step and the next one. A score that cannot be read leaves the strip |
| is the piano's, with no document | The notes being played |
| is anything else | What it is, how far it is in its own unit, its place in the list and what follows |

The screen shows its own page when it is in charge, when nothing is on, when the last report is over 15 seconds old, and when
something under `off` has been paused for 30 seconds. An empty report between two items keeps the view for 10 seconds.

Reading the other screen needs this screen among the readers of its activities, and access to the score's file.

### Remote input from another device (the phone's D-pad)

A screen takes remote-style presses from another device as an `input` command on its
`screen:<deviceId>` topic: `params {action: navigate|select|escape|home, direction?}`
(`shared/contracts/media/commands.mjs` `INPUT_ACTIONS`). `useScreenCommands` hands it to
`deliverPress` (`__capabilities/screen-host/browser/input/deliverPress.js`), the same
path a gamepad press takes: the ActionBus first (`navigate`, `select`, `escape`); if no
owner consumed it, a synthetic `keydown` (`ArrowUp/Down/Left/Right`, `Enter`, `Escape`)
on `window`, marked `__gamepadSynthetic` (and `__remoteSynthetic`) so KeyboardAdapter
and `useScopedRemoteControls` do not handle it twice. So anything that works with a TV
remote or gamepad (TVMenu, the FHE menu, Party Games / Charades) works with the phone,
with no change to the app. `home` has no key: it goes to the ActionBus only, where
`ScreenActionHandler` unwinds the screen ("Home" below), and is acked `went: 'bus'`.

A press is not provenance: no "started by" stamp and no screen note, but it marks human
input. It is acked with `remote:input-delivered` once delivered. The sender is
`POST /api/v1/device/:id/input` (media-app-technical.md §4.6); the phone's pad is in
`__docs/reference/android/phone.md` ("Now playing and the screen remote"), and a
Garmin watch can send the same request over Wi-Fi
(`__docs/reference/integrations/garmin-watch-remote.md`).

### Home: Back until the root view, in one press

`home` does what pressing Back over and over does until the screen shows its root view
(its home menu or bare layout), in one press. Sources:

- the phone's remote: an `input` command with `params {action: home}`
- a keyboard's `Home` key (KeyboardAdapter, RemoteAdapter; ignored while typing in a
  text field), a keymap entry `function: home` (`actionMap.js`)
- a gamepad's Guide button (Standard mapping button 16, GamepadAdapter)
- `system` command `reset`, which emits `home {reason: 'reset'}`, so reset unwinds the
  same way

`ScreenActionHandler` runs it with `unwindToRoot`
(`__capabilities/screen-host/browser/input/homeUnwind.js`). Each level is one `escape`,
delivered by `deliverPress` exactly as the phone's Back is: the ActionBus first (a modal
that captured `escape` gets it), then the `Escape` keydown if nothing claimed it. Before
each level it reads the screen's state (fullscreen overlay, PIP, active shader, menu
nav-stack depth, pending menu lookup, and how many modals hold `escape`); after it, it
waits for that state to change (up to 400 ms) and for the Back handlers to re-register.

The screen is at its root when there is no fullscreen overlay, no PIP, no shader that
Back would clear, no pending menu lookup, and the nav stack is empty. Home stops:

| `stopped` | When |
|-----------|------|
| `root` | the screen is at its root (at the root Home sends nothing: a no-op) |
| `unhandled` | a Back changed nothing (an owner blocked it, e.g. a lesson checkpoint or the piano game) |
| `cycle` | a Back led back to a state already seen (a quit-confirm that opens and closes on alternate Backs) |
| `cap` | 20 levels were sent |

It logs `screen.home {levels, stopped, reason}` (`reason` is `press` or `reset`); the
phone's press is also in `commands.input`. A Home that arrives while one is running is
dropped (`screen.home.busy`).

**What Home does to playback:** exactly what Back does at each level, no rule of its
own. Back on the player closes it, so Home closes it too, and playback stops:

- a player opened as a fullscreen overlay (`media:play`, `media:queue`, a queue
  `play-now` on an idle screen) is dismissed, unmounting the Player;
- a player pushed onto the menu stack is popped off it, unmounting the Player;
- a panel over the player (the player-features panel, which captures `escape`) closes
  first, then the player on the next level;
- a doorbell/camera PIP is dismissed.

Nothing is paused and kept. Home always ends at the root with no player: if Back stops short (an owner consumes `escape` and changes nothing, a dialog cycles, or the level cap is reached), Home closes what is left by hand (the fullscreen overlay, a PIP, the menu stack) and logs `screen.home.forced`. An app closed by hand this way also gives up its own address (`return_to`, else a reload would open it again), and something new put up right after it does not count as stuck.

The one difference from pressing Back by hand at the root: Home never sends that extra press, so
the escape chain's `idle` step (`do: reload`) never runs from Home (its `escape` carries
`{home: true}` and the idle step skips it).

**Home always lands.** If, after closing everything by hand, the screen is still not at its root (`screen.home.reload` `why: stuck`), or the unwind itself throws (`screen.home.failed`, then `screen.home.reload` `why: failed`), the page reloads: a reload is Home. Once per 30 s per tab (`sessionStorage` `screen.home.reloadedAt`; `screen.home.reload-skipped`), so a screen that cannot reach its root cannot reload in a loop. The phone's Stop and Home both send the `home` input, so `home` must stay on the Android payload's input allow-list (`ScreenRemote.INPUT`).

A screen whose root layout is an app that holds `escape` for its own levels (a modal app
using `useScopedRemoteControls` without an overlay) is "at root" for Home: Home does not
walk the app's own internal levels.

### Move in progress

A move (the phone's Move: what plays on one screen goes to another) is two commands:
a transport `pause` on the source and a `play-now` on the target (through
`GET /device/:id/load` or `POST /session/queue/play-now`). Both may carry the move
keys of `shared/contracts/media/move.mjs`: `moveId` (one id on every device), and
`moveFrom`/`moveFromName` on the target's play-now, `moveTo`/`moveToName` on the
source's pause. The device routes keep these keys; `/load` passes its whole query,
and a screen woken by URL reads them too (`parseAutoplayParams` `CONFIG_KEYS`).
The code is `frontend/src/composition/screens/move/` (`moveProgress.js`, a small
store, and `ScreenMoveProgress.jsx`, the layer `ScreenRenderer` mounts beside
`ScreenActionHandler`, at z-index 8000 over the overlay slots).

**Receiving.** A `media:queue-op` `play-now` that hands an item over (a `moveId`, or
a `startSeconds` whose `origin` is another device than this screen; never an Add)
starts the move in `ScreenActionHandler` before the Player is asked:

- the move card covers the screen in that same commit: the item's thumbnail blurred
  full-bleed (from the command's `item.thumbnail`/`item.image` or `thumbnail`; with
  none, the kind's glyph on dark), its title, "Moving from <source>" ("Moving here"
  with no source), and a thin indeterminate bar;
- the old programme media (`video`, `audio` and `dash-video` without `data-role`) is
  muted at once (muted, not paused: a pause would stay as the Player's intent), and
  the Player swaps the item in the same tick: a one-item hand-off is not resolved
  first (`isHandoffLeafCommand`, `player/lib/queueStart.js`), so the key changes at
  once and the old SinglePlayer unmounts and releases its element;
- the card fades (400 ms) on the new item's first decoded frame: a new media element
  that is playing (`paused` false, `readyState` ≥ 2) and whose `currentTime` moved
  between two checks (every 100 ms). After 60 s with no frame the card gives way to
  the Player's own held or error card (`move.first-frame-timeout`). Home ends it.

The Player must not resolve a hand-off before it swaps: for a YouTube id each lookup goes
through yt-dlp, about 5 s, while the old item keeps playing.

**Sending.** A transport `pause` with a `moveId` that the Player took shows "Playing
on <target>" over the paused frame (a gradient band at the bottom; the frame stays).
The screen follows the target's start status on `device-start:<moveTo>`
(WakeAndLoad puts the dispatch's `moveId` on every progress event, so the status
names the move). `phase: started` for this move: the screen goes Home exactly as a
Home press does (`home {reason: 'move'}`, `screen.home`), which closes the player.
`phase: failed`: the text becomes "Didn’t start on <target>" and the screen stays
paused. Pressing Play here, closing the player (Back) or Home ends the move on this screen. A status without
a `moveId` counts only when it is live (not a replay) and about the same item. A
phone can also release the source itself with an `input` `home`.

**What a move carries.** Beside the place (`startSeconds`), speed and
pause, a move from a screen carries the volume it was heard at (`masterVolume`, 0 to
100: the screen master, the same dial as the config `volume` setting) and how its picture
fit that screen (`fit`). The receiving screen applies both when it takes the `play-now`
(`ScreenActionHandler`; `masterVolume` and `fit` are `parseAutoplayParams` `CONFIG_KEYS`,
so a screen woken by URL gets them too). The card shows where the item is picked up,
"Resuming at 23:46 of 1:39:06" with a marked track once the new player knows the
length, and dots moving along the "Moving from" line (the sender's "Playing on" has
them too).

A place that was handed over is applied whatever the item is. The saved-resume rules in
`useCommonMediaController` (audio under 12 minutes starts over; an item past 95%, or
with under 30 s left, starts over) do not apply to it: `withLoadStart` marks the item
`handedOff`. The phone looks for the item near the place it handed over, so a start at 0
would look like a move that failed.

The server answers a repeat of a move that already loaded from the first load
(`wake-and-load.move-repeated`, 2 min per screen and `moveId`): a phone that gave up
waiting and sent the same move again does not load it twice.

**The garage display** (the fitness app, not a screen-framework screen) takes the same
commands through `useFitnessCastReceiver` (its handler table on the shared `DeviceCommandReceiver`, mounted with the state publisher as `FitnessCastReceiver`): `play-now` with its place, speed, volume and
fit; transport (play, pause, stop, seek, speed) on the foreground Player through the same
queue-op registry; `input` `home` and `escape` (Home stops the player, empties the queue
and goes to the menu, with no voice-memo prompt); the `volume`, `fit` and `fullscreen` settings. It
mounts the same move card. Its power comes from `device_control` on `garage-tv` in
`devices.yml` (`script.garage_tv_on`, `script.garage_tv_off`, `binary_sensor.garage_tv_state`;
the on script retries for up to 21 s, so `powerOnWaitOptions.timeoutMs` is 40000).

### Picture fit

`fit` is a config setting (`PUT /device/:id/session/fit {mode}`, `config` `fit`):
`fit` (the whole picture, bars where the shapes differ; the default), `zoom` (fills the
screen, edges cropped) and `fill` (stretched). One value per screen, kept in
`localStorage` (`playback.fit`) and on `<html data-playback-fit>`; `playbackFit.scss`
does the rest, so a Player needs no prop. The phone's ⋮ sheet has a Picture row on a
screen showing a video: each tap goes to the next mode and the phone remembers it per
screen, so a Move carries it to the next one.

The garage fitness player also sets it from its own settings menu: a Picture row with
Fit, Zoom and Fill (`FitnessSidebarMenu`), shown while a show is playing. It writes the
same value, so the phone and the screen agree.

The phone's remote shows Fit and Fullscreen beside the volume pill, each only where the
screen list's `controls` names it (devices.yml `remote_controls`; a screen takes `fit` by
default). Picture stays a ⋮ row only when the list does not say (an older home).
`fullscreen` is a config setting too (`PUT /device/:id/session/fullscreen {on}`, a
boolean): the player's own fullscreen, which the garage fitness player offers while it is
open (`offerPlaybackFullscreen` in `playbackFullscreen.js`); a screen with no offer refuses
it at once. Every screen's published snapshot carries `config.fit`, and `config.fullscreen`
while an app offers one (`withDisplay` in `SessionStatePublisher`), so the phone shows each
as the screen has it.

### Part of a film

`picture` is a config setting (`PUT /device/:id/session/picture {zoom, x, y}`): how close, from 1 (whole) to 4, and what is
in the middle, from 0 to 1 across and down ([picture.mjs](../../../shared/contracts/media/picture.mjs)). `VideoPlayer` says which film it draws
(`drawPicture`, `playbackPicture.js`) and `playbackPicture.scss` scales it. Every film starts whole; a player rebuilt for the same film within 30
seconds keeps its picture. The snapshot carries `config.picture` only while a film is drawn, in a browser that can scale it, so a remote offers
the controls only then. The garage display takes it too.

**Android kiosk idle close.** A kiosk window with `webview.closeIdleSec` closes itself
when nothing counts as activity, and a move makes no sound while the new item loads.
So the page tells the app through
`dayside.activity(kind, on)` (`reportActivity`, `frontend/src/lib/kioskBridge.js`;
only the Android WebView has it, elsewhere it does nothing): `command` for every
screen command this screen takes (`useScreenCommands`), `move` on from the card
(or "Playing on") until the first frame, the timeout, the release or the end of
the move, said again for each new move (the app holds it at most 2 min), and
`media` on the first frame. See `__docs/reference/android/kiosk.md` (page bridge).

**Logs** (component `screen-move`, all with `moveId`): `move.received`,
`move.old-cleared` (`ms` from receipt until the old media left the page; `remaining`
if some was still there after 5 s), `move.fetch-done` (`ms`, from the Player's
`/play` answer, `onMediaInfoFetched`), `move.first-frame` (`ms` from receipt),
`move.first-frame-timeout`, `move.source-paused`, `move.target-failed`,
`move.source-released` (`ms` from the pause, `via`), `move.abandoned` (`reason`).
`commands.queue` / `commands.transport` and the server's
`device.router.session.queue|transport` lines carry the `moveId` too.

### Remote volume is the screen master

A screen has one volume: the software master in `ScreenVolumeProvider` (the keypad's
`display:volume`, the volume toast). A remote's volume is that same dial. A `config`
command with `setting: volume` (`PUT /api/v1/device/:id/session/volume`, 0 to 100, from
the phone's volume keys) sets the master through `media:config-set`
(`ScreenActionHandler`), with or without a player mounted, and shows the toast. It never
changes the player's own level or the OS mixer. The session snapshot's `config.volume` is
the master × 100 (`SessionSource`), and a master change publishes the snapshot at once,
so the phone reads back the level it set. A screen with `volume.fixed` ignores it.

**Two trigger sources for overlays:**
- **Screen-level (subscriptions):** External events (MIDI keyboard, doorbell) auto-invoke overlays per YAML config
- **Widget-level (programmatic):** Widgets call `showOverlay()` directly (menu item selects video)

## Files

### Frontend

```
frontend/src/composition/screens/
├── ScreenRenderer.jsx          # Main entry point
├── useScreenConfig.js          # Config load: prefetch take, abort, retry, logs
├── screenConfigPrefetch.js     # Config fetch started at page load (main.jsx)
├── actions/
│   └── ScreenActionHandler.jsx # ActionBus → overlay bridge
├── companion/                  # What a companion screen draws: score pages, played notes
├── move/                       # Move in progress: moveProgress.js store, ScreenMoveProgress.jsx layer
└── widgets/
    └── builtins.js             # Dashboard widget registrations

__capabilities/screen-host/browser/
├── ActionLoadingShell.jsx      # Boot surface while an initial action mounts
├── panels/PanelRenderer.jsx    # Recursive flex layout (+ PanelRenderer.css)
├── data/ScreenDataProvider.jsx # Coordinated data context
├── overlays/ScreenOverlayProvider.jsx  # Three-slot overlay system
├── companion/                  # Two screens in one room: the pair, the rule, the views
├── subscriptions/useScreenSubscriptions.js  # WS topic → overlay triggers
├── input/                      # ActionBus, InputManager, actionMap, adapters
├── identity/adhocScreen.js     # Ad-hoc screen id, screenFrame, page-scroll lock
└── widgets/registry.js         # Name → component map

frontend/src/lib/ui/BootSurface.jsx  # The boot surface every gate draws
```

### Backend

```
__backend/src/4_api/v1/routers/screens.mjs   # GET /screens, GET /screens/:id
```

Reads YAML from `data/household/screens/{id}.yml`, validates `screen` field, returns JSON.

`GET /screens` returns `{ screens: [{ id, name, resolution }] }` — one entry per
config file, carrying each screen's declared CSS-pixel `resolution` so a caller
that must render at a screen's scale sizes itself from one request. `resolution`
is `null` when the screen declares none (both e-ink panels) or declares a
non-positive one. A config file that fails to parse degrades to
`{ id, name: id, resolution: null }` and logs `screens.list.unreadable` with the
error `code`; it never fails the whole list.

`GET /screens/:id` returns the full config for one screen, with any
`screensaver.preset` reference expanded into resolved props.

### Config

```
data/household/screens/
├── office.yml    # Office dashboard
└── tv.yml        # TV media browser
```
