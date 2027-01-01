# Tablet (managed SM-T590: RetroArch + Dayside)

A Samsung Galaxy Tab A 10.5 (SM-T590, Android 10, **armeabi-v7a only**, Adreno 506,
1920x1200) set up as a managed household tablet with two apps: RetroArch, with our bezels and
shaders, and the DaysideStation app (`devices/tablet.yml`), which is its device owner. It has no Google,
Samsung or Microsoft account, no Play Store and no camera app. Its address and ADB serial
are in `CLAUDE.local.md`.

Everything binary (ROMs, overlays, shaders, the final RetroArch config) lives on the media
mount at `media/emulation/_retroarch-android/`. The repo holds the scripts, the package
list and the two shader presets: `__platforms/android/tools/game-tablet/`.

## Debloat

`__platforms/android/tools/game-tablet/debloat/sm-t590-remove.txt` is the reviewed remove list, in three
batches: user apps, Google, Samsung. `debloat.sh` applies or restores one batch:

```bash
L=__platforms/android/tools/game-tablet/debloat/sm-t590-remove.txt
bash __platforms/android/tools/game-tablet/debloat/debloat.sh -s <serial> -l $L -b 1 --dry-run
bash __platforms/android/tools/game-tablet/debloat/debloat.sh -s <serial> -l $L -b 1
bash __platforms/android/tools/game-tablet/debloat/debloat.sh -s <serial> -l $L -b 1 --restore
```

The script uses `pm uninstall -k --user 0`, which is reversible. One package comes back
with `adb shell cmd package install-existing <pkg>`. Reboot and smoke-check after each
batch: launcher resumes, Settings opens, `logcat -b crash` has nothing new apart from the
`init` SIGABRT lines this ROM prints at every boot.

Remove the accounts in Settings **before** batch 2. ADB can't remove an account, and
removing the Google account first is what turns off Factory Reset Protection. The Samsung
account asks for its password, which is in 1Password.

What stays on purpose: the framework and providers, the Samsung launcher, keyboard and
Settings, Knox and emergency-mode pieces (removing them breaks Settings and the power
menu), `com.sec.android.sdhms` (thermal), Google TTS and **WebView**. WebView no longer
updates itself: sideload an armeabi-v7a `com.google.android.webview` APK when the app
needs a newer one.

**Camera.** The camera apps are uninstalled and the power-key camera gesture is off
(`camera_double_tap_power_gesture_disabled 1`). Android won't let ADB revoke CAMERA from
system-UID components, so that is as far as it goes without root. The Dayside app keeps
`webview.allowCamera: false`. Note that `adb install -g` grants every runtime permission,
camera included: revoke CAMERA again after installing that way.

**Microphone.** `webview.allowMic` is false. `webview.micPages` names the pages that may use it all the same: the page a
call opens and a child's own page, which a call can join. The app needs `RECORD_AUDIO`
(`adb shell pm grant <package> android.permission.RECORD_AUDIO`).

## RetroArch

**Use libretro's 32-bit build (`com.retroarch.ra32`) from the buildbot, not the Play Store
one.** The Play build targets SDK 36 and can't be granted storage access, so it can't read
`/sdcard/RetroArch` or `/sdcard/Games`. Install with
`adb install -g RetroArch_ra32.apk` (`buildbot.libretro.com/stable/<version>/android/`).
A phone whose CPU has no 32-bit mode (`getprop ro.product.cpu.abilist` is only `arm64-v8a`)
takes `RetroArch_aarch64.apk` (`com.retroarch.aarch64`) from the same folder instead; the
Dayside app starts whichever is installed.

**Since 2026-11-29 the tablet's look comes from home, like the phone's**
(`games.runnerConfig: true` in `devices/tablet.yml`): the Games tab writes
`retroarch.cfg` and copies the bezels, shaders and per-core overrides into the app's
files folder, from `_handheld/retroarch/presentation/` on the media mount, with the
viewports computed for 1920x1200 (the same numbers as below). Games start on that config;
the hand-made files under `/sdcard/RetroArch/config` are no longer read for a game from
the Games tab. Change a bezel or a shader in the presentation folder, not on a device.
The sections below are how that folder was first made.

The server also publishes these APKs and the RetroArch settings for a handheld to
install without adb: `handheld.yml` and `GET /api/v1/emulator/handheld`, see
[Handheld setup](../../reference/gaming/emulator-resilience.md#handheld-setup).

**Cores** are packed into the Dayside APK (`gameCores:` in `devices/tablet.yml`, the
32-bit set) and handed to RetroArch at each game start from Dayside's library folder, so a
game from the Games tab needs no core inside RetroArch (verified 2026-11-29: RetroArch's
history names the packed `core_path` and `core_name: Snes9x`). RetroArch's own playlists
still use its own cores, which come from
the in-app **Online Updater → Core Downloader**: FCEUmm, Snes9x (the plain "Snes9x", not
2002/2005/2010), Genesis Plus GX (not "Wide"), Gambatte, mGBA. RetroArch's search box
garbles typed capitals, so search in lower case.

**Video driver is `gl`, with GLSL shaders.** Measured on this tablet:

| Shader | Driver | Result |
|---|---|---|
| any slang preset (crt-geom-deluxe, crt-geom, gameboy) | vulkan | picture renders black |
| crt-geom | gl | core runs at ~9 fps |
| crt-geom-mini | gl | ~42 fps, colours wrong |
| crt-pi with `CURVATURE` defined | gl | 60 fps |
| gameboy (Harlequin, all passes at viewport) | gl | ~37 fps |
| gameboy, passes 0-3 at 3x source | gl | 60 fps |
| gameboy, passes 0-3 at 4x source (2026-11-29) | gl | ~51 fps |
| gameboy, passes 0-3 at 5x source | gl | ~35 fps |
| gameboy, passes 0-1 at 5x, blurs at 3x | gl | ~41 fps |

**The on-screen FPS readout is not game speed.** It counts screen refreshes. Measure with
the frame counter instead (`framecount_show = "true"`): read it twice, 10 s apart. Full
speed is about 600 frames. Sonic showed "FPS: 60.00" while its frame counter advanced 9
frames a second.

The presets are `__platforms/android/tools/game-tablet/retroarch/presets/`:
- `crt.glslp`: NES, SNES, Genesis. crt-pi with curvature, standing in for the Shield's
  crt-geom-deluxe.
- `gameboy.glslp`: Game Boy, Color, Advance. The Shield's preset (Harlequin dot matrix,
  gbp palette, paper background, `color_toggle 1`, `response_time 0.33`) on our GLSL port
  from `media/vendor/shaders/gameboy/` (libretro's GLSL pack is the older v1.0 without
  `color_toggle`), with the first four passes at 3x the LCD. The handheld presentation's
  pass 4 draws the dot gaps at screen resolution and reads each dot's colour from the 3x
  passes (see the emulator shaders README), so the grid is even at 5x (800x720) with the
  passes still at 3x. Sampling the 3x texture nearest-neighbour at 5x made dots 1 and 2
  pixels wide by turns, which showed as moiré.

**Bezels** are the Shield's overlay borders. The Dayside app's presentation sync gets each
core's viewport from the server, which measures the bezel's opening from the overlay art and
lays it out as RetroArch 1.22 does (the emulator reference, `handheldPicture.mjs`): a bezel
keeps its declared aspect (16:9 when none), letterboxed on this 16:10 screen, unless the
overlay asks for auto separation (Genesis), and `custom_viewport_x/_y` are offsets from where
a viewport of that size would sit centred, not corner positions.

Game Boy and Game Boy Color share the Gambatte core, so a core override alone would put a
Color game in the grey Game Boy's bezel. `config/Gambatte/gbc.cfg` is a RetroArch content-folder
override (it applies to ROMs in a folder named `gbc`, which is where Dayside keeps them) that
swaps in `overlays/borders/gbc_bezel/`, the web player's Game Boy Color art with touch areas on
its drawn buttons. Everything else, including the viewport, comes from `Gambatte.cfg`: the two
arts have the same screen cut-out (803x725 at 556,115 of 1920x1080), so the 5x picture fits
both. If the Color art ever changes shape, the server must learn to send a viewport for
`gbc.cfg` (today it computes one per core override only). The Game Boy overlay's `a` and `b`
touch areas were the wrong way round in the Shield's copy (touching A pressed B); ours names
each for the button drawn under it.

The older generator below
predates that: `retroarch/viewport.mjs` turns each console manifest's `presentation.screen` hole into
those numbers, and `overrides.mjs` writes each core's override and preset:

```bash
DAYSIDE_BASE_PATH=... node __platforms/android/tools/game-tablet/retroarch/overrides.mjs \
  "$DAYSIDE_BASE_PATH/media/emulation/_retroarch-android" <outDir> 1920 1200
# push <outDir>/<Core>/<Core>.cfg and .glslp to /sdcard/RetroArch/config/<Core>/
```

The global settings that matter in `Android/data/com.retroarch.ra32/files/retroarch.cfg`:
`video_driver "gl"`, `rgui_config_directory "/storage/emulated/0/RetroArch/config"`,
`auto_overrides_enable "true"`, `auto_shaders_enable "true"`, overlay enabled. Edit it only
while RetroArch is stopped (`am force-stop`), because it saves its config on exit.

**Playlists** are written directly, one `.lpl` per system with the core path set, instead
of scanning (scans need databases and get the core wrong). ROMs live in
`/sdcard/Games/{NES,SNES,Genesis,GB,GBA}`, and battery saves in `/sdcard/RetroArch/saves`.

**Launching a game from outside** (an intent with extras):

```bash
adb shell am start -n com.retroarch.ra32/com.retroarch.browser.retroactivity.RetroActivityFuture \
  -e ROM "'/storage/emulated/0/Games/GB/<rom>.gb'" \
  -e LIBRETRO /data/user/0/com.retroarch.ra32/cores/gambatte_libretro_android.so \
  -e CONFIGFILE /storage/emulated/0/Android/data/com.retroarch.ra32/files/retroarch.cfg
```

The network command port (`network_cmd_enable`) does not open in this build.

**Game icons on the home screen.** The Dayside app makes them, from its Games tab: it
lists the household's game library (the web arcade's, `GET /api/v1/emulator/library`) on
the systems RetroArch has a core for here (NES, SNES, Genesis, Game Boy, Game Boy Color,
Game Boy Advance), with covers. Tap **+** on a game: the app downloads the ROM and the cover
from home into `Android/data/<app package>/files/roms/` and `files/boxart/`, then Android's
Add dialog asks; tap **Add**. The icon has the box art and starts RetroArch on the game.
A downloaded game whose icon was removed or never added shows as Downloaded; a tap asks
again. Touch and hold a row for Play now and Remove from this tablet (which deletes the ROM
and cover; battery saves in `/sdcard/RetroArch/saves` stay). No adb is needed. A game added
to the library at home shows in the tab the next time it is opened.

The older form, a `game:<system>:<rom file>` line in `devices/tablet.yml`
(`RetroArchGame.java`: system to `/sdcard/Games` folder and core), still works but the
tablet uses none: such a line has no library id, so the library's copy of the same game
would be listed beside it and could be downloaded a second time. The Sonic line was removed
in shell 11 for that reason.

**One copy of each game.** The games copied from the Shield into `/sdcard/Games` that are
also in the library were moved into the app's store on 2026-11-28 (registered in the
payload's `state/downloaded-games.json`, so the Games tab shows them as on this tablet),
and their battery saves in `/sdcard/RetroArch/saves/<core>/` renamed to the new ROM name
(`<game id>.srm`): RetroArch names a save after the ROM file, so a ROM renamed without its
save starts the game from nothing. Shield saves left in the saves root (where RetroArch,
sorting saves by core, never looks) went to the core's folder; an older duplicate went to
`saves/_backups/`. RetroArch's own playlists point at the moved files. The rest of
`/sdcard/Games` (games not in the library) is reached from RetroArch's menu only. To add one
of them to the Games tab, add it to the library at home first, then move it the same way
(the script's steps: move the ROM to `files/roms/<system>/<game id>.<ext>`, rename its saves
and states, add the entry, fix the playlist path) rather than downloading a second copy.

**Switching games.** RetroArch runs one game per process and cannot swap it: started on
a second game while the first is open, it stays on its splash screen (the old activity
never finishes). A game icon therefore lands in the app's `GameLaunchActivity` (no window),
which ends RetroArch in the background first and then starts the game; the battery save
is at most `autosave_interval` (10 s) old. Tapping the icon of the game that is already
open brings it back where it was left. To check a start: `adb logcat | grep "RetroArch: \[ENV\] Auto-start"`
names the ROM, and `Killing <pid>:com.retroarch.ra32 ... kill background` the game it ended.

Changing the actions changes payload code paths only when the APK's `shell.versionCode` is
raised: the app re-extracts its baked payload only on a new version code, so an install at the
same version keeps running the old payload.

**Web games are not used here.** The web arcade in the app's WebView ran Sonic at 11 fps with
its CRT shader and 27 fps without (frame counter over DevTools); RetroArch holds 60.

**Landscape only.** `screen_orientation = "1"` in RetroArch's config (copy in the media
mount's `emulation/_retroarch-android/tablet-final/`): RetroArch asks Android for landscape
(`setRequestedOrientation(0)`), so a game never runs upright with the "rotate device" overlay
card, however the tablet is held. The tablet's natural orientation is portrait (rotation 0);
the Dayside app itself still follows auto-rotate.

**Controllers.** RetroArch's own profile folder is private, so it reads libretro's Android
profiles from `/sdcard/RetroArch/autoconfig/android/`
(`joypad_autoconfig_dir = "/storage/emulated/0/RetroArch/autoconfig"`). The paired 8BitDo
reports itself as "8Bitdo SN30 Pro", matched by `8Bitdo_Pro_SN30_BT.cfg`. Copies are in
`tablet-final/autoconfig/`.

**Rebuilding from scratch:** `media/emulation/_retroarch-android/tablet-final/` holds the
working `config/`, `playlists/`, `retroarch.cfg`, `shaders_glsl/` and `shaders_dayside/`,
as they were on the tablet. Push them back to the same paths after installing ra32 and
downloading the cores.

## Dayside app

The device file `tablet.yml` (in the household Android folder,
`$DAYSIDE_BASE_PATH/data/household/android/`) is the tablet's native runtime config: a
managed tablet with a LAN control API (`control: { port: 8780, lifelinePort: 8781 }`,
token-checked) so home can manage and update it with no cable. Its HOME is the native home
(`native-home`): a locked screen with the time, the date and one status line. The kiosk
window (`webview-host`) opens over it for a cast and loads the household screen page,
whose ordinary web config is `household/screens/tablet.yml`. Build with
`./gradlew :shell:assembleTabletDebug` as in `__docs/reference/android/phone.md`. The
backend reaches it once `tablet` is listed in the household devices file with
`content_control.provider: dayside-android` like the other managed Android screens. The
control address and token are the `tablet` entry of the private file
(`DAYSIDE_ANDROID_PRIVATE`).

The device was `gametab` (package `dev.daysidestation.dayside.gametab`) until
2026-12-09. The package changed with the name, so ownership was moved: the old app was
released, the new one made owner, and the old one uninstalled.

### Device owner

The build lists `device-owner`, and the app is device owner of the tablet without being a
kiosk. The capability is described in
`__docs/reference/android/README.md`, "`device-owner`".

**What it does.** As owner, `native-home` makes the native home the persistent preferred
HOME (Home and boot land there) and, from build 38 (`home.lock: true`), locks it: lock task
on the home, the status bar and the keyguard off, no safe boot, no second user, and
RetroArch hidden except during a game session. It never sets `no_debugging_features` or an
unknown-sources restriction, so adb and the lifeline stay usable. The Samsung launcher and
Settings stay installed and visible; releasing owner policy hands HOME back to the launcher
and undoes the lock. Being owner also means:

- Android keeps the app's owner service bound, which starts the app's background service
  (the one the push link already runs in).
- Settings shows the device as managed, and the app cannot be uninstalled or have its
  admin turned off from Settings until ownership is released.
- An update must keep the same signing key, as every update already does.
- The household page's `dayside.reboot()` (page bridge, trusted origin only) reboots the
  tablet once it is owner; before, it answered `false`. Nothing else here reboots it.

**Set.** The tablet must have no account (it has none) and one user. The package is
`dev.daysidestation.dayside.tablet`:

```bash
adb -s <serial> shell dpm set-device-owner \
  dev.daysidestation.dayside.tablet/dev.daysidestation.dayside.cap.lockdown.shell.DaysideAdminReceiver
# Success: "Success: Device owner set to package ..." and "Active admin set to component ...".
```

The receiver's class name says `lockdown` on purpose: it is the name the kiosks were
provisioned with, and it is never renamed. `dpm` refuses with "there are already some
accounts on the device" or "several users" when the tablet is not in that state.

**Check.**

```bash
adb -s <serial> shell dumpsys device_policy | grep -A3 "Device Owner"
```

**Release owner policy (no cable).** Reversible, and ownership stays:

```bash
node cli/dayside-device.mjs tablet owner release   # HOME goes back to the Samsung launcher
node cli/dayside-device.mjs tablet owner           # ownerHold says why it is held
node cli/dayside-device.mjs tablet owner resume    # the native home is HOME again
```

With the payload down, the lifeline's `POST /owner/release` does the same from the shell
(`node cli/dayside-device.mjs tablet lifeline owner-release`). The shell also does it by
itself after 5 starts in a row that never stayed up 120 s (the crash-loop guard: the
lifeline's `/status` shows `crashGuard`, and the shell log has a `CRASHLOOP` line). The
hold stays until `owner resume`.

**Fallback Wi-Fi.** One more network the tablet joins by itself when home's is gone (a
parent's hotspot). The password is read from a file, never typed on the command line,
and the app neither stores nor logs it:

```bash
node cli/dayside-device.mjs tablet owner wifi "<ssid>" --psk-file <path>
```

**Release ownership.** The way out is adb. The receiver is
guarded by `android.permission.DUMP`, which only adb's shell user and the system hold:

```bash
adb -s <serial> shell am broadcast -a dev.daysidestation.dayside.action.RELEASE_DEVICE_OWNER \
  -n dev.daysidestation.dayside.tablet/dev.daysidestation.dayside.cap.deviceowner.shell.ReleaseOwnerReceiver
# Broadcast completed: result=-1, data="released: ..."   (1: not device owner, 2: failed)
adb -s <serial> logcat -d -s Dayside-Owner
```

After a release the app is neither owner nor an active admin; set it again with the
command above. `dpm remove-active-admin` does not work for this (Android allows it only
for test-only apps).

### The lock screen (build 38)

The native home is the tablet's lock screen. As owner it keeps Android's keyguard disabled
whenever it is HOME, and no release brings it back, so a sleep and wake goes straight to the
home. (`locksettings set-disabled true`, run once on 2026-12-09, does the same from the
system side; keep it.) The home's corner icon turns the screen off. To turn it on: the power
button, or home's screen power (`POST /screen {on:true}`, which the phone's device rail and
the admin console use). The hardware volume keys do nothing on the home; volume from home or
the phone still works.

### Household USB keys

A flash drive carrying a signed file, `DAYSIDE.KEY`, opens the same household chooser as the
parent code. The file is bound to one drive (vendor ID, product ID and serial number), so a
copy on another drive is refused. A Yubico key is only noticed and logged; it unlocks nothing.

Use a FAT32 drive that reports a USB serial number. The tablet needs a build whose shell reads
the file and whose payload verifies it, and `usbKey.publicKey` set in `tablet.yml`. After an
update, check `tablet get /payload` for the active payload, then plug the drive in and look
for `household certificate verified` under `USBKEY` in the shell log. A refusal names its
reason: `no-file`, `no-permission`, `signature`, `mismatch`, `revoked` or `expired`.

A drive issued before 2026-12-15 carries the file under its earlier name, `DAYLIGHT.KEY`.
Current builds do not look for that name: issue the drive again.

#### What is kept where

| Item | Location |
| --- | --- |
| Household signing key (P-256 PEM, stored as Base64) | A secret in the household's Infisical project. The app never needs it. |
| Matching public key | `usbKey.publicKey` in the household's `tablet.yml` |
| Issued and revoked key IDs | `usb-keys.json` beside `tablet.yml` |
| Signed file | `DAYSIDE.KEY` at the root of the drive |
| Android's pairing with the drive | The tablet's USB defaults. Pair again after a factory reset or on another tablet. |

Keep the signing key when rebuilding a tablet or replacing a drive. A new signing key means a
new public key on the tablet and a new file on every drive.

#### Issue a key

Read the drive's vendor ID, product ID and serial (macOS: `system_profiler SPUSBDataType`;
Linux: `lsusb -v`), then run this from `__platforms/android`. Set `INFISICAL_PROJECT_ID`,
`USB_SIGNING_SECRET` and `USB_SIGNING_PATH` (the secret's name and folder), `ANDROID_CONFIG`
(the folder holding `tablet.yml`), and `USB_VOLUME`, `USB_VENDOR_ID`, `USB_PRODUCT_ID`,
`USB_SERIAL` and `USB_LABEL`. IDs may be decimal or `0x` hex.

```bash
(
  set -o pipefail
  umask 077
  scratch=$(mktemp -d)
  trap 'rm -rf "$scratch"' EXIT
  infisical secrets get "$USB_SIGNING_SECRET" --projectId "$INFISICAL_PROJECT_ID" \
    --env prod --path "$USB_SIGNING_PATH" --plain --silent \
    | openssl base64 -d -A > "$scratch/household.pem" || exit 1
  public_key=$(openssl pkey -in "$scratch/household.pem" -pubout -outform DER \
    | openssl base64 -A) || exit 1
  if ! grep -Fq "usbKey.publicKey: \"$public_key\"" "$ANDROID_CONFIG/tablet.yml"; then
    printf '%s\n' 'The signing key does not match the public key in tablet.yml.' >&2
    exit 1
  fi
  node cli/usb-key.mjs issue --registry "$ANDROID_CONFIG/usb-keys.json" \
    --signing-key "$scratch/household.pem" --volume "$USB_VOLUME" \
    --vendor "$USB_VENDOR_ID" --product "$USB_PRODUCT_ID" \
    --serial "$USB_SERIAL" --label "$USB_LABEL"
)
```

It writes `DAYSIDE.KEY` and prints the key ID. Issuing again for the same drive revokes its
earlier ID in the registry. `--expires DATE` is optional; without it the key does not expire.

#### Pair the drive with the tablet

1. `tablet owner release`. Android asks once which app handles a new drive, and lock task is
   expected to keep that dialog out.
2. Plug the drive in, choose Dayside, tick **Always** and confirm. To check, look for the
   drive's serial beside `dev.daysidestation.dayside.tablet` in
   `adb -s <serial> shell dumpsys usb`.
3. `tablet owner resume`. Run it before leaving the tablet, even if pairing was interrupted.
4. Plug the drive in again with the lock on: the household chooser opens.

#### Revoke a lost key

```bash
node cli/usb-key.mjs list --registry "$ANDROID_CONFIG/usb-keys.json"
node cli/usb-key.mjs revoke --registry "$ANDROID_CONFIG/usb-keys.json" --key-id <id>
# DAYSIDE_USB_TABLET_TOKEN: the tablet's control token, from the environment
node cli/usb-key.mjs sync --registry "$ANDROID_CONFIG/usb-keys.json" --tablet http://<tablet>:8780
```

A key is not revoked on the tablet until a `sync` succeeds. `--every-seconds 60` keeps trying
until the tablet is reachable. The tablet adds the IDs to its saved `usbKey.revoked` and
checks them offline.

#### The record of an unlock

A successful key unlock takes a front-camera photo and an eight-second audio clip, and the
chooser says so. The app needs `CAMERA` and `RECORD_AUDIO` granted for this; without them the
unlock still works and the missing part is skipped. Records stay in the app's private storage.
Those older than seven days are removed at the next unlock or review. `GET /home/key-evidence`
lists them, and `?id=<id>&media=photo` or `media=audio` downloads one. It answers loopback
only, so reach it through `adb forward` with the usual control token.

### Photo panels (build 39)

The locked home shows four photo panels under the clock, one per child, from the household's
saved queries `query:<name>-photos` (in `content/lists/queries/`). Which queries, and their
order, is `home.panels` in `tablet.yml`; change it there (or for a test, `POST /settings`)
with no rebuild. `GET /home` shows each panel's cached count and last error. The requests carry
`X-Dayside-Device: fleet:tablet`; an error of HTTP 401 or 403 means the backend did not
accept that device for `/api/v1/queue` or the Immich proxy.

From build 40 the panels sit in the four corners, and a failed fetch is tried again after
1, 2, 4, 8, then every 10 minutes for as long as it fails; each failure is in the log store
as `home.panel.failed` (`query`, `error`, `failures`, `retryInSec`). Build 39 tried again only
every 10 minutes and sent the same URL each time; on 2026-12-09 its first fetch met a 502
during a backend restart and the retry at 10 minutes got an answer within about 12 ms that
never reached the backend, and the panels stayed empty. `am force-stop` does nothing to this
app: Android refuses to force-stop a device owner ("Ignoring request to force stop protected
package").

Build 41 makes the panels a third of the short edge and sharp: each photo is Immich's
preview cut to the panel's exact square on the tablet (about 30 KB each, refreshed daily, on
Wi-Fi only). After installing 40, Samsung's launcher stayed in front, unlocked, until Home
was pressed; from 41 a new process with the lock on brings the home forward itself.

### A child's page (build 43)

A tap on a child's photo panel opens their page: today's school work and, when a player at the
piano offers one, a live chess game against them (no solo chess on the tablet since 2026-12-10). The panel names its child in `home.panels` as `<user id>=<query>`, for example
`a=a-photos,b=b-photos`; a panel without `<user id>=` stays view only. The page is the site's
`/tablet/kid/<user id>` (any browser shows it too, for a check). Back, or two idle minutes,
returns to the locked home.

### Parent code (build 42)

A long press on the padlock asks for the six-digit code from the parent's authenticator
(1Password). The secret is `placeholders.tablet_totp_secret` in the private tokens file
(base32), baked in as `home.parentTotp: "{tablet_totp_secret}"`; enrol it in 1Password from
an `otpauth://totp/Dayside:tablet?secret=<secret>&issuer=Dayside` QR. To rotate it, change
the placeholder and build again. `tablet get /home` shows `parentUnlock.configured` and any
lockout. "Who's there?" needs `GET /api/v1/household/roster` on the backend
(added with build 42); until home has it, the sheet says the faces have not arrived.

From build 48 the pad is a narrow card the keypad's width, its title centred, and the typed
digits show in six slots (the code changes every 30 s); telemetry still records no digit.
From build 50 the bottom-left key is Clear, and Close is a 64 dp circle in scale with the keys.

From build 44 the code goes straight to "Who's there?". From build 46 a child's face opens
their space with its timer running; the parent sets the time and hands over (see the
Android reference for the shelves and the State Gates capabilities `tablet.music`,
`tablet.stories` and `tablet.games.play`, and the approvals type `tablet.games`). An adult's
face opens the tablet
with the phone app's screens until Lock (the padlock on the home; on the other screens the
last item of the navigation rail, the player's top bar, or a reserved rail or bar), or
more than `home.parentSleepGraceSec` (90 s) asleep (build 45). Open, the home offers Switch
user: a child's session with no code again. During a child's session, End and lock ends it. Wi-Fi and the running session are on the phone
app's This device page (Devices, then the device icon). The tablet's device file lists
`widgets` for those screens.

The tablet's timing and shelves are settings in its device file, with these fallbacks:
`home.screenOffSec` 120 (the device owner sets the system screen timeout from it),
`home.parentSleepGraceSec` 90, `home.kidMinutes` 15, `home.kidStepMinutes` 5, and
`home.kidMusic` / `home.kidStories` (content ids; empty hides the shelf's items).

The padlock sits on the edge with the USB-C port (`home.keyEdge`, `bottom` by default, as the
device's edge held in portrait). Check it against the tablet once and set `home.keyEdge` if
the port is on another edge.

### The lock and sessions (build 38)

The first start of the lock waits for home: `POST /home/confirm` within 10 minutes
(`home.confirmWindowSec`), or the lock releases itself and sets the owner hold. Read the
state, confirm, and get out of it:

```bash
node cli/dayside-device.mjs tablet get /home              # lock.applied, lock.confirmed, lock.releasesAtMs
node cli/dayside-device.mjs tablet post /home/confirm     # once home can reach the tablet
node cli/dayside-device.mjs tablet owner release          # undo HOME and the lock (owner hold set)
node cli/dayside-device.mjs tablet owner resume           # apply them again
```

When the control API is down, the lifeline's `POST /owner/release` (and the crash-loop
guard after 5 quick deaths) releases lock task, the status bar, the keyguard and HOME; the
two user restrictions wait for the payload's release. With the lock on, the kiosk window
still opens for a cast (`POST /screen`, `/kiosk/foreground`, `/kiosk/load`) inside the lock,
loads only the household origin, and closes on Back or after 2 minutes idle
(`webview.backButton: close`, `webview.closeIdleSec: 120`), back to the locked home.

Sessions come from home (`POST /session`, `POST /session/end`, `GET /session`; see the
README, "`native-home`"). A game session needs the game downloaded in the Games tab first:
otherwise the start answers `409 game_not_on_device`. RetroArch runs with its kiosk keys
(`games.kioskMode: true`): no menu, and quitting returns to the home.

Downloaded games live on the SD card (`games.location: sdcard`, in the device file): the
app's own folder there, `Android/data/dev.daysidestation.dayside.tablet/files` on the card.
With the card out they fall back to internal storage, and the app logs why.

From build 47, `GET /home` also says `state` (`locked`, `open`, `session`), who it is
`open` for, the running `session` (`for`, `name`, `title`, `remainingMs`, `parentHere`) and
what is in `front` (the Dayside screen, or `notOurs`: `game_in_front` / `not_in_front`).
The admin console's Lock tile reads these. `POST /home/lock` (the console's **Lock now**)
closes a parent's open tablet as the padlock does and answers `{locked:true, was}`; there is
no remote unlock. `GET /debug/screenshot` captures whichever Dayside screen is in front,
and answers 409 `game_in_front` when RetroArch is.

### Grants (adb, once)

Some permissions can only be granted from adb: `pm grant` for development permissions and
`appops` for app ops. A device owner cannot grant these on Android 10, and an update over
the air cannot either. They were granted with the cable in on 2026-12-09, and they hold
across every later update of the same package. A permission only takes a grant when the
installed build declares it, which is why `tablet.yml` declares them under `permissions:`
before any code uses them.

```bash
P=dev.daysidestation.dayside.tablet
for p in WRITE_SECURE_SETTINGS READ_LOGS DUMP PACKAGE_USAGE_STATS CHANGE_CONFIGURATION SET_ANIMATION_SCALE; do
  adb -s <serial> shell pm grant $P android.permission.$p; done
for op in SYSTEM_ALERT_WINDOW GET_USAGE_STATS WRITE_SETTINGS REQUEST_INSTALL_PACKAGES \
          REQUEST_DELETE_PACKAGES RUN_IN_BACKGROUND RUN_ANY_IN_BACKGROUND; do
  adb -s <serial> shell appops set $P $op allow; done
adb -s <serial> shell dumpsys deviceidle whitelist +$P
```

`WRITE_SECURE_SETTINGS` lets the app later turn on its own accessibility service,
notification listener and other secure settings with no cable. Ordinary (normal)
permissions need no grant: a later shell update may add them.

### Updates over the air

The control API's `POST /update` downloads an APK, checks its sha256 and installs it.
Because the app is device owner, the install needs no tap on the tablet, and the answer is
`state: installing`.

```bash
# serve the APK on the LAN, then:
node cli/dayside-device.mjs tablet update http://<host>:<port>/tablet-<n>.apk <sha256>
node cli/dayside-device.mjs tablet status    # shellVersionCode is the new build
```

Checked 2026-12-09: build 35 → 36 installed in under 15 s with no tap. Raise
`shell.versionCode` in `tablet.yml` for every build.

When the payload is down, the lifeline installs the same way, with the same checks (the
sha256 is required there):

```bash
node cli/dayside-device.mjs tablet lifeline update http://<host>:<port>/tablet-<n>.apk <sha256>
```

The app is replaced at once, so this answer can be lost with the old process: read
`versionCode` from the lifeline's `/status` afterwards.

Wi-Fi adb (`adb tcpip 5555`, then `adb connect <address>:5555`) works until the tablet
restarts; it needs the cable to turn on again. The control API, updates and ownership do
not need it.

