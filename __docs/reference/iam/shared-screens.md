# Shared screens

An enrolled screen can show household information and be used by whoever stands in
front of it. Nobody has to sign in.

This matters only when [enforcement](README.md) is on, which is off by default. Until then
screens work with no pairing. Pair them anyway, before you turn it on: a pairing made
early opens nothing new, and keeps working on the day enforcement starts.
[Warning mode](warning-mode.md) then shows what each paired screen would lose.

## Pair a screen

Screens need their own web address, so that a screen's session never mixes with a
person's sign-in. Point one extra HTTPS name at the station and set it as `station_origin`
in the server's sign-in settings, for example `https://screens.example.com`. If the station's
`domains.yml` maps addresses to households, add this name there too, or it answers 404.

1. On the screen, open `/pair` at that address. It shows an eight-letter code.
   Add `?next=/screen/den` to go straight to a page once it is paired.
2. In **Admin > Household > Screens**, choose the screen, enter the code and pick what it
   may show. Leave out **People can use** for a screen that only displays.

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

Clearing the browser's site data also removes the pairing. Pair the screen again.

The browser makes a private key that cannot be copied out and asks with the public half.
Approval ties that key to the screen. The page then signs a fresh challenge each minute for
a five-minute session, held in a cookie the page cannot read. A paired page signs in before
it loads anything else, and reloads itself if the station was down when it started. See
[`stationSession.js`](../../../frontend/src/modules/Station/stationSession.js).

The Android shell keeps its own [one-time claim](devices.md). Changing its areas means
claiming again.

## What a screen may open

Each area is a `room.view` grant on an app. With `activity.record` for the same app the
screen can also act there.

| Area | Shows | Also acts |
| --- | --- | --- |
| `home` | Weather, upcoming events, chores and reminders, the household roster | Runs configured scripts and the keypad |
| `media` | What can be played, artwork, lyrics, saved text | Records plays |
| `fitness` | Workouts, sessions, races, standings, the emergency lock | Runs and saves a workout, controls the fan and lights |
| `piano` | Lessons, songs, games, each player's progress | Saves practice, recordings and games; asks a parent for more time |
| `school` | Lessons, books, each learner's work and report | Does and saves school work, prints |
| Every screen | The layout that names it, its own state, profile pictures and icons | Its own volume, sound mix and power; reports what it is showing and a page that failed to start |

Pairing is enough for a screen to report on itself. A household `deny` on `device.write` that
names the screen stops it.

The exact list is [`sharedScreen.mjs`](../../../__backend/src/3_applications/auth/sharedScreen.mjs).
A route that is not listed is refused.

Videos, artwork and photos also play for a screen with the `media` area. See
[playback rules](content-limits.md#playback-rules).

**Never listed:** money and wallets, health and weight, life history, messages,
administration, and other devices. A person signs in for those.

At the piano and at school a child picks a name and nobody signs in, so anyone at that
screen can open any child's work there. The name must belong to an active member of this
household, or be `guest`. Program assignments, game settings, the school calendar, filed report
cards, teacher tools and coin balances still need a person to sign in.

A piano or school screen usually needs `media` as well, for its videos and songs.

A screen reads a layout when its `websocket.guardrails.device` is that screen. The layout may
hold cards the screen cannot open. Those cards stay empty.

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
