# Screen Configuration Reference

Screen configs define room-based displays using YAML.

## Location

Configs are stored in the data mount:
```
{DAYSIDE_DATA_PATH}/household/screens/*.yml
```

## Example Configuration

```yaml
# office.yml - Office dashboard screen
screen: office
route: /screen/office
resolution: { width: 1280, height: 720 }
input:
  type: numpad
  keyboard_id: officekeypad

data:
  weather:
    source: /api/v1/home/weather
    refresh: 900

layout:
  direction: row
  gap: 1rem
  children:
    - direction: column
      basis: 30%
      children:
        - widget: clock
        - widget: weather
    - widget: calendar
      grow: 1
```

Complete examples are in `__docs/configuration/demo/data/household/screens/`.

## Config Fields

| Field | Description |
|-------|-------------|
| `screen`, `route` | The screen's id and its URL (`/screen/{id}`) |
| `resolution` | The CSS-pixel box ([below](#resolution--the-screens-css-pixel-box)) |
| `input` | Input devices ([below](#input)) |
| `layout` | A tree of flex panels and widgets ([Panel layout](core/screen-framework.md#panel-layout-system)) |
| `data` | Shared data sources: `source` (an API path) and `refresh` in seconds |
| `theme` | CSS values set as `--screen-*` |
| `screensaver`, `exit` | Below |
| `subscriptions`, `websocket`, `actions`, `pip`, `ambient`, `surround`, `room` | [Screen framework](core/screen-framework.md) |

### Input

| Field | Description |
|-------|-------------|
| `type` | One input type |
| `types` | A list, for a screen with several |
| `keyboard_id` | Keymap ID for `/api/v1/home/keyboard/{keyboard_id}`. Needed for `numpad` and `remote` |
| `gamepad_index` | Which gamepad to follow. Any by default |

Types:
- **numpad**: fetches the keymap and turns numpad keys into actions. Supports a secondary fallback.
- **remote**: the same keymap fetch, but unmapped arrow, enter and escape keys become navigation.
- **keyboard**: arrows navigate, Enter selects, Escape goes back. No keymap. Used when no type matches.
- **touch**, **mouse**, **pointer**: taps and clicks. Combines with the others. `touch` also blocks pinch and double-tap zoom.
- **gamepad**: a controller.

```yaml
# TV remote
input:
  type: remote
  keyboard_id: tvremote
```

### Widgets

A layout leaf names a widget from the registry, with its flex properties and `props`:

```yaml
- widget: art
  grow: 1
  props: { collection: all, advance: timer }
```

The registry is generated from the app manifests into `frontend/src/composition/generated/widgets.mjs`:
`clock`, `screen-identity`, `weather`, `weather-forecast`, `calendar`, `finance`, `health`, `entropy`, `piano`, `menu`,
`art`, `weekly-review`, `camera`, `party-games`, `school`, `school-reading` and `school-lesson`. A widget of an app that is off does
not appear. `weather` and `weather-forecast` read the shared `weather` source, so the screen's `data:` must have it.

## Screensaver

A screen may declare a `screensaver:` block. The screensaver shows a widget as a
lowest-priority fullscreen overlay on boot (`showOnLoad`) and after inactivity
(`idle`), behind the menu — the splash / lock / ambient surface.

```yaml
screensaver:
  widget: art            # widget registry key (ArtMode is `art`)
  idle: 180              # seconds of inactivity before showing (0 = never)
  showOnLoad: true       # show immediately at boot
  interactive: true      # widget owns its own input + calls onExit (ArtMode does)
  preset: gallery-silent # ArtMode preset (resolved from artmode.yml)
```

For ArtMode, the screensaver references a **preset** by key instead of inlining
props. Presets live in `data/household/art/artmode.yml`; each bundles a
collection, optional music, and display options. The screens API expands
`screensaver.preset` into `screensaver.props` when it serves the config; an inline
`screensaver.props` block (if present) shallow-overrides the preset. The passive
screensaver is silent by convention (e.g. `gallery-silent` has `music: null`).

A screen with no `screensaver:` block has no passive screensaver — ad-hoc scenes
(below) still work.

## Exit — hand the device back to its own app

A device whose home is an app rather than a screen (the piano tablet lives in
`/piano`) can still receive dispatched content: it gets a screen of its own, and
that screen declares `exit:` so the device goes home once the content is gone.

```yaml
exit:
  to: /piano?device=yellow-room-tablet   # URL to navigate to
  idleSeconds: 20                        # leave if nothing has opened this long after load (default 20)
```

`ScreenExit` navigates to `exit.to` when a fullscreen overlay (the player) closes
and stays closed for 1.5 s (so a queue advancing between items does not count),
or when no fullscreen overlay opens within `idleSeconds` of the page loading. It
logs `screen-exit.armed` and `screen-exit.navigate` (with `reason:
overlay-closed | idle`). A screensaver is also a fullscreen overlay, so do not
combine `exit:` with `screensaver:`. Example: `screens/yellow-room.yml`.

A device with no `screen_path` finds its screen by fuzzy match on its id or
location (see `__docs/reference/media/media-app-technical.md`, device load).

## Triggering an ArtMode scene (any screen, any target)

ArtMode can be shown ad hoc — with music — by dispatching a **display** content
intent through the device load API:

```
GET /api/v1/device/<deviceId>/load?display=art:<preset>
```

This works on **any** screen (a `screensaver:` block is not required) and **any**
target, because delivery is transport-agnostic:

- **URL-loaded** targets (the DaysideStation Android app) receive it as a `?display=art:<preset>` URL parameter
  (consumed by the screen's autoplay parser).
- **WebSocket** targets receive it as a structured `display` command on their topic
  (routed by the screen's command handler).

Both converge on a `display:content` action handled centrally by the screen's action
handler, which resolves the preset (`GET /api/v1/art/preset/<preset>`) and shows
ArtMode as a one-shot fullscreen scene. On exit it returns to the screen's normal
content; where a passive screensaver is configured, its idle timer resumes the
default afterward. With `stay=show` it stays under whatever opens next instead
(see "A picture that stays" in `__docs/reference/core/screen-framework.md`).

This is distinct from the passive `screensaver.preset` (idle/boot, silent): the
trigger is an explicit, on-demand presentation.

## `resolution` — the screen's CSS-pixel box

```yaml
resolution:
  width: 960
  height: 540
```

`ScreenRenderer` gives `.screen-root` this size in **CSS pixels** and never
scales it — the box is centred in the viewport and clipped. So `resolution` must
match the device's real CSS viewport, not its physical panel: a 1080p kiosk at
`devicePixelRatio: 2` reports a 960x540 CSS viewport and must declare 960x540.

Choose the box for how far away people sit: a smaller box makes everything larger. Then set the device's scale so that
box times scale is exactly the output's mode, and the mode is the panel's own where the hardware allows. 1280x720 at 1.5
fills 1920x1080 pixel for pixel, and at 3 it fills 3840x2160. The layout stays the same and only gets sharper. Never
make a page fit with a CSS `transform`.

This value sets type size. Everything in the Player and
ContentScroller is sized in `rem` against an unmodified 16px root, so how large
text *looks* is a pure function of how many CSS px wide the box is — 2rem type
is 3.33% of a 960px frame and 2.5% of a 1280px one. Get `resolution` wrong and
every glyph on that screen is proportionally wrong.

Confirm a screen's real viewport from the `screen.viewport` log event, which
`ScreenRenderer` emits once per mount with `cssWidth`, `cssHeight` and `dpr`.

A screen that declares no `resolution` falls back to `100%` of the viewport.
Both e-ink panels do this; their dimensions live under `content:` instead.

### API

`GET /api/v1/screens` returns `{ screens: [{ id, name, resolution }] }` — one
entry per config file. `resolution` is `null` when the screen declares none, or
declares a non-positive one. Screens with a `null` resolution are not offered in
the admin preview picker, because there is no scale for the preview to imitate.
