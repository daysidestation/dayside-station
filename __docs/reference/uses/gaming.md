# Gaming and household rules

## When the game goes underground, so does the room

A Home Assistant scene can dim the lights. A button can call it. The missing information is **when the player actually goes underground**. A timer will drift as soon as someone explores, loses a life or takes a different route.

For supported games, [emulator hooks](../gaming/emulator-game-hooks.md) read a named state from the running game. A per-game binding connects that state to a reusable household effect. The person setting it up chooses what the house does. Nobody in the room needs to call the cue during play.

**Show it** — Frame the display and the lamps together. Enter the underground area, wait an unpredictable length of time and return. Four reviewed game files contain lighting bindings, one for underground play and three for battles. A game needs a known memory map and a configured effect.

| Experience | What someone would otherwise manage | What Dayside Station coordinates | Show the payoff |
| --- | --- | --- | --- |
| [Recover a game without losing a deliberate save](../gaming/emulator-progress.md) | Keep track of save files and snapshots and guess which one to load after a crash. | The arcade distinguishes the player's in-game save from automatic snapshots and offers recovery choices. | Use a test save to contrast Continue with resuming a later moment. |
| [Spend earned game time](../economy/market.md) | Convert a reward chart to minutes, start a timer and keep a balance between visits. | A confirmed purchase can fund prepaid time that participating arcades draw down. | Show the balance before and after a short session. |
| [Count a late assignment fairly](../school/makeup-work.md) | Check a deadline, correct a past attendance square and recalculate earnings. | Same-week makeup can satisfy the original day on the term grid and in the coin calculation. | Complete a missed item inside the window and inspect the earlier day. |
| [Save toward something together](../economy/market.md) | Reconcile separate wallets, gifts and a shared envelope. | Confirmed transfers and pooled funds use the same journal as purchases. A cash-out can produce a printed certificate. | Use sample accounts to contribute to a pool and trace both sides. |
| [Let a parent stop play across a group](../supervision/parental-stop.md) | Walk to each device and check that relaunching does not restart access. | A guardian fingerprint can record a persistent stop for a configured group. Release is an explicit, separate act. | Demonstrate a second ordinary scan leaving the stop intact, then release deliberately. |
| [Run a family game show](../../../__app_modules/games/party-games/browser/experiences/) | Assign turns, run a buzzer, reveal clues and record scores on separate devices. | Shared game surfaces support formats including quiz play and charades. The [party game service](../../../__app_modules/games/party-games/server/application/) handles participants, buzzer input and clue history where applicable. | Run a quiz round with competing buzzes. Show whose turn the TV recognizes. |
| [Put practice between board games](../piano/games-budget-gate.md) | Repeatedly negotiate another match and ask someone to verify practice. | The piano kiosk can limit daily game time and separately require a short played challenge before each match. | The daily limit is enabled in the reviewed setup. The challenge is **off**. Use an opted-in demo profile to show both. |
| [Play a card battle at the piano](../piano/piano-games.md) | Pause the game, choose an exercise and rely on a person to judge whether a move counts. | A move requests a musical exercise. The piano assesses the MIDI attempt and sends the result back to the game. | Choose a move and play its requirement. Watch the turn resolve. |
| [Revisit a child's chess game](../../../__app_modules/games/chess/server/application/ChessGameReview.mjs) | Reconstruct a position from memory or keep a second score sheet. | Archived moves retain takebacks for later analysis alongside the opponent level. | Compare a retracted move with the line that was played. |

[All experiences](README.md)
