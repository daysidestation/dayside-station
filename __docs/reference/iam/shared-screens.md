# Shared screens

An enrolled screen can show household information and be used by whoever stands in
front of it. Nobody has to sign in.

This matters only when [enforcement](README.md) is on, which is off by default. Until then
screens work with no pairing. Pair them anyway, before you turn it on: a pairing made
early proves the screen is at home, also when it does not come in over the house network. It keeps working on the day enforcement starts.
[Warning mode](warning-mode.md) then shows what each paired screen would lose.

## Pair screens you reach over ADB or SSH

This is how a [prepared build](../core/prepared-builds.md) is paired. Nobody has to touch these screens. List them once in a private file, outside the repository:

```yaml
server: [ssh, server.example, docker, exec, -u, node, dayside-station]  # run it as the account the server uses, or it cannot read the result
screens:
  den-tv: { adb: "192.0.2.4:5555", package: com.example.screen, areas: "media,home:use" }
  garage: { ssh: garage.example, areas: "fitness:use,media:use" }
```

The screen and service key commands write the same private credential store. Both refuse
to run as root when another user owns the data folder. Use the server account shown above.

Then run `node tools/cli/pair-screens.cli.mjs fleet.yml`. Name screens after the file to pair
only those. A screen that already works is skipped, so run it again after any install.

- Names are the device ids under Devices. `:use` lets people operate an area as well as see it. A room where people do things needs it: a gym screen with `fitness` alone shows workouts and cannot save one. A screen that plays videos needs `media:use`, which records what was played.
- Each screen makes its own private key and keeps it. Only the public half is read over ADB
  or SSH and registered with `tools/cli/screen-key.cli.mjs` on the server.
- An Android screen accepts only a pairing made for its own name. When its device file's `id` is
  not the household's name for it, set `station.screenId` in that file and build the app again.
- A paired screen's page must send its own name (`X-Dayside-Device: fleet:<name>`). A page that calls itself a browser
  is refused, even with the pairing's cookie. A browser-paired screen is named by its sign-in, a rendered screen by its
  served settings, and the piano page by `kioskStationName` when it runs inside our app as the configured tablet.
- A shared-room screen that shows the piano page needs `piano:use`, and `home:use` for that page's start and stop scripts. The page gets its own device settings from `/piano/display-config`; the whole device list stays closed to shared screens.
- A screen that was wiped keeps its areas. Leave `areas` out, or use `--again` to change them.
- Restart or reload the screen's page afterwards, so it loads as a paired screen.

This needs our Android app with an HTTPS start page, or the [Linux terminal](../../../__platforms/linux/terminal/README.md).
Install a version that has it first. A Mac app and Dayside Dispatch are [paired the same way](../core/prepared-builds.md#how-to-prepare-one). For any other browser, use the code below.

**An Android screen with ADB closed.** Install the app through its control API (`update`), then pair it the same way:

1. Turn on `debug.execEnabled` with `settings set`.
2. Run `exec am broadcast --user 0 -n <package>/dev.daysidestation.dayside.shell.PairControl -a dayside.station.OFFER`.
   It answers with the screen's public key.
3. On the server, run `screen-key.cli.mjs pair <screen> --key <key> --areas <areas>`. It answers with a household and a credential.
4. Send `dayside.station.ACCEPT` with `--es household <id> --es credential <id>`, then `dayside.station.CHECK`. Both say `paired`.
5. Run `settings reset debug.execEnabled`, and check that it is off. Do this even if a step failed.

Whoever can run a command on the server, and reach a screen this way, can pair it. That is
also true of everything else on both, so protect those two logins.

## Pair a screen with a code

Pair a screen at the HTTPS address it normally opens. The pairing belongs to that address:
a screen that moves to another one is paired again.

1. On the screen, open `/pair` at that address. It shows an eight-letter code.
   Add `?next=/screen/den` to go straight to a page once it is paired.
2. In **Admin > Household > Screens**, choose the screen, enter the code and pick what it
   may show. Leave out **People can use** for a screen that only displays.

The areas of a paired screen are changed there, or on the screen's page in
[Admin → Access](administration.md#the-access-view), which first says what the screen gains
and loses. Both use `POST /api/v1/admin/access/workloads/areas`, and the screen does not
need to be paired again.

With enforcement on, only the installation owner can pair, change or remove a screen, with
a passkey or authenticator sign-in from the last five minutes. Before that, anyone signed
in as an administrator can. Being on the house network is not enough. Read the list of
paired screens before you turn enforcement on. A code lasts ten minutes. The list holds
the TVs, tablets and computers under Devices, without phones and speakers.

| To | Do |
| --- | --- |
| Change what it shows | **Change**. The screen follows within a minute, with no new code. |
| Swap the hardware | **Change**, then **Pair a replacement**. The old one stops working. |
| Stop it | **Remove**. It stops at once and can be paired again. |

Select **Paired** to see how and when a screen was paired, where its private key is, its
last sign-in since the server started, and a button to unpair it. A screen paired before the
server recorded this says so. While enforcement is off, an unpaired screen keeps working.

Clearing the browser's site data also removes the pairing. Pair the screen again.

Someone can sign in on a paired screen. Until they sign out, the page is theirs: it opens
what their account may open and nothing by right of the screen. After that it is the
screen's again.

The browser makes a private key that cannot be copied out and asks with the public half.
Approval ties that key to the screen. The page then signs a fresh challenge each minute for
a five-minute session, held in a cookie the page cannot read. A paired page signs in before
it loads anything else, and reloads itself if the station was down when it started. See
[`stationSession.js`](../../../frontend/src/modules/Station/stationSession.js).

A session carries a seal made with the station's signing secret, so restarting the server
signs no screen out. It ends after five minutes, and at once when the screen's areas change
or its pairing is removed.

The server logs what happens to a screen. No line holds a code or a key.

| Event | When |
| --- | --- |
| `access.station.code_shown` | A screen asked for a pairing code |
| `access.credential.paired`, `.changed`, `.revoked` | An administrator paired, changed or removed a screen in Admin |
| `access.station.signed_in` | A screen's first sign-in since the server started, with its name, how it was paired and the kind of screen. A screen paired with `pair-screens` first shows up here |
| `access.station.refused` | A screen could not sign in. `reason` is `removed`, `unknown` or `proof` (a different key). Logged once until it signs in again |
| `access.station.change_failed` | A change in Admin did not go through |

The Android shell keeps its own [one-time claim](devices.md). Changing its areas means
claiming again.

## Repeated activity refusals

A 403 on a [device activity read](../devices/device-snapshot.md#access) stops that
screen’s poll for the current viewer. To check a rollout, count GET responses
with status 403 on `/api/v1/device/:deviceId/activities` in equal time windows.
Count repeats for the same client header and target separately from first
attempts. The HTTP logger records every error but samples successes, so the
fraction of log entries with status 403 cannot give a refusal rate.

The Android app does the same (`ScreenRemote.java`): it asks again when its sign-in changes,
or when the person comes back to that screen after a minute away. A phone whose own report is
refused posts no more until its credential changes or the app restarts (`PlayInbox.java`). Both
act only on the station's own 403. A page from a proxy in between is tried again.

Check `context.build` on the sampled `fleet.activity-stopped` events. A browser
can share a client header across tabs with different builds. Report mixed
versions and unmatched requests separately. If no viewer used the new build,
there is no live result yet. Keep headers and target IDs out of the report.

## What a screen may open

Each area is a `room.view` grant on an app. With `activity.record` for the same app the
screen can also act there.

| Area | Shows | Also acts |
| --- | --- | --- |
| `home` | Weather, upcoming events, chores and reminders, the household roster | Runs configured scripts and the keypad |
| `media` | What can be played, artwork, lyrics, saved text | Records plays |
| `fitness` | Workouts, sessions, races, standings, the emergency lock | Runs and saves a workout, controls the fan and lights |
| `piano` | Lessons, songs, games, each player's progress | Saves practice, recordings and games; stores and names recordings of the room, but cannot delete one; asks a parent for more time |
| `school` | Lessons, books, each learner's work and report | Does and saves school work, prints |
| `emulator` | Console games, playing one without saving, the screen's controllers, what a tablet installs to play them | Loads and saves a player's progress, counts play time, runs the game's lights, pairs controllers |
| `party-games` | Which party games there are | Picks teams and hosts a game, so it also shows the host's secrets |
| Every screen | The layout that names it, its own state, profile pictures and icons | Its own volume, sound mix and power; reports what it is showing, a page that failed to start and its app's log |

For two displays that share playback, the list of screens says which display is
in charge. The access check for GET and HEAD on
`/api/v1/device/:deviceId/screens` uses `device.read`. An enrolled screen
may read its own address and listen to `device-screens:<its own device ID>`.
It cannot use that grant to read the other display's address or publish an
update. The server follows display power and activity to select the lead.
A person needs `device.read` on the requested screen to pass this check.
In Warn, these checks report what the policy would allow. Existing route
checks still apply.

Pairing is enough for a screen to report on itself. A household `deny` on `device.write` that
names the screen stops it.

A Linux terminal also reports on the computer it runs on, and takes [commands](../devices/commands.md) in the answer. The
terminal program sends that call with its session as a bearer. The same call from a page, which has only the cookie, is
refused.

The exact list is [`sharedScreen.mjs`](../../../__backend/src/3_applications/auth/sharedScreen.mjs).
A route that is not listed is refused.

Videos, artwork and photos also play for a screen with the `media` area. See
[playback rules](content-limits.md#playback-rules).

**Never listed:** private balances and bank statements, health and weight, life history, messages,
administration, and other devices. A person signs in for those.

At the piano and at school a child picks a name and nobody signs in, so anyone at that
screen can open any child's work there. The name must belong to an active member of this
household, or be `guest`. Program assignments, game settings, the school calendar, filed report
cards, teacher tools, and the wallet still need a person to sign in.

A school screen can open the chosen child's end-of-day debrief. It reads
approved Silver through `GET /earnings/rewards`. Under enforcement the bank and the old
`GET /school/status-board/coins` Gold read are closed to shared screens. Before it, a screen at home
reads the bank [like any other page there](api-contracts.md#weekly-rewards).
The wall board uses `GET /school/status-board/day` for lesson completion
without scores or teacher notes.

A piano or school screen usually needs `media` as well, for its videos and songs.
A play record that names a player can finish their piano lesson and pay coins, so it needs
`piano:use` too. A record without a name needs only `media:use`.

A screen reads a layout when its `websocket.guardrails.device` is that screen. The layout may
hold cards the screen cannot open. Those cards stay empty.

Saved games ask for more than a name: the player's fingerprint must have been read a short while
ago, and only screens under `identityScreens` can ask. The game's lights run only on screens
listed in `effects.yml`. See [Who may save](../gaming/emulator-progress.md).

Upcoming events come from the household calendar, so everyone in the room can read
their titles.

## How a request is checked

1. The screen presents its station session on the [station address](devices.md#display-calling-dayside).
2. The path must match a listed route, and the screen must hold the area's grants.
   Anything that acts must come from the screen's own page.
3. At the handler, the route that was selected must be in the list, and the grants are
   read again. A screen that was just revoked stops here.

A screen cannot name another device or household, and a request that also carries a
person's session or another credential is refused.

## Add a route

Add it to the area in `sharedScreen.mjs`. Ask whether a visitor in that room may see or
do it. Then run `npm run test:file -- tests/isolated/api/access/sharedScreen.test.mjs`,
which refuses personal and administrative permissions.
