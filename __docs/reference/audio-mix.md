# Audio mix

Every screen has one sound model: a **Master** dial plus the **channels** its running app declares.
Levels live on the server per device id, so the phone can read and set them and they survive reloads.
Code: `__capabilities/audio-mix/` (server, browser runtime, UX, importer CLI) and
`shared/contracts/audio-mix/` (the level curve, the gain equation, asset maps and the `mix` command).

## Channels and levels

| id | Label | Holds |
|---|---|---|
| `master` | Master | everything except safety sounds; always present |
| `video` | Video | foreground programme with picture |
| `music` | Music | chosen music: playlists, sing-along, slideshow music |
| `background` | Background | menu and ambient music nobody chose |
| `effects` | Effects | cues, chimes, celebrations, UI feedback, metronome |
| `games` | Games | everything a game makes |
| `instrument` | Instrument | an app's live instrument sound |
| `voice` | Voice | narration, TTS, read-aloud |

The channel set is closed. A new channel is a code change in `shared/contracts/audio-mix/channels.mjs`, never config.

- A level is an integer 0–100 on the step grid (5). 0 is silent.
- The household picks one of two curves, `curve.kind` in `audio/mix.yml`:
  - `db` (logarithmic, the default; `log` and `logarithmic` mean the same): `gain = 10^(−(1 − level/100)·rangeDb/20)`. With `rangeDb` 40 every step is 2 dB and the quietest step is −38 dB, so equal presses sound like equal changes.
  - `linear`: `gain = level/100`. The top half of the dial is only 6 dB and the bottom steps are far apart.
- Level 0 is silent on both. Every screen's mix view reports the curve (`curve: {kind, rangeDb}`), and the browser, the server and the content-level planner all read it from there (`levels.mjs`: `curveOf`, `dbFromLevel`, `levelAtDb`, `gainFromLevel`).
- Mute is a flag per channel. Unmuting returns the channel to its level.

The gain equation:

```
on-channel: gain(master) × gain(channel) × trim(asset) × duck × fade
safety:     gain(safety.level)          (ignores master, channels, mute, ducks and fade)
```

- **Trim**: an asset's signed dB offset against its channel, in [−60, +20] (+20 dB is 10x). The element path cannot exceed 1. A positive trim is realised only on WebAudio, and is clamped and logged (`audio-mix.trim-clamped`) elsewhere.
- **Duck**: an Effects cue that declares `duck` dips every other playing channel to that factor while it plays. Master and Effects are never ducked. Ducks are depth-counted, and the deepest active factor wins. Each duck lifts at the cue's duration + 2 s, at most 60 s, even if `ended` never arrives. A dial change never lifts a duck.
- **Fade**: a transient multiplier (the sleep timer). It is not a level and is never shown.

## Config

Effective mix = household defaults → device `mix.defaults` → stored state.

### Household defaults: `household/audio/mix.yml` (optional)

```yaml
curve: { kind: db, rangeDb: 40 }   # kind: db (logarithmic, default) or linear
step: 5
defaults: { master: 70, video: 80, music: 60, background: 30, effects: 70, games: 70, instrument: 80, voice: 80 }
```

Without this file the code defaults shown here apply.

### Per device: `mix:` in `household/hardware/devices.yml`

```yaml
<deviceId>:
  volume: { provider: <provider> }      # Output (hardware) volume; unchanged by the mix
  mix:
    defaults: { master: 80, background: 25 }
    locks: [master]                      # refuse changes with MIX_LOCKED (a locked master reports 100)
```

A device with an Output `volume:` provider advertises `phoneVolume: output`, so the phone's single volume control stays on hardware volume. Every other device advertises `master`.

### Per app: `audio.mix` in the app's own config

The app ships a code default declaration. Config overrides it key by key, and `assets`/`safety` merge per asset id.

```yaml
audio:
  mix:
    channels: [video, music, background, effects, games]   # list every channel an asset below uses
    defaultChannel: effects                                 # where an unknown asset plays (logged once)
    assets:                                                 # 'prefix*' matches; the longest prefix wins
      plex:*:            { channel: video }
      playlist:*:        { channel: music }
      menu_music:        { channel: background }
      some.cue:          { channel: effects, trim: -8, duck: 0.3 }
    safety:                                                 # OFF-CHANNEL: ignores master and every channel
      some.alarm:        { level: 80, duck: 0.15 }
```

- An id may not be in both `assets` and `safety`.
- More than 5 safety entries warns.
- A trim outside [−60, +20] is clamped with a warning.
- A duck outside (0, 1] is dropped with an error.

## State (written only by the capability)

- `household/state/audio-mix/devices/<deviceId>.yml`: the Device Mix. It holds every channel, the declared channels, the revision, `migrated`, `imported` (`{ version, channels }`: the import version and the channel values that import wrote), and when and by whom it was last updated.
- A Device Mix file that is not a readable mapping is served from the defaults in memory; reading never replaces it. When someone changes that mix, the old bytes are first kept beside it as `<device>.yml.unreadable-<hash>`. Log events: `audio-mix.state.unreadable`, `audio-mix.state.unreadable_kept`. A content-trims file that is not a readable mapping counts as no trims and is never written over.
- `household/state/audio-mix/content-trims.yml`: content trims by selector (`plex:<id>`, `plex:show:<id>`, `playlist:<id>`, `game:<id>`). These apply household-wide and are imported at migration. A screen's in-context volume control of what is playing writes one (`PUT …/mix/content-trim`, see Browser); no channel dial ever learns one.

Mix state exists only for device ids in `devices.yml`. Any other id answers `404 DEVICE_NOT_FOUND` and writes nothing. A device in `devices.yml` has a mix only when its entry has a `mix:` block or a running app has declared a surface on it (`PUT …/mix/surface`, which creates it). Any other device (a speaker, a phone, a scanner) answers `404 NO_MIX` and writes nothing; the phone then keeps the session volume path for it.

## Routes

All routes are under `/api/v1/device`.

| Route | Does |
|---|---|
| `GET /:deviceId/mix` | The view: master and declared channels, `revision`, `curve`, `step`, `locks`, `migrated`, `importVersion` (0 never imported, 1 imported before versions existed), `contentTrims`, and `advertisement { channels, step, locks, phoneVolume }`. |
| `PUT /:deviceId/mix` | Body `{ channel, level? \| step?, muted? \| toggleMute?, origin, revision? }` → `{ ok, appliedAs }`. Refusals: 400 `INVALID_VALUE`, 404, 409 `MIX_LOCKED`, 422 `UNKNOWN_CHANNEL` / `CHANNEL_NOT_DECLARED`. |
| `PUT /:deviceId/mix/surface` | `{ app, channels }`: the running app declares its channels. Returns the view. |
| `POST /:deviceId/mix/import` | `{ channels, contentTrims, version?, replaces? }`: the legacy import, once per `version` (default 1). Returns `{ ok, seeded, view }`. A newer version over an older import is a repair: it replaces a channel or a content trim only while it still holds a value the older import wrote (`replaces: { channels: {<ch>: [{level, muted?}]}, contentTrims: {<selector>: [dB]} }`, plus the mix's own `imported` record), removes such a trim when the new import has none for it, and keeps anything changed since. |
| `PUT /:deviceId/mix/content-trim` | `{ selector, db, origin? }` (origin defaults to `local-touch`): sets one content trim, clamped to [−60, +20], whatever it held. Returns `{ ok, selector, db, previous, view }`; broadcasts a `change` with `kind: 'content-trim'` (no channel, so no toast) and logs `audio-mix.content-trim.changed {selector, db, previous, origin}`. Refusals: 400 `INVALID_VALUE`, 404 `DEVICE_NOT_FOUND` / `NO_MIX`. |
| `PUT /:deviceId/session/mix` | The phone's command path: `config { setting: 'mix' }` to the screen, acked by outcome. If the screen is offline the server applies the change directly. |

A [device with two screens](devices/screen-pairs.md) has one mix. Each of its pages asks under its own id and hears changes on
`device-mix:<its id>`; what is stored and changed is the device's.

With scoped IAM enforcement, a content-trim write requires the screen's verified device credential, `device.control.write` for that screen, and `device.content-trim.write` on the household's `content-trims` resource (ID is the household ID). The requested screen must match the credential's device. This authorizes the shared trim and the screen's returned mix view.

- Every change broadcasts `device-mix:<deviceId>` with `{ type: 'mix-changed', mix, change }`.
- `origin` is one of `local-touch`, `local-key`, `remote`, `system`, `migration`.
- The standard toast shows only `remote` and `local-key` changes.
- Legacy `config { setting: 'volume', value }` means `master`.

## Browser

An app mounts `MixProvider` (from `__capabilities/audio-mix/browser/public.js`) with its device id, app name and declaration:

- It binds every source with `bindSource(el | gainNode, assetId)` or plays cues with `playCue(assetId, { src })`.
- It never writes `volume` itself.
- Authored dips use `duckChannel(channel, factor)` or `duckSource(el, factor)`. Both are relative factors.
- A source that a volume control should move by its content binds with `trimSelector` (the content trim the control writes, for example `plex:show:<id>`, `playlist:<id>`, `ambience_video:<id>`). `useContentLevel(channel)` then shows the EFFECTIVE level of that source (channel × asset trim × content trim, on the household curve) and moving it writes the content trim first, raising or lowering the channel only past the trim's range, so up is always louder. Level 0 is the channel's mute. With no such source it is the channel's control. Each move logs `audio-mix.content-level.changed` with the level it lands on. The control's own range ends at full (0 dB). `setOver(db)` goes past it: the channel to 100 and the content trim to `db` above full (logged with `via: 'over'`), and `over` reports how far past full the source sits. The fitness settings' Louder steps use it (2x / 3x / 5x = +6 / +9.5 / +14 dB over full; a trim tops out at +20 dB and Plex video starts 4.9 dB down, so 5x is the most a saved level carries). A source may bind with a `label` (a show's title, a playlist's name), which the hook returns as `content.label`.
- Someone outside the device, such as the caller in a call, adjusts what plays with `useCallLevels(active)`. It lists the sources that sound now and `setLevel(id, value)` lays an adjustment over the device's own level. An adjustment is held in memory and never saved. It ends with the call, with its source, when its time runs out, or at a change made on the device itself. A source that is only paused keeps it. A source without an asset of its own names its channel with `bindSource(el, id, { channel })`.
- `useDuckWhile(active, factor = 0.35)` dips everything that plays by itself (all but effects and instruments) for as long as a condition holds, such as someone on a call talking. It renews its duck, so it can outlast the 60 seconds a duck gets.
- `ChannelMixerPanel` is the on-screen mixer. It has level buttons, no sliders, and works with D-pad/gamepad. Under each channel row it lists the saved levels (content trims) that apply to what is playing on that channel, the one in effect first: the content's name (its bound `label`, else the selector), how it was saved in plain words ("saved a little quieter", "saved much louder"), and Clear, which sets it to 0. The selector and the dB are the row's tooltip, and a trim of 0 is not listed. A volume control of what is playing writes these, so this is where a person sees why a show is quiet with its channel at 100. `MixerButton` (a labelled 44px button) is the visible way into the mixer; `MixerHold` (a long press on a strip) is a shortcut some game strips still use. The fitness settings menu and music panel do not. Opening logs `audio-mix.mixer.opened {channel, via}`.
- `VolumeChangeToast` is the standard change notice. `MixProvider` renders it in a corner.
- Remote receivers answer `config mix|volume` with `handleMixConfig`.

## Migration: the importer

The importer proposes the config that keeps today's loudness. The owner reviews the proposal and applies it. It reads only the files it is given and writes nothing:

```bash
docker exec <container> sh -c 'cat data/household/screens/<screen>.yml' > <dir>/screens/<screen>.yml
docker exec <container> sh -c 'cat data/household/hardware/devices.yml'  > <dir>/devices.yml
docker exec <container> sh -c 'cat data/household/fitness/config.yml'    > <dir>/fitness.yml
node __capabilities/audio-mix/cli/audio-mix-import.cli.mjs \
  --screens <dir>/screens --devices <dir>/devices.yml \
  --fitness <dir>/fitness.yml --fitness-device <deviceId> > proposal.yml
```

What each existing level becomes:

| Today | Becomes |
|---|---|
| Screen `volume.defaultMaster` (through its own `rangeDb` / `curve` / `curveExponent` and `outputCeiling`) | device `mix.defaults.master` at the same loudness; other channels 100 |
| Screen `volume.fixed: true` | `mix.locks: [master]`, master 100 |
| Screen `stepSize`, `rangeDb`, `curve`, `curveExponent`, `outputCeiling` | retired (household grid and curve) |
| A browser's stored `screen-volume-<screen>` | imported once at first boot as master (`origin: migration`, no toast) |
| Fitness device | defaults master 100, video 90, music 90, background 25, effects 100, games 60 |
| Governance cue `volume` / `duck_to` | Effects trim `20·log10(volume)` / `duck` (default 0.1) |
| Governance cue on a safety trigger (default `governance_warning`) | `safety:` at `levelFromGain(volume)` |
| `ring_celebrations.volume` 0.075, `unlock.volume` 0.15 | Effects trims −22.5, −16.5 |
| Coin 0.8, UI feedback 0.5, rest timer 1.0 | Effects trims −1.9, −6, 0 |
| Dance soundboard | Effects, `duck: 0.35` |
| `cycle_game.music_volume` 0.55 | `game:cycle` Games trim −5.2 |
| `menu_music.volume` 0.03 | Background default 25 (−30 dB) |
| `emergency.audio` | `safety: emergency.powerdown` |

`legacyCurves.mjs` (`legacyMasterLevel`) is the conversion the importer and the browser's first-boot import share. An audible legacy level never imports as silent: it floors at the quietest step, 5.

The import only reads the old settings. The browser's `screen-volume-<screen>` keys and the `volume:` config stay as they were, and they have to stay until every supported client reads the mix: a screen that has not imported yet has no other record of its level. `ScreenVolumeProvider.legacyStorage.test.jsx` covers muted, fixed, zero, capped and very low old values across two starts, with and without a server.

### Code that still reads a master volume

`ScreenVolumeProvider` (`__capabilities/screen-host/browser/providers/`) keeps the older master-volume hooks working on top of the mix. `useScreenVolume()`, `useEffectiveVolume(local)` and the module-level `getMasterVolume()` / `subscribeMaster(fn)` in `frontend/src/lib/volume/ScreenVolumeContext.js` all report the mix's Master channel. A step is one grid step whatever `stepSize` says, and mute is the channel's flag. With no provider mounted they report full volume. The screen's `volume:` block is read only for the one-time import. New code binds to the mix.

Loudness leveling (`audio.leveling: true` in a screen's config) is separate: see [Loudness leveling](player/audio-leveling.md).

### Scoped stations

Browser mixer calls use `DaysideAPI`. On Android, `StationSession` gives the WebView an HttpOnly, Secure, SameSite=Strict station cookie. A same-origin `PUT /api/v1/device/:deviceId/mix/content-trim` may use that cookie on the pinned HTTPS station origin in the primary installation household. The station credential must match the screen in the URL and any device identity header, and needs grants in both its credential and the household IAM policy: `device.control.write` on its own `device` ID, and `device.content-trim.write` on `content-trims` with the household ID. The dispatcher checks the credential and both permissions again before the write.

The dedicated station adapter covers only this PUT. Reading the mix view, declaring a surface and changing volume keep their own authority rules. A signed-in browser account cannot use this device-only trim action.
