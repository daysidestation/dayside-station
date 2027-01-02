# Piano Chess — the chrome

The board is the game. The **chrome** is everything around it: the rails, the read-outs, the
prompt, the settings. This document is the chrome's reason for existing, written as the questions
a player asks out loud while playing.

Mechanics — the engine, the config pair, the rung ladder, narrowing, the gesture vocabulary, the
game record — live in [piano-games.md](piano-games.md#piano-chess). This document does not repeat
them. It covers only what the screen shows and why.

## The rule the chrome is held to

Every element answers exactly one question, and a player can name the question. An element that
answers no question is removed; two elements answering the same question are merged. The failure
this rule exists to prevent is documented: a live session completed **zero moves in eight minutes**
while the player spelled correct chords, because nothing on screen said what had been heard, what
was in hand, or where it could go. Decoration is not the risk; leaving the question unanswered is.

## Who plays

| Player | Reads | Addresses squares by |
|--------|-------|----------------------|
| The reader | Notation, both clefs | Notes on a staff — a rank is a bass-clef pitch, a file a treble-clef pitch |
| The speller | Chord symbols | Chord quality and root — the rank is `m7`, the file is `A` |
| The operator | — | Not playing; sets the rung, the cue loudness, and checks whose game it is |

The reader and the speller are the same game with a different addressing vocabulary. The chrome is
identical for both; only the rim labels change.

### Chess with a friend

Chess has one Games tile. Starting it opens a lobby (computer, or invite another screen of the house). Against a person it opens `chess-live`, which plays somebody on the kids' tablet or at the other screen
or in any browser instead of the computer: the piano offers a game, the other player joins it, and the
server holds the board. It is this same screen (`PianoChessGame` with `live`, mounted
by `PianoLiveChess.jsx`): the same board, chords and rails, with the partner in the opponent slot,
**Resign** in place of New game, and no best move or takeback. While nobody has joined, a waiting
card offers **Play the computer instead**, which opens ordinary Chess with no second exercise, for a
player who is offered it. It is gated like Chess (`gateAs: 'chess'`) and counts toward the board-game
day (the server's receipt goes to the match gate), never game time, the ladder, the archive or the
resume slot. Not on the office launcher
(`officeHidden`). The rules, routes and counting are in
[live chess](../gaming/live-chess.md).

## The stories

### Before touching a key

1. **Whose game is this?** A kiosk has one screen and several children. The player needs to see
   that the game belongs to them, and that a sibling walking up cannot take it over mid-game.
2. **Whose turn, and which colour am I?** Asked once a move and answered without reading the
   position.
3. **How strong is the opponent right now?** The rung is a promise about how the game will feel;
   it must be visible without opening anything.
4. **Is my piano connected?** A dead cable and a wrong chord look identical from the player's
   chair. This is the first question when nothing happens.
5. **What chord names each square?** The board's rim carries the vocabulary. The player reads a
   root off one edge and a quality off the other.
6. **Did the map move?** When the chord map re-deals between turns, the player must be told once —
   loudly for a beat, then as a small reminder — or they will spell yesterday's square.

### While spelling a chord

7. **Did it hear the notes I am holding?** Answered by the keys themselves lighting, independent of
   whether those notes mean anything.
8. **What chord am I playing?** By name, spelled correctly for the key — `G♯ minor`, not a pile of
   letters that stack in no triad.
9. **What did I just play, in notation?** The reader cannot check a chord symbol against their
   hands. They check a staff. This is the same question as 8 in the other vocabulary, and both
   players benefit from seeing both.
10. **Is this chord going anywhere?** Three answers, and the player must be able to tell them
    apart: still too few notes; a real chord that no square carries; a chord that names a square.
11. **Which square does it name?** The named square lights. Nothing is committed while any key is
    down — the player is looking, not moving. The complete press is resolved only after release,
    so a triad played on the way to a seventh is never mistaken for the intended address.

### Picking a piece up

12. **How do I actually pick something up?** The double-play rule is not discoverable. It is
    stated in words, on screen, at the moment it applies — and because that instruction carries a
    deadline, the deadline is drawn with it: a rule beneath the sentence drains for exactly as long
    as the repeat will be heard. Without it the double is the one interaction that fails
    invisibly, since a player who repeats a chord too late gets no answer and no way to tell whether
    they were slow or misheard. The window is deliberately slack — two and a half seconds, enough
    to read the sentence asking for the repeat and then play it, because the logged failures were
    players pausing to read rather than players fumbling a fast repeat.
13. **Did I pick it up?** The answer a player can least do without. The square whose
    piece is in the air is marked unmistakably.
14. **What am I holding right now?** A standing question, not a momentary one. A player hunting for
    a destination spends a long time plucking through chords, experimenting, losing their place —
    and a mark on a distant square is not enough to keep "I am mid-move, holding my knight" in a
    child's head. The state rail carries a space reserved for this and used for nothing else: the
    piece itself, drawn large, with the square it came from. When nothing is held the space says
    so, so its emptiness is also an answer. Directly beneath it, in the same block, the way to put
    the piece back is spelled out — the escape must be legible in the exact place the player is
    looking when they feel stuck, not inferred from a gesture nobody taught them.
15. **Where can it go?** Every reachable square is marked.
16. **What chord gets it there?** Marked squares carry the chord that addresses them. Without this
    the player must read a root off one rim, a quality off the other, and intersect them mentally
    while holding a piece — which is precisely the load that produced zero moves.
17. **What happens if I play this one?** A ghost of the held piece previews the landing, so a
    capture is visible before it is committed.

### When nothing happens

18. **Why was that refused?** A refusal names its cause in a sentence and flashes the square. It
    never reveals a legal move — that would make refusal cheaper than asking.
19. **Why was that ignored?** Different from refused, and more dangerous: exploring an unreachable
    square while holding a piece *deliberately* gets no refusal, so the player must be able to see that
    the game heard them and simply had nowhere to put the piece. The read-out carries this.

### After a move

20. **What did I just do?** The last move stays outlined until the next one.
21. **Am I in check?** The only alarm on the board, and the only use of red.
22. **What has been taken?** Captured material, both sides, at a glance.

### Asking for help

23. **Which of my pieces can move at all?** Asked with a gesture at the keys, never volunteered.
24. **What is the best move?** The same, one gesture further. Both are counted.

### At the end

25. **How did that go?** Facts, not a score: moves played, hints asked for, best moves asked for.
26. **Again, or done.** The result card offers **New game** and, where the host can take the
    player back (`onDeactivate`), **Done**. Any octave also starts the next game.
27. **Why did it stop?** A draw names its rule in the headline — `Draw — stalemate`,
    `Draw — not enough pieces`, `Draw — 50-move rule`, `Draw — same position 3 times`
    (`chessOutcome.js`, shared with the rail prompt). Logged once per game as
    `chess.game.draw {gameId, reason, plies}`.

### Getting out of a game

28. **I want a new game, now.** Always answerable, from both inputs, and always with a confirm
    step. The left rail carries a **New game** button for the whole of a live game; at the keys,
    **six adjacent semitones** (`'newgame'` in `chordGestures.js`, a gesture card "New game · asks
    first") asks the same question. The sheet ("Start a new game?") is answered by its two
    buttons, or at the keys: six keys again confirms, an octave keeps playing (the octave is
    intercepted, so it neither cancels a selection nor arms a takeback behind the question).
    While the sheet is up a chord is never a move. Confirming files the game as
    `ended_by: resigned` (`chess.game.resigned {gameId, plies, source}`), which the server closes
    for good, then crosses the same boundary as every new game: under an armed match gate the
    screen forgets the session (`useChessAuthority.abandon`) and hands the boundary to the gate;
    otherwise the board restarts itself. A resigned game is not a win, loss or draw and does not
    count toward the ladder or the day's board-game count.

    Why: a child can reach a position that is not a draw by any rule and not a mate he can find (king,
    bishop and knight against a bare king). Leaving keeps the game resumable, so without this sheet
    the same game comes back on every launch.

### The operator's stories

29. **Change the difficulty, the cue loudness, or the addressing vocabulary** without leaving the
    game, in discrete tap targets, saved to the player's own layer.
30. **Get out.** The way back to the games picker is always on screen.

## Where the stories are answered

The screen is three zones plus the instrument.

**The board is horizontally centred on the canvas, unconditionally.** It is the thing the player
looks at, and a board that drifts left because one rail grew a line of text reads as broken. The two
rails therefore claim equal width and the board takes what is left between them, so centring is a
property of the layout rather than something that happens to hold at the current content length. A
rail's content fits the width it is given — it never sets it. Neither rail may push the board off
centre by growing, and neither may leave it off centre by being empty.

**The state rail (left)** answers the questions about *this move*: whose game, whose turn, the rung,
the prompt that states the next gesture in words, what is hovered, what is in hand and from which
square, how many squares it can reach, and why the last input was refused or ignored. It carries the
way out and the settings target. It is the chrome's answer to "what is the game currently thinking",
and it is the first place to look when nothing happens.

**The board (centre)** answers the questions about *the position*, through four channels that never
compete: light for what the hands are doing now, outline for where the player is in the move, marks
for what a held piece can do, colour for alarm only. Its rim carries the addressing vocabulary.
Light narrows only across squares actionable at that moment: movable pieces before pick-up and legal
destinations afterward. Empty, enemy, and unreachable squares do not join the partial-chord dance.

**The chord rail (right)** answers the questions about *what is being played*: the chord's name, and
the same chord as notation on a grand staff. It is a mirror of the player's hands, in both
vocabularies at once, and it is where the reader checks themselves. No circle of fifths — this rail
reports, it does not teach theory.

**The instrument (bottom)** is the keyboard, and only the keyboard: which keys are down. It answers
question 7 and nothing else.

### The move log is not chrome

A move history answers no question a player asks during a game, so the screen shows none. What was
taken is shown, because children do ask about material; the notation of how it happened is not.

### Why the read-outs are not on the bottom

Two read-outs side by side at the bottom would answer one question twice. The two halves belong in
different places: naming what is played is a chord-rail story (8, 9), and the verdict — heard it, cannot place
it, refused it, ignored it — is a state-rail story (10, 18, 19). Splitting them puts each answer
beside the other answers of its kind, and leaves the instrument zone showing the instrument.

## The two vocabularies

`addressing` picks which skill the board asks for. It is a household default with the usual
per-user override, and the in-game settings panel offers it as a pair of tap targets.

| `addressing` | A square is | Notes to play |
|--------------|-------------|---------------|
| `chords` | file = root, rank = quality | Three, spelled as a chord |
| `staff` | file = a note on the treble staff, rank = a note on the bass staff | Two — one on each staff, left hand picks the row, right hand the column |

Under `staff` the rim stops printing text and draws the note itself, on the staff it is read from. Each card carries
its note as its label (`C5`), which is how a [test on the real piano](../devices/commands.md#testing-on-the-real-devices) reads it.
The octave matters, which is the whole point of reading: C4 and C5 are different lines. Everything
else in the game is unchanged — narrowing, hover, pick-up, badges, the record — because it is a
different vocabulary for the same 64 squares, not a different game.

One consequence is worth stating because it is not obvious. A square in this vocabulary can *be* an
octave: the bass and treble staves both carry a C, so C2-with-C4 is a legitimate square. The square
wins, and the escape stays reachable because a player escapes with two notes in one hand — both on
the same staff, which is never an address.

Narrowing is better in this vocabulary than in the other: one note lights a whole rank or a whole
file, so the player watches the row and the column meet.

## The game history

Every game played on this piano is archived under
`data/household/gaming/log/chess/YYYY-MM-DD/`, where `YYYY-MM-DD` is the
piano's local calendar day. One file is written per game, named
`{user}_level{opponentLevel}_{duration}_{moveCount}ply_{result}_{outcome}_{timestamp}-{uuid}.yml`.
The filename makes a directory listing useful without opening YAML; `levelunknown` is
used for an old/incomplete game where effective-opponent telemetry was never resolved.
An abandoned game is named `quit_quit`; its YAML retains the event detail in `ended_by` — `left`
for a game the player walked away from, `restarted` for one they started another game on top of,
`resigned` for one they gave up through the New game sheet.
It is the only per-game record. A player's ladder (`apps/chess/ladder.yml`) and rivalry memory
(`apps/chess/rivalries.yml`) are derived from finished games, and the archive answers the question
neither can: *how is this child actually doing, over months?*

Four properties make it worth keeping.

**It records unfinished games.** Walking away is data — a position a child gave up on says more
about where they are than one they saw through. `completed: false` with `ended_by: left` is the
interesting record, not a defective one. Because a kiosk game usually ends by the tab closing or
the screen sleeping, and neither runs any in-app teardown, the archive is written on `pagehide` via
a beacon; leaving inside the app writes it the ordinary way.

**It is replayable.** The starting position plus every move in SAN and from/to is a complete game,
so the engine can read it back later and say where it went wrong. Nothing downstream — blunder
analysis, accuracy, progress curves — is possible without the moves, and they cannot be recovered
after the fact.

**It keeps the music.** Every move stores the two addresses that performed it, alongside the
vocabulary they are in, because `C/B` and `Cm` mean entirely different things. Which chords a child
can spell under time pressure, or which notes they can read, is what the piano is actually
teaching, and it is invisible in a PGN.

**It says who the player really faced.** `ranked: false` means at least one opponent reply did not
come from the server (it was out of reach or answered with an illegal move, so the browser's own
weaker engine or its first legal move played instead). The mark is made before that reply is
committed and lasts for the whole game: it is kept beside the local checkpoint
(`gaming:piano-chess:standing:<user>`) and in the server's resume copy, so a reload cannot clear it,
and taking the reply back does not either. The help counts are kept in the same two places, so the
"Practice match" badge, the ladder and the archive all see help taken before a reload; when both copies
hold the same game, the higher count wins. A new game starts ranked, with no help. A record without
the field is older than it and counts as ranked. The weekly chess level gem counts ranked wins
only, and leaves out practice matches by asking `helpWithinCeilings` about the archived `help`
(`createChessPracticeRule`). The ladder does not read the mark.

Guests are archived too, with a null player: the history is about what happened on the instrument.

### Rebuilding derived records

`ops:retired/cli/chess-backfill.cli.mjs` repairs everything derived from the archive. It moves any games still
in the pre-reorganisation directory (`gaming/log/pianochess/`) into the current one, renaming the
oldest `user-timestamp.yml` files to the current scheme so filename filters find them. It retires
per-player scorecards (`apps/chess/games/`, no longer written) once the archive is shown to hold
each game; one it cannot match stays where it is and is named in the report. Before replaying,
it recovers a level for any archived game that has none — and, with it, no `opponent` block either
— from the scorecard about to be retired for that same game, when that scorecard still carries one;
the archived file itself is never rewritten, only the in-memory record used for the replay, and the
report says how many levels were recovered this way. Then it replays every finished game through the
live ladder and rivalry rules and rewrites each player's `ladder.yml` and `rivalries.yml`. A game
with no `opponent` block still counts toward the ladder at its recovered level, but never becomes a
rival: nothing can say who it was, and rivalry memory's own id fallback (level-only, keyed to the
ruleset id) would otherwise mint a nameless rival under an id that may not even match the player's
roster pack.

The replay never takes a rung away. A game played at a level proves that level was unlocked, and
the stored level is never lowered. A player with finished games but no `apps/chess/` directory is
reported and left alone. But the stored level is not the only counted number a replay can move: a
stored `ladder.yml` or `rivalries.yml` can hold results the archive does not — most often a rivalry
win nothing in the archive backs up. Rather than write over that, the CLI computes the whole
plan first and refuses `--write` outright, before moving a single file, if any player's counted
ladder wins would fall or any rival's win, loss or draw count would fall or disappear — except a
falling ladder-win count is not a decrease when the replay also promotes the player past their
stored level: the counted-wins tally legitimately resets for the new rung. A rival that disappears
is also not a decrease when a same-named rival in the rebuilt set has equal-or-higher win, loss and
draw counts under a different id — that is a re-key (old rivalry memory keyed under an id nothing
rebuilds under any more, most often a pre-migration `chess:level-N`), reported on its own
`re-keyed:` line rather than as a `DECREASE`; a re-key that actually loses ground still decreases.
The report names every player with a real decrease; `--allow-decrease` writes anyway. A dry run only
ever reports a decrease, never refuses.

It is a dry run unless given `--write`, and nothing is deleted: moved files land in
`data/_deleteme/<date>-chess-record-consolidation/`, including a copy of each player's `ladder.yml`
and `rivalries.yml` as they stood before the first write (`derived-before/<userId>/`) — the backup
is never replaced on a later run, so it stays the true pre-backfill copy. Writes must be made as the
app's user, so run it inside the container, where created paths take their parent directory's owner.
Run the dry read first; then, immediately before the write, check that nobody is using the kiosk —
a game recorded between the read and the write would otherwise be overwritten by the write's own
plan, computed from the read's older archive:

    sudo docker exec {env.docker_container} node ops:retired/cli/chess-backfill.cli.mjs --data data
    ops:scripts/piano-kiosk-idle.sh && sudo docker exec {env.docker_container} node ops:retired/cli/chess-backfill.cli.mjs --data data --write

It is safe to run again. A second write finds nothing to move and rewrites identical files.

### Dialogue evidence

`commentary.displayed` is an ordered, de-duplicated ledger of only the lines that reached the
player's screen. Every entry has its ply, event id, text, source, safe fallback reason, and display
time. Planned lines, rejected model output, and replies that arrived too late are diagnostic events,
not transcript evidence, so they are deliberately absent. `final_line` is derived from the ledger
and is the only dialogue retained in compact cross-game rivalry memory. Older archives retain their
old single final line but are reported as “final line only.”

### Standing on the result card

Under the tallies, the result card says where the game left the player, from the `POST /games`
answer (see [piano-games.md](piano-games.md#the-game-record)):

- **The head-to-head record** against this opponent, counting this game: "You vs Weedle: 6 wins,
  0 losses". Draws appear only when there were any.
- **Why a win did not count**, naming the first broken help ceiling in the order best moves,
  hints, takebacks: "This win didn't count toward Kakuna: 14 best-move requests, 0 allowed."
  A win against an opponent already beaten reads "Practice game." A loss is never explained.
- **The climb**: "2 of 5 wins toward Kakuna". Dropped when the game promoted, because the banner
  says so, and at the top of the ladder.

Guests see none of it; they have no ladder and no rivalry memory.

## Motion, and what it costs

The kiosk runs this in a WebView on a 2018 tablet, and that device sets the rules:

- **Continuous animation is `transform` and `opacity` only.** Paint properties (`box-shadow`,
  `background-position`, `filter`) may only ever appear as one-shot bursts under ~700ms on a single
  square.
- **No blur anywhere** — no `backdrop-filter`, no animated `filter`.
- **Every animation gets a `prefers-reduced-motion` equivalent.** Where the animation carries
  *information* rather than delight — the toppled king says which side lost — the static form keeps
  the end state instead of removing it.

Three rules bought back the reported jank, and it is worth knowing why each was a problem:

**One move generation per position, not four per keystroke.** `playableSources` and
`destinationsFor` each build a `new Chess(fen)` and run a full verbose movegen. Unmemoized, they
run on every render, and renders happen on every MIDI note on *and* off. A held chord is three to five of those inside 100ms. There is a single
`legalDestinations` memo keyed on the FEN and everything derives from it.

**Stable identities for the board's props.** `ChessBoard` is memoized and so is `Square`, but a
fresh `[]` or `{}` per render defeats a memo as thoroughly as changed data would, at a
cost of 64 square subtrees and ~32 images per note event.

**Candidate squares snap.** Do not transition `box-shadow`: it rasterizes every lit square every frame
for 120ms, then again on release.

### The two actors move differently

Your move slides in 180ms; the opponent's takes 420ms and lands no sooner than **1200ms** after
yours. That floor counts the engine's own thinking, so a slow rung does not pay it twice. A reply
that arrives while the player is still reading the rail they just triggered is a reply they never
see — they look up at a board that changed by itself. For the same reason a captured piece fades out instead of vanishing on the frame its
taker renders, and the last-move mark is a solid 3px outline in a colour reserved for the opponent
so it can be read across a room.

## The clock

FIDE requires a clock for competitive play (Laws of Chess, Article 6). A child learning to spell
chords does not need a losing condition to benefit from seeing where their time went, so the clock
here is a display first and a rule second.

| Mode | What it does |
|------|--------------|
| `up` *(default)* | Counts time spent per side. Nothing is ever forfeited. |
| `down` | Counts remaining time against a control, and marks a side that runs out. |
| `off` | No clock. |

Configured under `timing:` in the household chess config:

```yaml
timing:
  mode: up          # up | down | off
  initial_ms: 600000
  increment_ms: 0
```

**Nothing ends a game on time.** A flagged clock in `down` mode is reported so the board can say so,
and that is all. Enforcing a loss on time was deliberately not built — it was not asked for, and it
would mean routing a synthetic result through the game-over, archive and promotion paths for a
feature nobody wanted.

The visible clock is derived from move timestamps. The archived coaching timing is more careful:
each active move gets a duration captured from the browser session's monotonic clock at the moment
it lands. A reload or resumed session cannot join two monotonic timelines, so the archive marks its
timing `discontinuous` and coaching deliberately declines to make timing claims. New, uninterrupted
games are `complete`; an off clock is `off`.

Two consequences worth knowing. A move with no timestamp is reported as *untimed* rather than as
zero — games archived before the clock existed must not appear to have been played instantly. And a
taken-back move carries no think time, because there is no played line to measure it against; the
time it consumed is still in `duration_ms`, which is wall clock and counts everything.

### What the clock is for

Time on its own is trivia. The reason to record it is that time and move quality are related, and
the relationship is legible to a child in a way that centipawns are not: *you blunder on the moves
you play instantly.* That is a habit a nine-year-old can change.

`chess-review.cli.mjs` reports it under **ON THE CLOCK** — total and median think, the longest
think, and a split of the player's moves at their **own median** into quick and slow, with the ACPL
and error rate of each. The median rather than a fixed number of seconds: "fast" has to mean fast
*for this child in this game*, or a fixed cutoff would call every move fast for a quick player and
report that as a finding. Below four moves either side of the split, nothing is claimed at all.

## Resuming a game (the server holds it)

An unfinished game is held by the **server**, not by the tablet. The tablet's
localStorage checkpoint is a fast path for a reload; it is never the only copy.

A server resume is indexed like a new game (`gaming:piano-chess:active:<user>`), so the
checkpoint sweep keeps it (see "Only indexed sessions survive" in `piano-games.md`). A move
whose save fails keeps the piece lifted and says "That move could not be saved. Play it
again." Dropping it would make the held destination chord read
as a fresh pick-up, answered "Nothing on that square."

An idle rule on the tablet alone must never throw a game away: a child who leaves a
game one or two moves from mate expects it the next morning.

**What is saved.** Every committed ply refreshes the server's copy
(`POST /api/v1/piano-games/chess/progress`), debounced to one request per
exchange (`PROGRESS_DEBOUNCE_MS`), plus a beacon on page-hide. The record is the
archive shape (`chessGameArchive.js`) with `ended_by: 'in_progress'` and the
game's `seed`. It lives in `users/<id>/apps/chess/resume.yml`, keyed by
`game_id` (idempotent; a late, older save is ignored). Guests are not saved.

**When the file cannot be used.** A save starts from a strict read. If
`resume.yml` is there but cannot be read, parsed or recognised, is a link, has a
`resume.yaml` beside it, or the write fails, nothing is replaced: `POST /progress` answers 202 `{ saved: false }` and
logs `chess.resume.record-failed`. The child plays on with no message, the
tablet keeps its checkpoint, and the next move or hint sends the game again; the
same request is not repeated. Leaving or finishing a game still archives it and
still counts it. Until the file is repaired or removed the player is offered no
game from the server, and an ending is not noted there, so after the repair
another screen can offer a game that has ended. A repaired file is used at the
next request, without a restart. A missing file is a player with no
unfinished games. A write that lands but cannot be confirmed on disk is
also answered as not saved. Fields the server does not know are kept.

The archive writer (`POST /history`) files into the same slot:

| Archived as | Slot state | Resumes? |
|---|---|---|
| `left`, `in_progress` | open | yes |
| `game_over` (completed) | finished | never |
| `restarted` (Play again / new game) | abandoned | never |
| `resigned` (the mid-game New game sheet) | abandoned | never |
| a continuation of it (same line, or naming its id; new id) | the earlier id becomes superseded | no |

Terminal states are sticky: a late progress save cannot resurrect a finished or
abandoned game. A reload resumes under a new `game_id`, so a game whose played
line is a prefix of a newer one is superseded by it; ending the newer game
therefore cannot bring the older one back. After a takeback the older line is no
prefix, so a record also names the ids the game had before (`resumed_from`).

**Which copy of one game is newer** (`stepsOf` in `resumeSlot.mjs`). A record
carries `steps`: one for every move made and one for every move taken back. It
only grows while a game is played, so the copy with more steps is the newer.
Two devices' clocks are never compared. The tablet keeps the game's ids and its
steps beside the checkpoint (`gaming:piano-chess:standing:<user>`), and marks and
help merge to the stricter value whichever copy is used.

**An ending the server did not hear** (`closedGames.js`). A finished game is two
requests: the archive, which closes the game on the server, and the result
(`saveGameRecord`), which the ladder counts. The tablet keeps each until the
server answers that it has it, and sends it again at the next launch
(`chess.archive.sent-again`, `chess.result.sent-again`). The launch waits at most
1 s for the archives, then asks for a game to resume, which has its own 3 s; it
does not wait for the results. Those go oldest first, one at a time, and stop at the
first that fails. The twelve newest games are kept whole. An older one is kept,
without its archive, while its result is still waiting. At most 100 results wait,
fewer than the 147 the ladder remembers by default; past that the oldest is dropped
and logged (`chess.closed.results-dropped`). When the browser's storage is full the
archives are let go and the results kept (`chess.closed.archives-dropped`). Until the archive is received a server copy of that
game is not offered (`chess.resume.server-copy-closed-here`).

The server files a finished game once per `game_id`, and the ladder counts it
once: each entry in `ladder.yml` `results` keeps its `game_id`, and a result whose
id is already there changes nothing (answered `repeated: true`, logged
`chess.ladder.already-recorded`), nor does it count toward the board-game day
again. A result sent again keeps the time the game ended, but is judged by the
level the player is on when it arrives. A result without a `game_id` is always
counted as a new game.

**Which copies are the same game.** By id, when both copies name any: ids in
common are the same game, none in common are different games, even if they open
alike. The moves are compared only when one copy has no ids (an old checkpoint).

**A second screen offers the game in progress on the first.** Every move saves
the game, and the server does not know that a board is still open somewhere. Once
the second screen plays on, the first screen's later saves are refused.

**Which game resumes.** `GET /api/v1/piano-games/chess/users/:userId/resumable`
returns the pinned game if there is one, else the newest open game updated within
`resume_max_days` (learner chess config, default 3; 0 turns server resume off).
Rules live in `__app_modules/games/chess/portable/resumeSlot.mjs`, shared by the
service, the pin CLI and the tests.

**Launch order** (`useChessAuthority` + `chooseResumeSource`):

0. A local checkpoint of the server's own game with more steps than the server
   has. If it is finished, a new game.
1. A **pinned** server game, even over a fresh local checkpoint.
2. A fresh local checkpoint (idle under `RESUME_MAX_IDLE_MS`, 6h): unchanged.
3. The server's resumable game. The board is rebuilt by replaying the played
   moves from `initial_fen` through the real engine and authority in one pass
   (`createWithHistory`; 74 single dispatches cost ~18s because every dispatch
   replays the whole journal). Logged `chess.resume.from-server {gameId, plies, ageMs}`.
4. Otherwise a new game.

The six-hour rule may only skip the **local** checkpoint, and only for a server
copy that is confirmed to exist. If the server is unreachable or has no copy, a
stale local checkpoint is **kept** (`chess.resume.stale-kept`). The one
exception is a checkpoint older than the server's whole resume window, so that a
month-old board does not come back. Every set-aside is logged
`chess.resume.local-discarded {reason}`, and a server copy that will not replay
(`server-copy-unusable`) is ignored, never half-restored. Taken-back moves are
not replayed; the board is the played line. Records written before `seed` was
archived deal the board from a fresh seed (the player's addressing comes from
config, so a staff or no-shuffle player sees no difference).

**Operator: restore a specific game.**
`npm run chess:resume-pin -- --user <id> --game <game_id> [--write]` (inside the
container, dry run without `--write`) finds the game in the archive and pins it
in the slot. Games that began after it and were left unfinished are filed as
superseded, not deleted. A finished game is refused, and so is a slot that cannot
be used: it is left as it is. The slot is replaced in one step.

## Reviewing a game afterwards

The archive says which rung a child faced and whether they won. It cannot say how well they
played, and those are different questions: "lost to Level 0" covers both a child who was outplayed
from move one and a child who was winning until one move. `tools/cli/chess-review.cli.mjs` answers the
second one.

```bash
node tools/cli/chess-review.cli.mjs --user <child> --date 2026-08-15   # coaching report
node tools/cli/chess-review.cli.mjs --user <child> --latest --brief    # without the move table
node tools/cli/chess.cli.mjs analyze --user <child> --latest --dialogue # exact displayed dialogue evidence
node tools/cli/chess-review.cli.mjs --user <child> --trend             # form over every game
node tools/cli/chess-review.cli.mjs --user <child> --latest --pgn      # annotated PGN
node tools/cli/chess-review.cli.mjs --user <child> --all --drills      # mistakes to re-solve
node tools/cli/chess.cli.mjs analyze --user user_3 --opponent Caterpie --all --brief
                                                               # the player-facing CLI entry point
```

The report has six parts, each answering a question a move list cannot:

| Section | Question |
|---------|----------|
| Move table | What did each move cost, and what did the engine want? |
| The moment it turned | Which single move decided it — with the board drawn |
| By phase | Is the weakness in the opening, the middlegame, or the endgame? |
| On the clock | Where the time went, and whether rushing is costing anything |
| What to work on | Which mistakes recur, named as motifs a child can act on |
| Per-side summary | ACPL, blunder counts, engine-match rate, for both players |
| Rung fit | Is this opponent the right opponent? |

`--trend` collapses each game to one row and reports form across months, because one game's ACPL is
mostly noise — a single sharp position swings it. `--pgn` writes standard annotated PGN with NAGs,
so a game opens in Lichess or any board GUI. `--drills` turns the child's own mistakes into
positions to solve again, which is the part of coaching that actually changes anything.

Four decisions matter for reading the numbers:

**The reviewing engine is never handicapped.** It runs at full skill regardless of the rung being
reviewed, because a review is only comparable across games if the yardstick never moves. It is a
separate worker from the one that plays (`stockfishAnalysisWorker.mjs`, not `stockfishWorker.mjs`)
— the play worker's whole contract is one throttled bestmove out, with the evaluation discarded,
and review needs the opposite.

**Both sides get measured.** The opponent's numbers come out of the same pass as the child's, which
is the only way to ask whether a rung is placed right. A rung that is nominally the bottom of
the ladder but posts a better average than the child is the answer to "why does this feel so hard",
and no amount of reading the config would have revealed it.

**The opening is excluded from ACPL.** Book moves are free accuracy, and they flatter the weaker
player most, because they are a larger share of that player's few good moves.

**The critical moment is not simply the biggest mistake.** A blunder made while already lost changed
nothing, and pointing at it teaches a child the game was decided after it was over. The moment
reported is the largest loss that actually surrendered a position worth having.

Search runs to a fixed **depth**, not a fixed movetime, so two runs of the same game agree. Depth 16
is the default and takes a minute or two per game; higher is slower and more accurate.

## Calibrating the ladder

`tools/cli/chess-calibrate.cli.mjs` measures how strong the rungs actually are, rather than what their
labels claim. Every candidate answers the same positions — sampled from games the children really
played — and is scored against a full-strength reference, so rungs, the homegrown teaching
opponent, and the children themselves all land on one comparable scale.

```bash
node tools/cli/chess-calibrate.cli.mjs --player <child>
node tools/cli/chess-calibrate.cli.mjs --skills 0,4,8,12,16,20 --homegrown
```

It reports candidates within 25cp of each other as a single band. That grouping is the point: two
rungs that cannot be told apart are one rung wearing two faces, and a ladder built from them
promises a child progress it cannot deliver.

## The opponent ladder

Twenty-one characters, one per engine skill level — the weakest the engine can be at 0, unbeatable
at 20. They are met in order and each one has to be earned, because "Skill Level 7" is not
something a child wants to defeat.

### What the rungs actually measure

Measured with `tools/cli/chess-calibrate.cli.mjs` over positions from the children's own games. Lower
ACPL is stronger; the children's own numbers are on the same scale.

| Candidate | ACPL |
|-----------|------|
| Stockfish, **every** skill level 0-20 @400ms | **32-47 — one band** |
| homegrown depth 2, blunder 0.1 | 83 |
| homegrown depth 2, blunder 0.2 | 101 |
| **the child this was built for, over their own games** | **111** |
| homegrown depth 2, blunder 0.35 | 134 |
| homegrown depth 2, blunder 0.5 | 146 |
| homegrown depth 1, any blunder rate | 185-243 |

**Read the first row as a limit of the measurement, not as a fact about Stockfish.** Skill 20 is
obviously not equal to skill 0. A depth-12 reference cannot separate them on quiet positions out of
children's games: every candidate plays at or above the reference's own standard, so they all score
near zero loss and collapse together.

**Re-run at depth 20, the tier is still flat** — and this time the measurement is not saturated:

| Skill | 0 | 4 | 8 | 12 | 16 | 20 |
|-------|---|---|---|----|----|----|
| ACPL  | 132 | 106 | 113 | 108 | 105 | 108 |

Skill 4 through 20 sit inside 8cp of each other, and skill 0 is 19-26cp weaker — around the noise
floor of a 40-position sample. The deeper reference did what it was supposed to (the numbers rose
from ~34 to ~110, so it does find real fault) and the rungs still did not separate.

The reading: **at 400ms per move on positions from real games, Stockfish's skill dial barely
moves.** Movetime, not skill, is what spaces the upper ladder — which is why the default rungs raise
both. Before re-spacing levels 9-20 on measurement, run the sweep across *movetime* rather than
skill, and over more than 40 positions.

Note that ACPL is only comparable *within* one reference depth. Skill 0 scoring 79 at depth 12 and
132 at depth 20 is one engine judged by two yardsticks, not a change in strength.

What the runs *do* establish, because these gaps are far larger than any noise or ceiling effect:

**Every Stockfish rung is out of a learning child's reach, including level 0.** The child scores 111;
the entire Stockfish range scores 32-79 across two independent runs on different position sets. The
gap is not marginal and it does not depend on which skill level is chosen. Level 0's label promises
a beginner and delivers something well past one.

**The floor is structural.** `skill` is clamped to 0 and the `elo` path cannot go below 1320, so no
configuration produces anything weaker. Node-limiting does not help either: `go nodes 1` at skill 0
measured *stronger* than the 400ms search, not weaker. Stockfish has no child setting.

**The homegrown opponent is the child tier, and it has real gradations.** `opponent.mjs` spans
74-243 ACPL — the band the children are actually in, which Stockfish cannot reach from above. Its
`blunder_rate` is a working dial at depth 2 (146 → 134 → 101 → 83 → 74) but not at depth 1, where
the 1-ply search is already so weak that the second-best move is no worse than the best.

### The two tiers

`DEFAULT_LEVEL_RUNGS` in `__app_modules/games/chess/portable/ladder.mjs` maps each level to an engine:

| Levels | Engine | Graded by |
|--------|--------|-----------|
| 0-8 | homegrown `opponent.mjs` | search depth, then blunder rate |
| 9-20 | Stockfish | skill, with movetime rising alongside |

The seam is where they measured equal: depth 2 with no blundering (74) sits alongside Stockfish
skill 0 (79). The Stockfish half's internal spacing is **provisional** — the calibration reference
could not separate skill 0 from skill 20, so those rungs are ordered by construction, not by
measurement.

The table is data: a household can re-space the whole ladder from YAML under `ladder.levels` without
a code change, which is the point of measuring in the first place. A short override fills the rest
from the default rather than leaving a level unreachable.

**Both tiers search off the event loop.** The homegrown opponent runs in `homegrownWorker.mjs`,
exactly as Stockfish runs in `stockfishWorker.mjs`. A depth-2 rung can take 3-14 s per move, and run
inline every one of those seconds would freeze the whole backend. If the thread cannot answer
(spawn failure, crash, or a search past `homegrownTimeoutMs`, default 30 s, which terminates the
thread), the adapter plays a depth-1 reply inline, since that is the one search cheap enough for the
event loop, and records it as `engine: 'fallback'`, not as the rung that was asked for.

A rung travels with its `engine`, `depth` and `blunder_rate` into the archive. Without that, a
reviewed game cannot say whether "level 3" meant the teaching engine or Stockfish — and since
the mapping changes as the ladder is re-spaced, a bare level number is not a strength.

### Hints and analysis are not the opponent

`POST /api/v1/piano-games/chess/analyze` answers "what is the best move here" at **full strength, always**,
through a second engine instance that is never handicapped.

A hint must not borrow the opponent pathway (`POST /move`): the lower rungs are a deliberately weak
teaching engine, and its favourite move is not the best move. Opposition and analysis are different
questions and have different doors.

The same separation runs all the way down: `stockfishWorker.mjs` plays (one throttled bestmove out,
evaluation discarded) and `stockfishAnalysisWorker.mjs` analyses (full skill, the score *is* the
answer). Weakening the opponent can never weaken a hint, a review, or a calibration run.

One caution on the numbers: ACPL is only comparable *within* one calibration run, since the absolute
value depends on how sharp the sampled positions happened to be. Skill 0 measured 34 in one run and
79 in another on a different position set.

Three rules, and each exists to protect something:

- **No demotion.** Once a character is beaten they stay beaten. A ladder that can take a rung back
  turns a bad afternoon into lost ground, and the point is to make a child want to sit down again.
- **No skipping ahead.** Already-beaten characters can be replayed — that is practice — but only
  the next one up can be promoted against. This is enforced where the engine strength is chosen,
  not in the picker, because a picker can be bypassed with a crafted request.
- **Help-heavy games do not count.** A game where the engine was asked for the best move was partly
  played by the engine; promoting on it would certify a skill nobody has. One orienting hint is
  allowed. Every game is still remembered — it simply earns nothing.

Promotion is by recent form: win five of your last seven counted games. A lifetime tally would let
"has beaten them nine times since March" stand in for how the child is playing today.

- **The round says where you stand, while it still matters.** The result card explains a voided win
  afterwards, once the round is already gone. Three things speak up in time. The roster sheet
  draws every win taken in this round in two rows — `Match wins` and `Practice wins` — so a child
  who has beaten someone six times sees six markers and not a bare "2 of 5" contradicting what they
  know. The rows are CUMULATIVE and only ever grow; the gate is recent form and may fall, so it is a
  sentence beneath them ("Right now: 2 of your last 7 count. 3 more wins on your own and you're
  through to Rattata."). Drawing the gate as markers would take one back after a bad afternoon,
  which is the lost ground the ladder refuses. `roundStanding` returns both shapes and the screen
  keeps them apart.
- **Nothing costs a round without saying so first.** The rail carries a badge — `This match counts`
  or `Practice match` — derived from `helpWithinCeilings`, the SAME predicate that decides the
  finished game, so it cannot disagree with the verdict at the end. The badge is absent, not
  optimistic, until the ladder read answers and for a guest. A help press that would cross a ceiling
  arms instead of spending: "Best move will make this a practice match — it stops counting against
  Weedle. Play it again to use it." Not a best-move special case — the ladder is asked whether THIS
  press crosses a ceiling, so the one free hint stays frictionless and the second one asks. A match
  already down to practice cannot be demoted twice and stops being warned. The arm survives
  releasing the cluster (you must let go to press again) and is cleared by playing a move: playing
  on is how a child declines.
- **Tournament words, not video-game words.** Opponents wait in the ring and a player goes through
  to the next round. Nothing is "unlocked". `BoardGameResult` still holds that literal as its
  default because checkers and Connect Four render the same component; chess passes `promotedLine`
  instead of editing it out from under them.
- **An unknown level is not round 0.** A game filed before the ladder read answered carries
  `level: null`, and the counting rule compares `Number(record.level)` against the round being
  climbed. `Number(null)` is `0`, so a plain comparison would count such a game for round 0,
  where the beginners are. `promotionIneligibility` rejects `null`, `undefined`, `''` and `NaN`
  explicitly, and a real round 0 game still counts.

| What | Where |
|------|-------|
| The policy — window, wins required, help allowances, the roster | Household `config/chess.yml` under `ladder:` |
| A player's progress — how far they have climbed, recent results | Per-user `apps/chess/ladder.yml` |

The server owns the writes. If the kiosk decided its own promotions, a reloaded tab or a closed lid
mid-write would lose a rung a child had earned — the one piece of state here they would
mind losing. A guest climbs nothing and always faces the bottom of the roster, and the screen says
so rather than showing a progress bar that resets on reload.

A result is added to a strict read of `ladder.yml`. A missing file is a new climber. A file that is
there but cannot be read, parsed or recognised, or is a link, is left as it is and the result is refused:
`POST /games` answers 500 `save_failed`, logged `chess.ladder.unusable` (`chess.ladder.write-failed` for a link that works). The result card still says
who won, without the lines about the climb and with no message that the result was not kept, and the
game does not count toward the day. The tablet keeps the result, among up to 100 waiting, and sends
them in order at each launch of chess until one fails or all are on file (see
[Resuming a game](#resuming-a-game-the-server-holds-it)). Until the
file is repaired the player is shown at, and plays, the first level. A repaired file is used at the
next request, without a restart. Fields the server does not know are kept.

The roster is data. Each character is a name, a face, a colour, and a dialogue profile. The face defaults to an
identicon generated from the name — the same generator the card game uses, so a name wears one face
across this house's games — and the colour retints the board's dark squares, so arriving at a new
character looks like arriving somewhere new. Both are derived from the level unless the roster says
otherwise, which means twenty-one characters exist without twenty-one entries being maintained.

Replacing the roster in YAML re-themes the whole ladder without touching the promotion arithmetic,
which is how a franchise theme roster gets in: weakest creature at 0, legendaries at the top, artwork and
board colour per entry.

Each authored `dialogue` profile has three intentionally separate responsibilities: `persona` is
the character voice, `chess_voice` bounds what that strength may plausibly notice, and `lore`
contains only approved in-universe references. The backend supplies these alongside private move
facts and the already displayed dialogue; the player never sees coordinates, algebraic notation,
FEN, or technical engine analysis. If model output crosses that boundary, repeats shown wording,
or mentions a vocabulary term not approved for the current character, it is discarded for a
deterministic fallback.

The character is present while you play. The chord rail shows their face, their name, and what they
are doing — thinking, what they last played, what they just took off you, and how the game ended.
Every one of those is read off real game state; none of it is written to fill the line, because a
status that is sometimes theatre is a status a child stops reading.

## Learning it, and looking again

**The first game teaches itself.** A four-step walkthrough — find a square, arm it, lift the piece,
land it — keyed to states the selection machine really reaches, so a player who does something out
of order is never stranded on a step they have passed. Shown once per player, recorded as
`seen_intro` in the user config layer: a coach-mark that returns every session is one a child learns
to ignore.

**"Show that again" is a fifth gesture.** Five adjacent semitones, safe for the same reason three
and four are — no square's chord voices an unbroken semitone run, so it cannot collide with move
input. It rewinds to before the last exchange and plays it forward at half speed. Never charged as
help: it shows what already happened in full view.

The rewound position is replayed from the start of the game rather than read from a stored list of
per-ply positions. A stored list is one more thing that can fall out of step with the move list
after a takeback; replaying cannot.

**A cluster has to hold still to count.** Three adjacent semitones are a hint, four are the best
move and five are "show that again" — so a five-key press crosses the three- and four-key shapes on
the way up, and a four-key press crosses the three. Without a settle time, a
cluster that does not land perfectly flat is charged for the shapes the hand only passes through.
`useSettledGesture.js` holds a gesture for `GESTURE_SETTLE_MS` (140ms, the same
window `advanceCursor` uses to decide a chord) before the help controller acts on it. The
raw gesture still suppresses chord narrowing the instant a cluster is down — only the *charge*
waits. The settle lives inside `useChessHelpController` rather than at the call site, so a future
caller cannot forget it.

## Not yet built

- **Calibrate the Stockfish half against a deeper reference.** Levels 9-20 are currently spaced by
  construction, not by measurement — a depth-12 reference could not separate skill 0 from skill 20.
  Until that is re-run, the top of the ladder may still be flatter than it looks.
- **Material odds as a second axis.** Worth adding if more than the current nine child rungs are
  wanted. It is a real strength dial, it composes with either engine, and it is legible to a child
  in a way that a search depth is not: "Caterpie is playing without his queen." It needs the game
  to start from a non-standard `initial_fen` and the board to say why.
- **Inversions as distinct squares.** Graded by difficulty so a beginner is never addressed in
  slash chords.

## Board sizing

InstrumentBoardStage owns the grid tracks and stretches its primary slot. Chess sizes the board against that slot with container units, reserving its axis strips. Do not restore chess-specific auto center tracks or centered grid alignment: size containment makes that combination collapse the primary slot and hide the board. The browser regression in `tests/live/flow/piano/piano-chess-board-geometry.runtime.test.mjs` measures the actual styles at three screen sizes.

## Long games stay responsive

The game layer of the chess engine (`__capabilities/gaming/portable/rulesets/chess/engine.mjs`)
answers from a plain record (`initial_fen` + SAN list), so every `playMove` / `describeGame`
re-plays the record into chess.js. Callers loop over those calls — the board commits twice per
ply, the kernel re-plays its journal per revision, and `projectChessAuthorityState` re-plays the
authority's history — so without help the cost per board update is quadratic in the game's
length. At ply 200 that measured ~10 s per projection on the server and 30–66 s long tasks on the
kiosk tablet (`piano.jank.snapshot frameMs.max`): the board froze after every move, the
opponent's 8 s request timeout (`chess.move.timeout`) fired from inside the freeze and the local
fallback answered instead, and chords played into the freeze landed against a stale board.

The engine therefore keeps a small cache of replayed chess.js engines keyed by record content
(records are cloned freely, so identity never hits). Read-only questions share the cached
engine; `playMove` takes it out, plays the move and files it under the new record's key, so a
game played in order costs one chess.js move per ply. A miss re-plays from scratch, so the cache
can only make an answer faster, never different. `chessLongGame.test.js` pins the budget with the
real 200-ply game as a fixture.

A resumed game also arrives on the board in one render. `useChessAddressingProgress` treats more
than two plies landing at once (`MAX_LIVE_PLIES_PER_UPDATE`) as a restore: one
`chess.history-restored {from, to}` line, no per-move `chess.move` logs and no addressing-ladder
samples. Counting them would treat every historical move as a fresh instant correct address,
promote the addressing ladder several rungs at once and re-deal the board mid-game.

