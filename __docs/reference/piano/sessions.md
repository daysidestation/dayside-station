# Piano sessions

A session is one sitting at the piano, as a recorder heard it. The station keeps a summary of each and shows it in the Lifelog of the person who played.

## Rules

- The recorder gives the session its ID (a UUID) when the first note arrives. Sending it again replaces it, so a retry after a lost connection never makes a second one.
- A recorder never says who played. A `player` field sent with a summary is ignored, and nobody is guessed from the account the computer is signed in to.
- A person marks a session as their own, and can undo that. They cannot mark one for somebody else, nor take one that somebody else has marked.
- Only marked sessions are in a Lifelog, on the day they began in that person's time zone. Unmarked ones are in nobody's.
- MIDI history from a kiosk (`PUT /users/:userId/history/…`) is separate and makes no session, so a kiosk hearing the same playing adds no second entry.

## Routes

Both need `piano.control`. The [contract](../../../__app_modules/learning/piano/api.contract.yml) has the fields and examples.

| Route | Body | Does |
|---|---|---|
| `PUT /api/v1/piano/sessions/:sessionId` | `started`, `lastPlayed`, `notes`, `instrument?` | Keeps or replaces the summary, with its player |
| `PUT /api/v1/piano/sessions/:sessionId/player` | `mine` | Marks or unmarks it for the signed-in person |

## Where it lives

- `history/piano-sessions/YYYY-MM.yml` in the household folder, by the UTC month a session began in (`YamlPianoSessionStore`).
- `PianoSessions` holds the rules. The Lifelog reads through its `read({ username, from, to })`, and `PianoExtractor` turns the result into the `piano` source (category `music`).
- The Mac's side is `PlayedSessions.swift` in `macos/PianoRecorder`.
