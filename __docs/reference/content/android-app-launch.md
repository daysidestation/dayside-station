# Android App Launch (menu → kiosk → Android app)

How a menu entry opens an Android app on a kiosk running the DaysideStation
Android app, such as the living-room Shield, and how the backend keeps that trip
from wandering.

## Menu entry

A list item whose `input` starts with `android:` is an Android launch:

```yaml
- input: android:us.zoom.videomeetings/com.zipow.videobox.LauncherActivity
  action: Android
  label: Zoom
- input: android:com.android.tv.settings/.accessories.AddAccessoryActivity
  action: Android
  label: Pair Controller
```

`ListConfigCodec` turns it into `{ android: { package, activity } }`, and the
menu opens `AndroidLaunchCard` (`__app_modules/media/media-library/browser/menu/`).

- **With an activity** (`package/activity`): the card launches exactly that
  screen (`launchAndroidTarget` in `frontend/src/lib/kioskBridge.js`, which calls
  `window.dayside.launch` with an intent). A leading `.` in the activity is
  relative to the package.
- **Package only**: the card launches the app's default entry (`launchApp`).

The card counts the launch as confirmed when the app fires `dayside:resume`
(the user came back). If the kiosk page is still in front after 2.5 s, the
launch failed and the card offers a retry.

## What the kiosk lets through

The app starts only what the device's `launcher.allowed` setting lists, and a
launched app may stay in front until it leaves; everything else that comes to
the front is recalled by `lockdown`. The rules are in
[the kiosk reference](../android/kiosk.md) under `app-launcher` and `lockdown`.
A screen the launched app opens on its own (a Settings pairing screen opening
the rest of Settings) is what the excursion guard below watches for.

## Excursion guard

`AndroidLaunchCard` announces each launch to
`POST /api/v1/device/:deviceId/excursion` `{ package, activity }` before it
leaves the page. The notice is held for at most 1.5 s, and a slow or
unreachable backend never stops the launch.

`AndroidExcursionGuard` (`__backend/src/3_applications/devices/services/`)
guards only packages that have a policy (`EXCURSION_POLICIES` in
`5_composition/modules/deviceApi.mjs`):

| Package | Allowed screens | Cap |
|---|---|---|
| `com.android.tv.settings` | `.accessories.*` (pairing screen, PIN dialog) | 10 min |

While guarding, it polls the foreground screen over the device's ADB fallback
every 1.5 s (`AndroidForegroundProbe`):

- **The kiosk is back in front** after the trip: the guard stops (`returned`).
- **An allowed screen is in front**: nothing happens.
- **Any other screen or app is in front, or the cap is reached**: the guard
  presses HOME (the kiosk is the home app) and stops (`tripped`).
- **The trip never starts** within 10 s: the guard stops (`never-left`).
- **ADB fails** 5 polls in a row: the guard stops (`probe-failed`).

The guard runs only during an excursion. Other launches (Zoom, BYUtv, …)
answer `guarded: false, reason: no-policy` and start nothing.

**Devices on the Android kiosk app** (`content_control.provider:
dayside-android`) are probed through the app instead
(`DaysideAndroidForegroundProbe`): `GET /lockdown` gives the package and
activity in front and says whether that is the kiosk, and
`POST /kiosk/foreground` brings the kiosk back. No ADB fallback is needed, and
the same policies apply, down to the allowed screens. When the app does not
know the activity in front, that poll counts as a failed probe, as an
unreadable ADB answer does; the guard does not act on it.

**Limit:** a device on another provider needs the ADB fallback, and ADB-over-WiFi
does not survive a Shield reboot. Until ADB is reconnected the guard ends with
`device.excursion.ended reason=probe-failed`.

### Logs

`device.excursion.started`, `device.excursion.tripped` (warn, with
`foreground`), `device.excursion.ended` (`reason`),
`android-launch.attempt` / `android-launch.excursion-announced` from the card.

```bash
curl -s {env.log_store_url}/select/logsql/query \
  -d 'query="device.excursion" AND _time:24h'
```

## Pairing a controller by hand (no menu)

If the menu is unavailable, unlock the kiosk for a while with
`node tools/cli/dayside-device.cli.mjs <device> lockdown unlock 30` (it relocks by
itself). Then open the pairing screen with `adb shell am start -f 0x10008000 -n
com.android.tv.settings/.accessories.AddAccessoryActivity`, and bring the kiosk
back afterwards with `node tools/cli/dayside-device.cli.mjs <device> foreground`.
