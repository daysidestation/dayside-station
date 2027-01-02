# Gatherings

A gathering is one event shared by several people on several screens. It carries on while they move from one activity to
the next.

A child at the piano plays chess with a teacher at a laptop, and the TV shows the board. Then the two start a piano
lesson. Nobody hangs up, reconnects or joins again. The laptop changes to the teacher's console, the piano shows the
score, and the TV goes back to what it shows at rest.

It works on the home network alone. It needs no call, no account and no cloud.

## When something is a gathering

| Situation | Gathering? |
|---|---|
| Two people play chess on two screens and a third screen shows the board | Yes |
| A lesson, then a game, with the same people | Yes, one |
| A video call with nothing else open | No. That is a [call](../call/README.md) |
| One person plays alone against the computer | No |
| A person checks on a child's progress from a browser | No. Nobody is there together |

## The parts

| Part | What it is | Who owns it |
|---|---|---|
| **Gathering** | Who is together, on which screens, and what they have open. A plain container: no app extends it | The station |
| **Attendee** | A person in the gathering | The gathering |
| **Screen** | A device showing part of it. A shared TV signs nobody in, so it may have no person | The gathering |
| **Activity** | What is open: chess, a lesson, a workout, charades | Its app |
| **Seat** | A person's part in one activity: player, teacher, coach, host, audience | Each activity declares its own |
| **Call** | Sound and picture between rooms. Optional | [Calling](../call/README.md) |
| **Program** | What comes next. Optional | Agenda, Showrunner or a lesson plan |

Screens and docs say **seat**. Code says `part`, because household identity already uses "seat" for who is at a device.

### How many of each

- A gathering has any number of attendees, screens and activities.
- It has at most one call and one program.
- A screen shows one main view: an activity, as a seat sees it or as the audience sees it.
- A person holds one seat in an activity, on as many of their own screens as they like.
- A seat can be held by several people, such as a team.

Two people and two screens are the smallest case, never a limit.

## A screen is not a person

What a screen shows depends on the seat it is showing and on who can see it.

- A charades clue goes to the actor's phone. It never goes to the shared TV.
- A page never receives what its seat or its screen may not show. The station leaves it out. It does not ask the page to
  hide it.
- Players see the real app. A seat that leads, such as a teacher or host, can have its own console with a small view of
  what the others see.

Showing is separate from talking. Many screens can show an activity while one room has its microphone and camera open.
One open room is the default, and a setting can change it.

## Seats

Each activity declares its seats: what each one sees, what it may do, what it must not be told, and how many people it
holds.

| Activity | Seats |
|---|---|
| Chess | White, Black, audience |
| Lesson | Student, teacher |
| Workout | Athlete, coach |
| Jeopardy | Own buzzer, member of a team, host, audience |
| Weekly review | Presenter, audience |

A seat is **free**, **requested**, **held** or **away**. When the holder's connection drops, the seat is away and is kept
for them. Somebody at home can give it to another person. The first holder keeps the credit and can come back.

The audience seat only watches. It sends no moves and is never counted as a player who is there.

## Who decides

- Somebody at home gives out seats or accepts a request for one.
- A leading seat acts inside its own activity. A person from outside needs somebody at home to agree before they start
  another activity or replace what is on a screen. People at home work as they always do, with no extra taps.
- Somebody at home can take over at any time.
- Permission is checked for each activity. A seat in one gives nothing in another.
- A screen in use is never taken silently. The person is asked before it is replaced.

## Changing activity

People, screens and the call stay. Only what is open changes.

- An activity is **open**, **paused** or **closed**.
- Opening a lesson in the middle of a game pauses the game. It waits as long as the gathering lasts.
- Each app keeps its own saved result. The gathering is temporary and keeps none.
- A screen that cannot show the new activity says so, and the others carry on.

The program sits beneath the gathering, so a playlist or an agenda can end, change or be replaced without sending anybody
away. The gathering points to the program and keeps no copy.

## Starting and ending

- A gathering is **open** or **ended**.
- A call can join a gathering that is under way, and can end without closing the activity.
- The station saves the gathering. After a restart the same people, seats, screens and paused games are there, and each
  screen finds its way back.
- A deploy waits while a gathering is open.

## Visitors, credit and game time

- A visitor is somebody who is not in the household. A visitor can take a seat. They leave no household record, and no
  family member gets credit for what they do.
- Guided and social activities use no game time. A game against the computer does.
- The schoolwork lock and the exercise before a match apply as they do outside a gathering.

## Calls and gatherings

They are separate, and neither needs the other.

| | Call | Gathering |
|---|---|---|
| Carries | Sound and picture | People, seats, screens and activities |
| Ends | Two | Any number |
| Ends when | Somebody hangs up | The event is over |
| Without the other | Works | Works |

With both, what is open belongs to the gathering, and the call is one of its parts. With a call alone, what is open belongs
to [the call's stage](../call/README.md#the-shared-calling-capability).

## People outside the house

A gathering does not know how a person reached it. An approved person outside takes a seat through the same path as a
person at home, and the rules in [Who decides](#who-decides) limit them. Signing in, approval and the connection belong to
the way in, not to the gathering.

## Adding an activity

An app joins by declaring an activity. The gathering does not change for it. An activity supplies:

1. Its seats, and how many people each holds.
2. What each seat sees, for a screen of its own and for a shared screen.
3. What each seat may do. Every action passes through the activity's own server.
4. How it opens, pauses, closes and comes back after a restart.
5. Where its result is saved.

The test for the design: a made-up activity plugs in, and no line of the gathering changes.

## Where it lives

The station holds a gathering: its people, screens, seats, and the activities that are open or wait. Chess is its first
activity. The page is `/gathering/:id`. Lessons and calls keep their own people and screens.

| Piece | Entry point |
|---|---|
| The gathering, its routes and its saved file | [`__capabilities/gathering/`](../../../__capabilities/gathering/) |
| What a page needs: follow one, start one, show one | [`browser/public.mjs`](../../../__capabilities/gathering/browser/public.mjs) |
| What an activity must supply | [`ports/GatheringActivity.mjs`](../../../__capabilities/gathering/server/application/ports/GatheringActivity.mjs) |
| Chess as an activity | [`ChessActivity.mjs`](../../../__app_modules/games/chess/server/application/ChessActivity.mjs), and [its view](../../../__app_modules/games/chess/browser/gathering/GatheringChess.jsx) |
| What the page can show and start | [`gatheringActivities.js`](../../../frontend/src/composition/gatheringActivities.js) |
| The piano in a gathering | [`GatheringScreenListener.jsx`](../../../__app_modules/learning/piano/browser/PianoKiosk/GatheringScreenListener.jsx) |
| Calls, and what is open during one | [`__capabilities/calling/`](../../../__capabilities/calling/) |
| Chess: play, watch, show on a screen | [`__app_modules/games/chess/`](../../../__app_modules/games/chess/), page `/chess/friends`, [Live chess](../gaming/live-chess.md) |
| Lessons and visits | [`__app_modules/learning/instruct/`](../../../__app_modules/learning/instruct/), [Instruct](../learning/instruct.md) |
| Programs | [Agenda](../household/agenda.md), [Showrunner](../household/showrunner.md) |

### How a page follows one

- It starts a gathering or joins one, and keeps the `visit` it gets. A visit is one screen. It is a handle, not a secret.
- It reads `GET /api/v1/gatherings/:id?visit=` when the live topic `gathering` says `changed`, and every five seconds. The
  topic carries the id and a number. The answer is the whole snapshot, as that screen may see it.
- `screen` in the answer tells it what to open. Its number changes only when that activity comes to the screen, so a page
  obeys each number once.
- It reports use and readiness with `POST /:id/seen`. A person is ready or not as the screen of theirs that said so last.
  A screen that has not been seen for 30 seconds no longer counts, and with none that said anything the person is ready.
- A refusal is a 400, 404 or 409. The routes are in
  [`api.contract.yml`](../../../__capabilities/gathering/api.contract.yml).

### The page

`/chess/friends` starts one. Somebody who waits for a player at the piano can be asked to play, or to **Stay together**:
then both come into a gathering, with that game open. A game that is already being played stays outside, because its
players cannot change. When the offer is withdrawn or taken first, the page says so, and no gathering and no other game stays
behind.

`/gathering/:id` shows who is here, what is open and what can be started. Whoever is signed in comes in as themselves, and
anybody else gives a name. It never asks for a sign-in. The page remembers its place for as long as the browser tab is open.

- The app that is open draws itself in the page's stage. Chess shows its seats until both are taken, and then the same board
  as `/chess/friends`, to play on or to watch.
- It says when a player who has a seat is not ready, and when the connection is lost. What was on the screen stays there.
- Somebody with no screen seen for 30 seconds is marked as away. A seat they have stays theirs, and they are not offered a
  new one.
- Somebody who cannot come in is told why, and can try again. After a lost connection the page tries by itself.
- **Finish** puts away what is open, or ends the gathering for everybody.

To add an activity to the page, write its view in the app that owns it and add a line to `gatheringActivities.js`.

### The piano

The piano finds its gathering by itself. The list of open gatherings has no names, so it comes in to each one as a
screen without a person, to see who is there. It does this with its own device id, so only the piano itself follows a
gathering, and never a browser that shows the piano's page.

Something in progress holds the piano, a game and a lesson alike: it is open, its player has a seat in it, it has begun and
is not over, and somebody else with a seat in it is not away. Whoever only watches does not count. `isInProgress` is the one
place that says so, and it goes by the `state` in an activity's view: `waiting` before it begins, `over` afterwards.

- While something is in progress in the piano's gathering, the piano stays there.
- Otherwise it goes to the newest other gathering where something is in progress.
- When there is none, it stays where its player holds a seat in something that is not over. Without one it goes to where they
  hold one, or else to the newest gathering they are in.

So a game whose other player is gone is left only for somebody who is really there. Leaving it does not end it: the piano
can come back to it until chess's own rules end it.

In a gathering:

- It opens what `screen` names, silencing whatever was playing. A child who goes somewhere else afterwards is left alone,
  also when the page is loaded again. A fresh start of the app may go back to the game.
- The school lock and the exercise before a match stay in front of the game. The piano says that its player is not ready while
  the lock is up. When the exercise has been played it says so, and the gathering remembers it, so the same game never asks
  for a second one. The next game does.
- While its player is at the lock or the exercise, the piano keeps their place, so the game does not end for a player who
  stays away.
- Leaving the game's screen does not leave the game, and neither does another child who chooses their name on the piano.
  Outside a gathering it does.
- An early pass is for one game on the screen. It ends when its game is left for a lesson.

### How long it lasts

A gathering ends four hours after the last input or move. An open page alone does not keep it. Each one is saved in
`household/state/gatherings/<id>.yml`. The file is deleted at the end, also when that end comes while the station is off. A
damaged file is left as it is, and the other gatherings still come back. Chess keeps no copy of a finished game, so a game
cannot be counted twice.

### Who may do what

A request may see and do what the way it came in allows, each time anew. `mayChange` is the one place that says who may
change what: everybody at home, and nobody outside yet. Somebody outside can join by name and watch. They cannot be a
person who is here from home, use a visit from home, start a gathering, or keep one open. When somebody at home joins as a
person from outside, that person's screens outside are out.

A gathering holds 40 screens and 20 people (`GATHERING_LIMITS`). At the limit, screens nobody has used for five minutes go
first, and then, for somebody at home, screens outside.

A gathering that cannot come back after a restart lets go of its games without ending them, and the players can go on.
