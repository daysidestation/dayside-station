# Family selector

A wheel that picks a member of the household: who does a chore, who chooses the film, who goes first.
It is a public screen app, `app:family-selector`, and Party Games embeds it to announce the next
performer in Charades.

Code: `__capabilities/household-identity/browser/FamilySelector.jsx`.

## Using it

Space, Enter, the remote's play button and the left and right arrows all spin the wheel. It turns
for 8 seconds and then shows the winner's picture and name. It needs at least two people; embedded,
one is enough.

People come from `GET /api/v1/gratitude/users`, with their household pictures and initials when a
picture is missing. A host that already has the people passes them in as `members`.

## Options

| Prop | Meaning |
|---|---|
| `winner` | A member's id or name. The wheel spins as usual and stops on that person. A name it does not know means a random pick |
| `exclude` | Member ids to leave out, separated by commas |
| `autoSpin` | Spin once when it opens |
| `members` | The people, instead of the household roster |
| `embedded` | Draw inside another app, without its own keys |
| `onResult`, `onComplete` | Called when the wheel stops, and when the result has been shown |
| `durationMs`, `resultDurationMs` | How long it spins and shows the result |

A content list opens it with a preset winner as `app:family-selector/{member}`.

There is no household configuration, history or weighting. The component accepts `title` but does not
show it.
