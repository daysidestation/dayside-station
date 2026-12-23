# Shared screens

An enrolled screen can show household information and be used by whoever stands in
front of it. Nobody has to sign in.

**Status.** The server side works and is tested. Admin cannot enroll a screen yet, and
only the Android shell can present a screen's credential. This matters only when
[enforcement](README.md) is on, which is off by default.

## What a screen may open

Each area is a `room.view` grant on an app. With `activity.record` for the same app the
screen can also act there.

| Area | Shows | Also acts |
| --- | --- | --- |
| `home` | Weather, upcoming events, chores and reminders, the household roster | Runs configured scripts and the keypad |
| `media` | What can be played, artwork, lyrics, saved text | Records plays |
| `fitness` | Workouts, sessions, races, standings, the emergency lock | Runs and saves a workout, controls the fan and lights |
| Every screen | Its own state, profile pictures and icons | Its own volume |

The exact list is [`sharedScreen.mjs`](../../../__backend/src/3_applications/auth/sharedScreen.mjs).
A route that is not listed is refused.

Videos, artwork and photos also play for a screen with the `media` area. See
[playback rules](content-limits.md#playback-rules).

**Never listed:** money and wallets, health and weight, life history, messages,
administration, and other devices. A person signs in for those.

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
