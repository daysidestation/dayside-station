# Live chess

Two people play one game of chess: one at the piano (moves by chord, as in Piano Chess) and one on the kids' tablet or
in any browser (moves by touch, a mouse, keys or a game pad). Others can watch, in a browser or on a TV. The server
holds the game, and every screen follows it.

## Rules

- **The piano offers, the other player joins.** The Games picker has *Chess with a friend* (`chess-live`) beside *Piano
  Chess* (against the computer). Nobody can start a game away from the piano, and there is no solo play there. The one
  exception is [a call](#in-a-call).
- **What it counts toward:** the match gate (the board-game day) of each player who belongs to the household. Never game
  time, the chess ladder, the chess archive or the resume slot.
- **School work and the exercise still come first.** The child at the piano passes the school lock and the exercise
  before the match, as for Piano Chess.
- **Colours:** the piano player has White in the first game of a pair; each rematch within the hour swaps.
- **No move clock.** A screen beats presence every 10 s; a seat quiet for 30 s shows as *stepped away*. After 2 minutes
  away the one still there may **End game** (no winner). Either player may resign or leave at any time. The server ends
  an offer nobody joins, and a game with a player who stays away, after 10 minutes.

### A game can wait

The station can pause a game that is being played and bring it back. It does so for a
[gathering](../gathering/README.md) that opens something else. Chess's own pages and routes cannot: `pause`, `resume` and
`exportGame` are called inside the station, by `ChessActivity.mjs`.

- **While it is paused** nobody can move, resign or end it, and nobody counts as away. It waits until it is resumed,
  however long that is. Nothing is recorded for the pause, and no game time runs.
- **Leaving the board does nothing**, so a screen can open something else. Both players can come back to it.
- **Every screen keeps the board** and says *The game is paused*. So does a TV that shows the game. The tablet's page
  window stays open for it.
- **When it resumes**, both players have their full time to come back before they count as away.

### No game time with a friend

A game with a friend uses no game time, at the piano or anywhere else, and opens with none left. *Play the computer
instead*, on the card that waits for a friend, opens ordinary Piano Chess in its place: the clock starts there, and with
no time left the time-up screen shows. The exercise already played counts for that match. The button appears only for a
player who is offered Piano Chess. See [the game budget](../piano/games-budget-gate.md#a-game-with-a-friend).

### Visitors

A visitor plays without belonging to the household. Their id starts with `visitor-`, and an id that starts so is always
a visitor's. They have no school lock and no board-game day, and nobody in the family gets credit for their moves. A
visitor can join a game and cannot offer one.

Every seat in a game carries `visitor`, `true` or `false`. A request may send it. The server refuses these with
`400 invalid_visitor`:

- `visitor: true` with an id that does not start with `visitor-`, so nobody can play as a child by mistake;
- a `visitor` that is not `true` or `false`;
- a visitor as the host.

**Seats are names, not proof.** A seat is a household id or a visitor's id, a request says in `by` or `player` whose seat
it acts for, and anybody at home can read the ids in the list of games. So at home a browser can act for another player:
move, resign or leave in their seat, or sit down under a child's id. The pages never do. Nothing on the server stops a
request that does.

**The school lock covers a seat with a household id, and only the pages ask for it.** A child whose school work is not
done and who is not signed in can give a name and play as a visitor. Nothing at the piano asks who the visitor is.

## The friends page

`/chess/friends`, *Chess* in the app launcher, works in any browser at home without signing in.

- **The list** shows the offers first, then the games under way. **Play** joins an offer, and **Watch** opens a game
  without joining it.
- **Stay together**, beside Play, starts a [gathering](../gathering/README.md) with the one who waits, and the game in it.
  When it is over, both can go on with something else.
- **`/chess/friends/<game id>`** is one game: to play for its two players, to watch for everybody else. Opening or
  reloading the address never joins a game; only a press does.
- **Who plays** is the person signed in. Somebody who is not signed in gives a name and plays as a visitor, and that
  browser tab keeps their seat through a reload.
- **School comes first** for a signed-in child, by the same `piano.games` entitlement as on the tablet. While it is
  closed or cannot be read, the page gives the reason in place of Play and asks again every 15 s. A signed-in adult is
  known by the station's list of people, and plays. An account that may not read that list, and has no school day, is
  told that it can't play here. Visitors are never asked, watching
  is always open, and a child already in a game keeps it.
- **A game the station no longer has** keeps its last board for 2 minutes, because the piano hands a game back after a
  restart. Then the page says *This game is over*.

## On a screen

**Show on a screen**, at the top of a game's page, puts the board on a screen of the house for others to watch. It lists
every device with a screen. The screen opens `chess-watch/<game id>`, a board with both names, whose turn it is and the
last move in words. It has nothing to press, and it never joins, moves or beats presence.

- **Showing** means that the screen itself reports this game. A screen that was off can take a minute to open. After
  3 minutes the list says that it didn't open.
- **It asks before it replaces anything**: *This is in use. Replace it?* A screen is in use while something plays or is
  paused, something is loading, a reading session or an arcade game is on, or it is in a call. Anything that cannot be
  read counts as in use. A screen is free when its power is known to be off and nothing is loading, or when its page is
  connected, answers, and last said that it was at home or showing its usual art.
- **A call is never replaced.** The load is refused, also when the call begins while the screen opens.
- **One press at a time.** While one game is opening on a screen, a press for another game is told that it is in use.
- **The screen goes home** a minute after the game ends, if it still shows that game and is not in a call. This also
  holds after a restart of the station, for every screen that says it shows the game when it ends. A game that nobody
  hands back after a restart never ends there, so its screen says *This game is over* until somebody closes it.
- **What lies over the board goes with it.** Opening anything full screen closes the board first. A small picture in the
  corner does not, and it closes when the screen goes home.
- **The screen opens the board once.** When its page is loaded again it is at home, and somebody shows the game again
  from the game's page. A restart of the station alone loads nothing, so the board stays and follows the game.

A device with several screens is asked about by its main one.

## Joining on the tablet

The locked home's photo panel opens `/tablet/kid/<id>`. With an offer open from someone else, the page shows *<name>
wants to play chess* and **Join**, once the child's `piano.games` entitlement
(`GET /api/v1/entitlements?capabilityId=piano.games&...`) is granted: school first, closed while the answer is unknown
("Can't check right now"). A refused Join says why (already started; not there any more; try again). The game then has the
page. Each presence beat also tells the page window it is in use (`dayside.activity('command')`), so its two-minute idle
close waits for the game, but only while the child is there: on their own move, a tablet untouched for 2 minutes stops
beating, so the seat goes away, the piano may end the game, and the window may close. Waiting on the partner needs no
touch. A finished game put away with **Done** stays put away on that tablet (`localStorage` `chess-live:put-away`). A page
the operator opened in [test mode](../devices/commands.md#test-mode) may join without the entitlement.

## In a call

*Play chess* on Instruct's call page is the stage provider `games.chess` (`browser/stage.mjs`). The call carries
the game's id and nothing else; both ends read, move and beat through the routes below, so nobody leads the board.

- **Seats.** The instructor says who is at the screen. That child is the host and plays White first; the instructor
  joins as the guest. An offer the child already made at the piano is taken as it is. A child in a game with
  somebody else is left alone.
- **School first** is not asked: the instructor chose to play.
- **What it counts toward:** a result goes on the board-game day for both players.
- **Presence.** Each end beats while the item is open, hidden or not. An end that drops out of the call goes away
  after 30 s, as anywhere.
- **Closing the item, or the call, leaves the game on the server.** *Play chess* with the same child opens it again,
  until ten minutes with nobody there end it.

A child already playing on the tablet keeps their board when an instructor calls. The caller's picture, voice and the
Answer, Mute and Leave buttons sit at the partner's place (`browser/call/CallerSeat.jsx`), and nothing covers the
board. The tablet rings only with `visits: ask` or `drop-in` in its device file.

## Server

`LiveChessService` holds the games in memory. Routes under `/api/v1/piano-games/chess/live`:

| Route | Body | Does |
|---|---|---|
| `GET /` | | open, playing, paused and just-ended games |
| `GET /:id` | | one game (404: the server does not have it) |
| `POST /` | `{host, deviceId}` or `{host, restore}` | offer (one per host), or hand back a lost game |
| `POST /:id/join` | `{player: {id, name, visitor?}, deviceId}` | take the guest seat |
| `POST /:id/move` | `{by, ply, from, to, promotion?}` | one move; `ply` = moves the sender saw |
| `POST /:id/presence` | `{by}` | still here |
| `POST /:id/resign` / `leave` / `end` | `{by}` | resign; leave (withdraws an offer); end once the partner is away 2 min |
| `GET /:id/screens` | | every screen, and how this game stands on it: `opening`, `open`, `failed` or `null` |
| `POST /:id/screens` | `{screenId, replace?}` | show the game there; answers once it is admitted, before it is open |

A refusal about the board is `409 {error, game}` with the board as it is (`not_your_turn`, `illegal_move`, `stale_ply`,
`not_open`, `not_playing`, `own_game`, `partner_present`); a stranger is 403. Showing a game is refused with
`409 screen_busy`, `409 game_over` or `404 no_such_screen`.

Every change goes out whole on the `chess-live` topic as `{event, game}`; a new subscriber is sent the open, playing
and paused games (`event: 'replay'`). The screens also read `GET /` every 5 s.

**After a restart** the server has no games. The piano sees that its game is gone and hands it back with its moves, and
the server replays them through the rules under the same id. The players keep their seats, a visitor stays a visitor, and
the other screens follow without a reload. An offer nobody had taken is made again under a new id.
The piano hands back only a game that was being played. A paused one comes back, still paused, from what `exportGame`
gave.

**A game handed back that the server already has** is returned as it is. Anybody at home can read a game's moves and send
a request, so a request never changes a game that is there, and never pauses or resumes one.

Only a caller inside the station can replace such a game, and only with a list that has more moves and goes on from the
same ones, with the same players and colours. Every screen is then told. A list that says nothing of a pause leaves a
paused game paused. Otherwise the server keeps its own game, and logs `restore-refused` when the two disagree. A result
never changes. Whoever saves an export deletes it when the game ends, because an old copy can bring a finished game back
and credit it again.

**At the end of a game**, a result (checkmate, a draw, a resignation once both have moved) is recorded on the board-game
day of each household player (`gameId: 'chess'`, session id `live-…`).

## Logs

Server: `chess.live.offered`, `restored`, `restore-refused` (why), `joined`, `paused`, `resumed`, `moved`, `refused`
(code), `away`, `back`, `end-offered`, `ended` (reason, winner, plies), `swept`; `chess.screen.opening`, `opened`,
`not-opened`, `busy` (why), `unreadable`, `load-failed`, `home`, `home-failed`, `left-alone`.
Screens: `chess.live.join`, `chess.live.move-sent`, `chess.live.move-refused`, `chess.live.refused`,
`chess.live.visitor-named`, `chess.live.lost`, `chess.live.restore`, `chess.live.play-computer`, `chess.screen.asked`,
`chess.screen.refused`.

```
(_msg:~"chess.live" OR _msg:~"chess.screen") AND _time:1h
```

## Where it lives

| Piece | Entry point |
|---|---|
| The game, its rules and who may sit down | `__app_modules/games/chess/server/application/LiveChessService.mjs` |
| Showing a game on a screen | `server/application/ChessScreens.mjs`, over the house's own services in `server/adapters/devices/HouseScreens.mjs` |
| Routes | `server/api/liveChess.mjs` |
| The friends page and the watching view | `browser/friends/` (`FriendsPage.jsx`, `ChessWatch.jsx`) |
| The other player's board | `browser/ChessPartner.jsx` |
| The piano's side | `__app_modules/learning/piano/browser/PianoChessGame/PianoLiveChess.jsx` |
| Chess in a gathering | `browser/gathering/` (`GatheringChess.jsx`), `server/application/ChessActivity.mjs` |
| The school lock on both pages | `frontend/src/lib/pianoGamesAccess.js` |
| All three screens together, in real browsers | `tests/isolated/e2e/browser-platform/chess-friends.runtime.test.mjs` |
