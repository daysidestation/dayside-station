# Live chess: piano vs tablet

Two children play one game of chess: one at the piano (moves by chord, as in Piano Chess) and
one on the kids' tablet (moves by touch, or a game pad). The server holds the game; both
screens follow it.

## Rules

- **The piano offers, the tablet joins.** The Games picker has *Chess with a friend*
  (`chess-live`) beside *Piano Chess* (against the computer, unchanged). There is no chess on
  the tablet without an offer from the piano: no solo play.
- **What it counts toward:** game time (the game budget) and the match gate (the board-game
  day), never the chess ladder, the chess archive or the resume slot.
- **Colours:** the piano child plays White in the first game of a pair; each rematch within the
  hour swaps.
- **No move clock.** A screen beats presence every 10 s; a seat quiet for 30 s shows as
  *stepped away*. After 2 minutes away the one still there may **End game** (no winner).
  Either child may resign or leave at any time. The server ends an offer nobody joins and a
  game nobody returns to after 10 minutes.

## Joining on the tablet

The locked home's photo panel opens `/tablet/kid/<id>`. With an offer open from someone else,
the page shows *<name> wants to play chess* and **Join**, once the child's `piano.games`
entitlement (`GET /api/v1/entitlements?capabilityId=piano.games&...`) is granted: school first,
closed while the answer is unknown ("Can't check right now"). A refused Join says why (no game
time left; already started; try again). The game then has the page. Each presence beat also
tells the page window it is in use (`dayside.activity('command')`), so its two-minute idle close
waits for the game, but only while the child is there: on their own move, a tablet untouched
for 2 minutes stops beating, so the seat goes away, the piano may end the game, and the window
may close. Waiting on the partner needs no touch. A finished game put away with **Done** stays
put away on that tablet (`localStorage` `chess-live:put-away`).

## Server

`LiveChessService` (`__app_modules/games/chess/server/application/`), in memory, routes under
`/api/v1/piano-games/chess/live`:

| Route | Body | Does |
|---|---|---|
| `GET /` | | open, playing and just-ended games |
| `GET /:id` | | one game (404: the server does not have it) |
| `POST /` | `{host, deviceId}` or `{host, restore}` | offer (one per host), or re-host a lost game |
| `POST /:id/join` | `{player, deviceId}` | take the guest seat |
| `POST /:id/move` | `{by, ply, from, to, promotion?}` | one move; `ply` = moves the sender saw |
| `POST /:id/presence` | `{by}` | still here (meters the guest's time) |
| `POST /:id/resign` / `leave` / `end` | `{by}` | resign; leave (withdraws an offer); end once the partner is away 2 min |

A refusal is `409 {error, game}` with the board as it is (`not_your_turn`, `illegal_move`,
`stale_ply`, `not_open`, `own_game`, `out_of_time`, `partner_present`); a stranger is 403.
Every change goes out whole on the `chess-live` topic as `{event, game}`; a new subscriber is
sent the open and playing games (`event: 'replay'`). The screens also read `GET /` every 5 s.

Counting, at the end of a game:

- A result (checkmate, a draw, a resignation once both have moved) is recorded on the
  board-game day for both players (`gameId: 'chess'`, session id `live-…`).
- The tablet player's time is metered here against the piano game budget: a budget session
  opened on join (the tablet's device id), settled from presence beats, closed at the end.
  A join with no time left is refused; running out mid-game ends it (`out_of_time`), as the
  piano's own budget lock does. The piano player's time is the piano's own Games meter.

## Logs

Server: `chess.live.offered`, `restored`, `joined`, `moved`, `refused` (code), `away`, `back`,
`end-offered`, `ended` (reason, winner, plies), `swept`, `budget-failed`.
Screens: `chess.live.join`, `chess.live.move-sent`, `chess.live.move-refused`, `chess.live.refused`.

```
_msg:~"chess.live" AND _time:1h
```
