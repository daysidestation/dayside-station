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

No code holds a gathering as a whole. Each activity keeps its own people, seats and screens, by its own rules. In chess,
the player at the piano offers the game and whoever joins takes the other seat; a game whose player stays away ends; and
after a restart the piano hands the game back.

| Piece | Entry point |
|---|---|
| Calls, and what is open during one | [`__capabilities/calling/`](../../../__capabilities/calling/) |
| Chess: play, watch, show on a screen | [`__app_modules/games/chess/`](../../../__app_modules/games/chess/), page `/chess/friends`, [Live chess](../gaming/live-chess.md) |
| Lessons and visits | [`__app_modules/learning/instruct/`](../../../__app_modules/learning/instruct/), [Instruct](../learning/instruct.md) |
| Programs | [Agenda](../household/agenda.md), [Showrunner](../household/showrunner.md) |
