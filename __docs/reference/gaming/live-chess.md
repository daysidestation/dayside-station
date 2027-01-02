# Live chess

Two people play one game of chess: one at the piano (moves by chord, as in Piano Chess) and one on the kids' tablet or
in any browser (moves by touch, a mouse, keys or a game pad). Others can watch, in a browser or on a TV. The server
holds the game, and every screen follows it.

## Rules

- **The piano lets a visitor in.** Somebody from outside the household plays only after a yes at the piano. See
  [Visitors](#visitors).
- **One Chess, two kinds of opponent.** The Games picker has one Chess. Starting it opens the
  [lobby](#the-lobby-and-invitations), where the opponent is the computer or a person at another screen of the house.
  `chess-live` is that game's way of playing a person, opened by the lobby and never listed in a menu. Somebody outside
  the household joins from the friends page: *Let a visitor join* in the lobby opens the offer they join, and the piano
  lets them in with a yes. The other exception is
  [a call](#in-a-call).
- **What it counts toward:** the match gate (the board-game day) of each player who belongs to the household. Never game
  time, the chess ladder, the chess archive or the resume slot.
- **School work and the exercise still come first.** The child at the piano passes the school lock and the exercise
  before the match, as for Piano Chess.
- **Colours:** the piano player has White in the first game of a pair; each rematch within the hour swaps.
- **No move clock.** A screen beats presence every 10 s; a seat quiet for 30 s shows as *stepped away*. After 2 minutes
  away the one still there may **End game** (no winner). Either player may resign or leave at any time. The server ends
  an offer nobody joins, and a game with a player who stays away, after 10 minutes.

### The lobby and invitations

Two screens of the house play each other. The screens are the devices named in the piano config's `together.screens`
(for example the kiosk and the office); a screen is known to the station by its device id. Invitations are the
title-agnostic `together` service (`__app_modules/games/together`), at `/api/v1/piano-games/together`, with the
`game-together` topic. Chess is one title of it.

- **Lobby.** Chess opens *Who do you want to play?*, a list of choices, each with its key (C4, D4, … the piano menus'
  white keys, `bindNoteSlots` over `SELECTION_NOTES`) and also tappable: *Invite the office* (or the piano), then *Let a
  visitor join*, then *Play the computer*. *Let a visitor join* opens this game's offer for a [visitor](#visitors) (the
  card that waits for a friend) and sends no invitation to another screen. A screen that is off or cannot be reached is listed with *The office is off*, and choosing it says so.
  Playing the computer is Piano Chess exactly as it was. The lobby is `GET …/together/lobby`.
- **Invite.** `POST …/together/invitations`. The inviter's card says *Waiting for the office*, with *Cancel* and *Play the
  computer*. An invitation lasts 2 minutes (*The office didn't answer*, with *Ask again*). A screen has one out at a time.
  No game exists yet.
- **Someone is waiting.** On the invited screen the invitation takes the front of the screen within about a second, over
  whatever it shows, with the inviter's picture and name. **Play** is `C7` (MIDI 96) and **Not now** is `G6` (MIDI 91),
  the same on every screen. Each answers only as a solo tap: the key must be the only one down for the whole press and
  is decided when it is let go, so a chord is not an answer. The card takes no answer in its first 0.7 s. The piano keyboard is the only
  input: nothing reads `Enter` or `Escape`. While the invitation shows, C7 and G6 are kept from everything else on that
  screen (the game, the launcher, the note listeners): `maskAnswerKeys()` in `together/browser/keys.mjs`, counted per
  caller, and applied where each note stream is read (`useWebMidiBLE` on the kiosk, `useMidiSubscription` on the office).
  The answer itself reads the same stream unmasked (`usePianoAnswerKeys()` on the kiosk, the office widget's own feed).
  A player who is locked out of games (school) is shown the invitation without
  Play, and Not now tells the inviter they can't play right now (`report`).
- **Play** asks the station to start the game: `games.start` for chess is `LiveChessService.startTogether`, which seats
  both players at once (the inviter on white unless the invitation says otherwise, the invited player, or *Guest* with id
  `guest-<screen id>` where nobody is signed in, on the other). Both screens then open that game. The game is the one live
  game described here, with `kind: 'together'`. **Not now** tells the inviter *Not this time* and leaves the invited
  screen as it was. A title with no live game yet (checkers, Connect Four) blocks the invitation.
- **Both at once.** Two screens that invite each other for the same title are put in one game (the earlier invitation's
  inviter leads).
- **Play again** from a result of a person game goes back to the lobby, so the other screen is asked again.

Code: `together/server` (`InvitationService`, routes, runtime), the chess composition root's `createTogetherGames` (the
`games.start` port), and in the browser `together/browser` (`TogetherInvites` is mounted by the piano shell and by the
office screen; `useTogether`, `InviteLayer`, `useInviteAnswerKeys`, `togetherKeys`) with the lobby in `PianoChessGame/ChessLobby.jsx`.

### No game time with a friend

A game with a friend uses no game time, at the piano or anywhere else, and opens with none left. *Play the computer
instead*, on the card that waits for a friend, opens ordinary Piano Chess in its place: the clock starts there, and with
no time left the time-up screen shows. The exercise already played counts for that match. The button appears only for a
player who is offered Piano Chess. See [the game budget](../piano/games-budget-gate.md#a-game-with-a-friend).

### Visitors

A visitor is anybody who is not on the household's list (`GET /api/v1/household/roster`), whatever their id looks like.
That includes somebody signed in with an account from outside the household. The friends page makes ids that start with
`visitor-`, and such an id is always a visitor's. While the list cannot be read, everybody is a visitor. They
have no board-game day, and nobody in the family gets credit for their moves. A visitor can ask to join a game. They
never host one, neither a new game nor one that is handed back, so nothing is offered while the list cannot be read.

**Somebody at the piano says yes first.** A visitor who presses Play has no seat yet. Their page says *Asking <name>*,
with Cancel. The card at the piano that waits for a friend shows *<name> wants to play*, with **Yes** and **No**.

- **Yes** starts the game. **No** tells the visitor *Not this time* and leaves the offer open for somebody else. That
  visitor cannot ask for the same offer again.
- **A request goes away** when the visitor cancels or leaves the page, after 30 s of silence, and with the offer. A page
  that comes back from a longer silence says that the request ran out, and offers to ask again.
- **An offer waits for an answer:** while somebody is asking, it ends up to 30 s later than its 10 minutes.
- **One at a time.** The piano shows the first of at most four, and the others wait in order. The card takes no answer in
  its first 0.7 s, so a tap meant for what was there before says nothing.
- **A household member joins at once**, past whoever is asking. The visitors are told that the game has started, and can
  watch. Watching needs no yes.
- **A rematch needs no second yes.** *New game* at the piano, after a game that was played to a result, lets the same
  visitor straight back in, once. After a game that somebody left, or that ended because somebody stayed away, they ask
  again. They also ask again once the child has left Chess with a friend or
  their piano has been silent for 30 s, or when 10 minutes have passed since the game.
- **The card is answered by touch**, or with the keys of a keyboard on its buttons. Piano keys do nothing on it.

The server holds to this, whatever a page sends:

- **The piano's key.** The piano makes a secret key for its offer and keeps it until that offer or game is over, also
  when its app starts again. `answer` counts only with that key. An offer without a key, like the one a call makes, has
  nobody who can let a visitor in, so a visitor is refused.
- **The visitor's secret.** Their page makes one and sends it with the request. Only with it can the request be kept up
  or taken back, and only with it is the rematch open to them.
- No answer, message or log carries either of them.
- **One piano at a time.** While a child's offer or game with a visitor is open at one piano, a second one is refused
  with `409 open_elsewhere`. Once the first has been silent for 30 s, the second one takes its place. An offer without a
  key gives way to one with a key at once.
- **After a restart** the server has forgotten offers, requests, secrets and rematches. What lasts is its own signing
  secret, in its configuration, with which it seals the id of every game offered with a key. So only the piano that has
  the key can hand back a game with a visitor, and nobody can work out an id that fits a key of their own.

Every seat in a game carries `visitor`, `true` or `false`. A request may send it, and it decides nothing. The server
refuses these with `400 invalid_visitor`:

- `visitor: true` with the id of a household member, so nobody can play as a child by mistake;
- a `visitor` that is not `true` or `false`;
- a visitor as the host of an offer or of a game that is handed back.

**Seats are names, not proof.** Screens at home never sign in, so the server cannot tell who sends a household id. A
seat is an id, a request says in `by` or `player` whose seat it acts for, and anybody at home can read the ids. So at
home a browser that sends its own requests can act for another player: move, resign or leave in their seat, or join
under a household member's id, **without a yes at the piano**. It can also offer a game in a child's name while that
child has none open, and seat somebody in it. The pages never do any of this.

What the child's own piano then shows depends on that game:

- between two household ids, it is handed the game and shows it as the child's own;
- with a visitor, or an offer made with another key, it says that the game is open on another screen, until the sender of
  those requests has been silent for 30 s;
- an offer without a key, which nobody has joined, gives way to the piano's own.

**The school lock covers a seat with a household id, and only the pages ask for it.** A child whose school work is not
done and who is not signed in can give a name and ask as a visitor. Whoever is at the piano decides, and may be a child.

## The friends page

`/chess/friends`, *Chess* in the app launcher, works in any browser at home without signing in.

- **The list** shows the offers first, then the games under way. **Play** joins an offer, and **Watch** opens a game
  without joining it.
- **`/chess/friends/<game id>`** is one game: to play for its two players, to watch for everybody else. Opening or
  reloading the address never joins a game; only a press does.
- **Who plays** is the person signed in. Somebody who is not signed in gives a name and plays as a visitor, and that
  browser tab keeps their seat through a reload. A visitor [asks the piano first](#visitors).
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

- **Seats.** Both are on the household's list; a caller who is not is told so. The instructor says who is at the screen.
  That child is the host and plays White first; the instructor joins as the guest. An offer the child already made at
  the piano is taken as it is. A child in a game with somebody else is left alone.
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
| `GET /` | | open, playing and just-ended games |
| `GET /:id` | | one game (404: the server does not have it) |
| `POST /` | `{host, deviceId, key?, rematch?: {id, key}}` or `{host, key?, restore}` | offer (one per host), also as the rematch of an ended game, or hand back a lost game |
| `POST /:id/join` | `{player: {id, name, visitor?, secret?}, deviceId}` | take the guest seat; a visitor asks for it, and the game stays `open` |
| `POST /:id/answer` | `{key, visitor, yes}` | the piano lets the visitor with that id in, or not |
| `POST /:id/move` | `{by, ply, from, to, promotion?}` | one move; `ply` = moves the sender saw |
| `POST /:id/presence` | `{by, secret?}` | still here, or still asking |
| `POST /:id/resign` / `leave` / `end` | `{by}`, and `secret?` for `leave` | resign; leave (withdraws an offer, or a visitor's request); end once the partner is away 2 min |
| `GET /:id/screens` | | every screen, and how this game stands on it: `opening`, `open`, `failed` or `null` |
| `POST /:id/screens` | `{screenId, replace?}` | show the game there; answers once it is admitted, before it is open |

A refusal about the board is `409 {error, game}` with the board as it is (`not_your_turn`, `illegal_move`, `stale_ply`,
`not_open`, `not_playing`, `own_game`, `partner_present`, `open_elsewhere`, and `not_a_player` for somebody without a
seat). About a visitor it is `409` too: `visitor_refused`, `too_many_asking` and `nobody_to_ask` for a join,
`not_the_piano` and `not_asking` for an answer, and `approval_required` for a game handed back without the key of its
offer. Showing a game is refused with `409 screen_busy`, `409 game_over` or `404 no_such_screen`.

An open game carries `asking`, the visitors asking now as `{id, name}` with the first one first, and `refused`, the ids
of those who got a no.

Every change goes out whole on the `chess-live` topic as `{event, game}`; a new subscriber is sent the open and playing
games (`event: 'replay'`). The screens also read `GET /` every 5 s.

**After a restart** the server has no games. The piano sees that its game is gone and hands it back with its moves, and
the server replays them through the rules under the same id. The players keep their seats, a visitor stays a visitor, and
the other screens follow without a reload. While the server does not take it, the piano keeps the board up and tries
again after 2, 4, 8 and 16 s and then every 30 s. It stops when the server says that it will never take that game. An
offer nobody had taken is made again under a new id.

**At the end of a game**, a result (checkmate, a draw, a resignation once both have moved) is recorded on the board-game
day of each household player (`gameId: 'chess'`, session id `live-…`).

## Logs

Server: `chess.live.offered`, `restored`, `asked`, `answered`, `stopped-asking`, `joined`, `moved`, `refused` (code),
`away`, `back`, `end-offered`, `ended` (reason, winner, plies), `swept`, `household-unreadable`; `chess.screen.opening`, `opened`, `not-opened`, `busy` (why), `unreadable`,
`load-failed`, `home`, `home-failed`, `left-alone`.
Screens: `chess.live.join`, `chess.live.move-sent`, `chess.live.move-refused`, `chess.live.refused`,
`chess.live.visitor-named`, `chess.live.lost`, `chess.live.restore`, `chess.live.restore-failed`, `chess.live.answer`, `chess.live.play-computer`, `chess.screen.asked`,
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
| A visitor's request, kept up and withdrawn | `browser/useAsking.js` |
| The piano's side | `__app_modules/learning/piano/browser/PianoChessGame/PianoLiveChess.jsx` |
| The school lock on both pages | `frontend/src/lib/pianoGamesAccess.js` |
| All three screens together, in real browsers | `tests/isolated/e2e/browser-platform/chess-friends.runtime.test.mjs` |
