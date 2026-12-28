# Dayside Showtime

Open `/showtime` on a phone. **Live** resumes a running show and lists screens. Tap **Host** beside a game to control the session already on that screen. **Shows** opens the existing Showrunner list. **Games** lists valid titles with a registered phone controller. Choose a title and a screen, then tap **Open on screen**. Finish team or buzzer setup on the audience screen. A busy screen asks for confirmation before replacement.

The game host reads `GET /api/v1/gaming/environments/party-games/profile?view=screens`. Only game hosts receive the list. Each entry contains the screen name, device ID, connection status and any current party game title and session ID. The ordinary device load endpoint checks permission to control the selected screen. The controller follows replacement sessions and refreshes on reconnect. Live sessions come from screen heartbeats and the show service. Returning to the tabs leaves playback running.

Keep `/showrunner` for direct access to a running show and `/party-games/host/:sessionId?back=show` for returning from a game to its show. Player, audience and verifier interfaces retain their own routes.

## Showrunner

Showrunner runs a live family event from an admin's phone. The phone page `/showrunner` lists the scenes of the
evening; a tap puts something on the piano tablet or the TV. Showrunner sends commands to apps the household already
has and plays nothing itself.

Three rules hold everywhere:

- Nothing changes on a screen without a tap. The one exception is the resting look, which goes up when an item ends.
- The page says "On" only after the screen has reported it. "Sent" means delivered, with no report to go by.
- Only people with the `shows.run` permission can use it: the household's owner and the roles `admin`, `parent` and
  `guardian` (`shared/contracts/rolePermissions.mjs`). Every route needs a signed-in person. Being on the home network, or holding a device credential, is not enough.

Code: `__app_modules/household/showrunner/`.

## Files

Under the household's `showrunner/`:

| File | Contents |
|---|---|
| `shows/<id>.yml` | One show, written by hand. The id is letters, digits, `-` and `_`. |
| `state.yml` | Where the open show is. The server writes it after a command has worked. |

A show is read again each time the page asks, so an edit appears within a few seconds and needs no restart.

## A show

```yaml
title: Winter evening
date: 2026-12-24
title_card: "art:winter-title"
background: "art:winter-village"
rooms:
  piano: { label: Piano, device: piano-tablet, kind: piano }
  hall:  { label: Hall, device: hall-tv, kind: screen, rest: "art:winter-with-music" }
scenes:
  - { id: welcome, title: Welcome, type: ambient, rooms: [piano, hall], sound: hall, look: "art:winter-with-music" }
  - id: concert
    title: Concert
    type: performers
    room: piano
    performers:
      - { person: test-learner, piece: Jingle Bells, content: "files:docs/sheet-music/beginner/jingle-bells.musicxml" }
      - { person: test-parent, piece: A poem }
  - { id: karaoke, title: Karaoke, type: board, room: piano, source: "plex:1234", player: karaoke }
  - { id: dinner, title: Dinner, type: ambient, room: hall, look: "art:dinner" }
  - { id: games, title: Party games, type: game, room: hall, open: "party-games/charades:fhe" }
  - { id: film, title: The film, type: feature, room: hall, content: "plex:5678", after: "art:late-evening" }
  - { id: present, title: Open one present, type: ambient, room: hall, note: Everyone opens one present }
```

`title_card` and `background` are the show's own pictures (both optional), named as art presets. The title card opens the
show. The background is up between items, on the piano tablet and on every TV without a `rest` of its own. A preset for a
painted card has a collection of one picture and `defaultViewMode: bare-cover`, `fillSingles: false`, `placard: false`
and `advance: hold`; its `music` plays in every room, the piano room included. `art:black` is a black screen that every home has.

Rooms: `device` is a household device id. `kind` is `piano` for the piano tablet or `screen` for a TV. `rest` is the
look a TV goes back to; without one it is the show's background, or else the TV's own home view. The piano tablet shows
the background too, or else its own resting card.

A scene names its `room`. An `ambient` scene may use several at once: `rooms: [piano, hall]`, with `sound: hall` for the
one that plays the music (the first one when left out). The others show the picture without sound. The strip of scenes
and the Start button name every room, and the page marks a next scene that moves somewhere else. "Change room" starts or
moves a scene in another room that can do it, without touching the file; that choice lasts until the show is opened afresh.

| Scene type | Room | Fields | On the page |
|---|---|---|---|
| `performers` | piano | `performers`: `person` (a user id), `piece`, `content` (a score) | Announce, Open music, Applause for each. Without `content`, Background stands in place of Open music |
| `board` | either | `source`: any container the catalog lists (a season, album, playlist) | A tile per item, sorted by title |
| `ambient` | any, or several | `look` (optional) | Show, pause and play the music, volume |
| `game` | screen | `open`: what the TV's `?open=` address takes | Start, Host controls, a remote's buttons, End game |
| `feature` | screen | `content`, `after` (optional): the look for when it is over | Play, pause and play, Stop |

Every live scene with a room also has Title card, Background and Black screen at the bottom of the page. Background is always the show's
own, also in a scene that rests on another look.

Any scene may have a `note` for the person running the show. An `ambient` scene with neither look nor room is a note on
its own.

On a piano room a board opens each item in the karaoke player, on the profile of the person holding the phone.
The tablet's own karaoke and speaker rules still apply. When karaoke is closed, the tablet asks that person's phone,
and the page says to approve there and tap the song again.

Anything that cannot work is a problem with a sentence: a person who has no profile, music that is not there, a room
that is not set up. A bad trigger is off with its reason. A bad scene stays in the list. A file that is not YAML gives
one problem. Content that could not be checked in time is not a problem.

## Commands

A tap answers when its screen has settled, within 85 seconds even for a TV that has to turn on.

- The same tap id gets the first answer again, so a phone can safely ask twice.
- A second tap on the same thing joins the first, for 1.5 seconds after it worked too.
- One command at a time per room. A different tap waits, and a newer one takes its place.
- Stop, the title card, the black screen and a scene start do not wait their turn: they call off what is on its way. A TV that is being turned on takes
  one load at a time, so the next command to it goes out once the last load is over.
- Presses of the remote (the arrows, OK, Back) run one after another in the order they came. None is joined or dropped.
- A tap that waited is refused when the show has gone to another scene meanwhile.

Starting a scene puts its room at rest, then the room just left. An `ambient` scene with a `look` rests on that look: it
goes up with the scene start and counts as shown, and Stop goes back to it. Other scenes, and the room just left, rest on
the room's `rest`. If the new room does not answer, the show stays where it was. If the old room does not, the page says
so and the show goes on. A TV that is off is not woken
to be put at rest. A scene's other rooms follow the one with the sound; one that does not answer is named on the page.

End show, in the show menu, sends every room the show used back to its own menu and closes the show. Opening another show does the same.

**Piano tablet.** Each step is a `stage` command (see [the piano reference](../piano/README.md)). Before each one the
server holds the tablet's screen on for three hours. It gives the screen back when the show leaves the room, starts over
or makes way for another show.

**Music at the piano.** The title card, the background and an `ambient` look play their music from the tablet's speaker.
The background between two performers or two songs has none.

**TV.** While the show runs, the TV holds the show's picture underneath everything else
([a picture that stays](../core/screen-framework.md#a-picture-that-stays)). A look replaces it with a crossfade. A film or a
game opens above it, and when that ends, is stopped or loses the network the TV itself uncovers the picture. The TV's menu is not shown until the
show is over. A TV that is off is woken with the look. A look is on when
the TV has taken the command and reports it. A film starts from the beginning and is
on when the TV has taken it and reports it playing. A film the TV took without a report is sent. If the TV is still
starting when the time is up, the tap fails, and the film still becomes what is on if it comes on within five minutes and
nothing else was asked for. The same film tapped again waits until 3.5 seconds after the last load, because the TV drops
a repeat within three. A game is on
when the TV names it as the app it has open, and over once the TV has stopped naming it for six seconds. Nothing is sent to a TV that is in a call.

**Hosting a game.** When a party game that has phone host controls is under way, the TV names its session. The phone that
tapped Start game goes to the host controls by itself, with no code to scan. Any other phone running the show has a Host
controls button. "Back to the show" is at the top of that page. A game started at the TV still shows its QR code.

**When an item ends.** The server has to have seen it playing. Then the TV must say ended, stopped, ready, or
idle with nothing else on it for three seconds. A TV that is away, paused, loading, buffering or stalled has ended
nothing. The TV gets the scene's
`after` look, or the room's `rest`. The tablet goes back to its card by itself, and the server only notes it. If
somebody plays something else on the screen, Showrunner leaves it alone. The same goes for a
room the show leaves for a scene elsewhere: otherwise that room goes to its `rest` picture, without music, since the
sound is in the new scene's room. After a server restart nothing is sent until
the item is seen playing again.

## API

Under `/api/v1/showrunner`. The [contract](../../../__app_modules/household/showrunner/api.contract.yml) has every field.

| Route | Body |
|---|---|
| `GET /` | |
| `GET /live` | |
| `POST /open` | `showId`, `restart?` |
| `POST /end` | |
| `POST /scene` | `sceneId`, `rooms?`, `tapId` |
| `POST /trigger` | `sceneId`, `triggerId`, `tapId` |
| `POST /control` | `sceneId`, `action`, `value?`, `tapId` |

A command that a screen refused is a 200 with `ok: false`, a `code` and a `reason` for that person to read. The topic
`showrunner` carries `{ revision }` whenever something changed. The page then reads `/live`, and polls it as well.

With account permissions on, the routes also need `showrunner.read` and `showrunner.write`, which administrators and
owners have by default. Anyone else with `shows.run` needs a grant for both.
