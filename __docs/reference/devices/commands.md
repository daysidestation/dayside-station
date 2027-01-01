# Working a screen from a terminal

`dscli device` sees and works every screen through the station. It never contacts a device, so nobody needs to sign in
to one or know its address.

```sh
dscli device status                             # every device, with what is wrong
dscli device status den-tv                      # one: its page, sound, services and vitals
dscli device logs den-tv --lines 50
dscli device screenshot den-tv --out den.jpg    # never replaces a file
dscli device sound den-tv                       # does its sound still play? Makes no noise
dscli device equipment den-tv                   # what is attached to it, by the names given in Admin
dscli device hardware den-tv                    # the hardware it can see; without an id, every device
dscli device reload den-tv --allow-write
dscli device restart den-tv --allow-write
dscli device show-page den-tv --allow-write
dscli device volume den-tv 40 --allow-write
dscli device on den-tv --allow-write           # or off
dscli device controls den-tv                    # what the app that is on offers to have done
dscli device do den-tv next --allow-write       # one of those. --confirm for one that asks first
```

To look at any page on a real screen, load test it, watch it or move its state machines, see
[Remote control of our screens](../cli/remote-control.md).

`commands` in `status` lists what a device takes. A Linux terminal takes `logs`, `screenshot`, `sound`, `reload`,
`restart`, `show-page` (listed as `show`), and `page`, `touch`, `key`, `type` and `open`. An Android screen takes `reload`, `restart`, `show-page`,
`screenshot` and everything under [Working it as a person would](#working-it-as-a-person-would).
`equipment` comes from the station's last [hardware report](hardware-names.md), so it works for any device that sends one.
`volume`, `on` and `off` are not in that list: they use the controls set for the device in `hardware/devices.yml`.

`health` in `status` is what the device checks on itself. On a Linux terminal that is its page, its sound, each service
and timer in its package, and whatever the package's parts found, such as `tv-link` for the link to a television. See
[Linux devices](../../../__platforms/linux/README.md#add-a-feature) for how a part adds its own.

## Nobody's screen is restarted under them

`reload` and `restart` are refused with `in_use`, and say why, when any of these is true:

- the screen is making sound, or something is playing on it
- a document, a game or a picture is open on it, however long ago somebody last touched it. An app that is merely
  running does not count, and neither does what has ended
- somebody touched it in the last five minutes
- its page logged piano playing, keypad presses, playback or a workout in the last five minutes
- the station cannot tell

`--interrupt` does it anyway.

## Working it as a person would

```sh
dscli device page den-tablet                                # what it says, and what can be pressed
dscli device touch den-tablet "Play chess" --allow-write     # by its words
dscli device touch den-tablet --css '[data-square="e2"]' --allow-write
dscli device touch den-tablet --at 0.5,0.9 --hold 800 --allow-write
dscli device touch den-tablet --at 0.5,0.9 --to 0.5,0.2 --allow-write   # a swipe
dscli device key den-tablet back --allow-write
dscli device type den-tablet "a few words" --allow-write
dscli device notes den-piano 60+64+67,72 --allow-write       # a chord, then a note
dscli device open den-tablet /tablet/kid/member --allow-write
dscli device screen den-tablet off --allow-write             # or on
dscli device hold den-tablet --minutes 20 --allow-write      # keep its page up; --end ends it
dscli device reboot den-tablet --allow-write
```

- A touch is a finger on the glass as far as the app can tell, and a note is a key pressed at the piano. They reach the
  Dayside screen in front and nothing else: no other app, and none of Android's own settings or questions. A lock, a
  curfew and game time hold as they do for a person.
- Words name a control by its whole name first, then by its beginning, then by any part. When two fit equally well
  nothing is pressed and both are named. A control that is switched off or covered is not pressed either.
- `--at` is a place on the whole screen, so it also works on a native home, which has no page to read.
- These are refused with `in_use` like `reload`. After the first one goes through, the same operator keeps the controls
  while less than five minutes pass between two commands, because those touches now count as use themselves.
- On Android they need an app with `POST /debug/touch`. An older one answers `failed`. A Linux terminal has no `back` key,
  opens only addresses at or below its start page, and takes any single character as a key.

### Holding a page up

`device hold` keeps the page on an Android screen for a time: 10 minutes unless `--minutes` says otherwise, 60 at most.
The page does not close for being idle, the screen does not time out, and a home or lock screen that comes over it is
answered by bringing the page back. The station's own rules cannot turn the screen off meanwhile, such as the one that
keeps the piano's screen off while the piano is. A person still can: the power button works, and Back closes the page
and ends the hold. `device test` holds every screen it works and lets them go at the end.

### Test mode

`dscli device open ID PATH --test` opens a page that does not stop at the household's rules about games: school first,
the curfew, games switched off for a member, the exercise before a match, and game time. No minutes are counted in it.

Nobody at the screen can turn it on. No button, setting or address does: the station sets it inside the page through the
route only the operator key reaches ([`testMode.js`](../../../frontend/src/lib/testMode.js)). It ends when another page
opens or this one loads again, and after fifteen minutes at the latest. The page logs `test-mode.on`. It changes no record: school
stays as it was. What is then played is real, so a game played to its end counts on the board-game day.

### Testing on the real devices

`dscli device test FILE --allow-write` runs a file of [`tests/devices`](../../../tests/devices) on real devices, prints each step,
and answers with all of them. What fails leaves pictures of every screen in `--out`. `--set` gives the names of people and
devices, which do not belong in the file.

| File | Does |
|---|---|
| `call-tablet.mjs` | Calls the tablet from a browser on this computer, measures the sound that arrives from each end, mutes and leaves by touch |
| `chess-tablet-piano.mjs` | Plays an opening between a tablet, by touch, and a piano, by chord |

The browser has a made-up camera and a microphone that beeps. It is signed in with the token in `DSCLI_TOKEN_FILE`. A test
does things in the real household: what a member plays is their play. Each file says what it leaves behind.

## What an answer means

| Answer | Means |
|---|---|
| done | The device did it. After `reload` and `restart`, its page works again |
| `failed` | It tried and says why |
| `no_answer` | Nothing came back. It may have happened. A command is given once and never again by itself |
| `offline` | The device is not in touch now, so nothing was sent |
| `unsupported` | This device does not take that command |

The station logs who asked, for what and how it ended, as `device.command.answered` and `device.command.refused`.

## Sending a game

A game goes to a screen as a load, not as a command of this page:

```
GET /api/v1/device/<device>/load?display=<game id>&player=<member id>&start=<resume|new>
```

On a device with two screens it goes to [the screen the send means](screen-pairs.md#which-screen-a-send-means), and the
questions below are about that one.

`player` may be left out (then it is the sender) or be `nobody`. Both `player` and `start` are read only for a game.
The sender is the signed-in member on a device of their own ([who is asking](../gaming/arcade-game-sessions.md#who-is-asking)),
never a field of the address. Without `player`, a shared screen, a script and Home Assistant send a game for nobody.

Whose game may be named depends on who is known. Somebody signed in, also on a shared screen, may name only a player
[they may start for](../iam/README.md#starting-a-game-for-someone-else), in every access mode. When nobody is signed in,
a request from home may name any member until the access rules are enforced: a parent must not be kept out for not being
signed in. The save then says that nobody is known to have started it, and the player's own last save stays a point to go
back to. Elsewhere, and under Enforce, a request from nobody known may name nobody. The play hours bind it like a child's.

The station asks in this order, and switches nothing on until all of them say yes:

| Question | Refusal |
|---|---|
| Is a game on its way there for somebody else? | 409 `GAME_OPENING`; the first one goes on |
| Does the screen run it? By what the screen says now or, when it is off, said last | 422 `UNSUPPORTED`; 422 `CONTENT_NOT_FOUND` for a game the household does not have |
| May this person open that player's game? | 400 `PLAYER_UNKNOWN` or `BAD_START`; 409 `PLAYER_NOT_YOURS` or `GAME_OWNED` |
| May play start there now? | 409, with the code of [the start check](../gaming/arcade-game-sessions.md#before-a-game-starts) |

Only games the web library has are sent, to screens that run them in their page. With parental supervision on, the last
question asks it about the screen that will show the game; its refusal is a 409 `SUPERVISION_…` too.

Until the screen shows the game, or says that it did not start, another person cannot send one there: neither is
replaced without a word. The same person may, and the newest is the one that opens. Two sends are one only when the
sender, the player and the start are the same.

The yes is kept as a [grant](../gaming/emulator-progress.md#games-sent-to-a-screen) for the page that will show the
game. The screen is told the game and nothing else, as a `display` command or in its page address.

- A screen gets 15 seconds to answer when it opens a game, or has one to save first. Other loads get 4.
- When it refuses with a code, the load ends there with that code. Its page address is not loaded.
- The game has started when the screen reports it, also on its start card. A game that did not start is said at once,
  [in words](../gaming/arcade-game-sessions.md#the-two-surfaces). After 15 seconds without either, the sender hears
  "Still starting" (`playback`, `running`, with those words as `detail`). After 90 seconds without either, the start has timed out.
- The grant is taken back when the game cannot have opened: a refusal, a screen that was not reached, a start that the
  screen says failed. After `CORE_FAILED` it stays, because the screen offers to try again. After a load that nobody answered it stays, because the game may be open and has to save.

## The key

A screenshot and a log are not for everyone on the home network, so commands need a signed-in administrator or the
`device-operator` [service key](../iam/background-services.md). Put it on your computer once:

1. On the server: `node tools/cli/service-key.cli.mjs issue device-operator --out NEW_FILE`
2. Move the file to `~/.config/dayside/keys/device-operator.key`, readable only by you, or name it in `DSCLI_KEY_FILE`.
3. Set `DSCLI_BACKEND_URL` to the station's `https` address. The key is never sent over plain `http`, except to the
   computer itself.

## How it works

A paired terminal calls `POST /api/v1/device/station/report` with its [station session](../iam/shared-screens.md), as a
bearer. The call carries a [report](registry.md#the-report-format) and the results of earlier commands. The station
holds it for up to 25 seconds and answers as soon as there is a command. So a terminal has no open port, and a page on
it, which has only the cookie, cannot speak for it.

`POST /api/v1/fleet/:id/commands` gives the command and waits for the result.
[DeviceCommandService](../../../__backend/src/3_applications/devices/services/DeviceCommandService.mjs) decides, and
[DeviceReportService](../../../__backend/src/3_applications/devices/services/DeviceReportService.mjs) carries it. Reports
are kept in memory: after a server restart each terminal reports again within a minute.
