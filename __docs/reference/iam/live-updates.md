# Live updates

Pages, screens and sensor programs hear live updates over one WebSocket connection. The
table in [`liveTopics.mjs`](../../../__backend/src/3_applications/auth/liveTopics.mjs) says
who may hear each topic.

**Nothing is refused by this table yet.** [Warning mode](warning-mode.md) uses it to log what
would be refused. Enforcement for live connections still has its own short list of topics.

## Who hears what

A connection is a [paired screen](shared-screens.md), a signed-in person, or nobody. It stays
what it was when it opened.

| In the table | Paired screen | Signed-in adult |
| --- | --- | --- |
| `every` | Every one | Yes |
| An area, such as `fitness` | One that holds the area | Yes |
| `own` | Only for its own device id, such as `device-mix:den` | Yes |
| `parent` | No | Owner, admin or parent |
| `connection` | The bus decides, by the connection or call | The same |
| `server` | No. These are requests to a sensor program | No |

Nobody hears a topic that has no row, and only parents may listen to everything (`*`).

Rows marked `safety` (the emergency lock, the doorbell and the shutdown state) must arrive
even when a permission cannot be decided. Whoever builds enforcement has to keep that.

## Who sends what

`LIVE_SOURCES` and `LIVE_SENDS` in the same file say who may send each message. A message is
known by the `source` a sensor or relay gives itself, otherwise by its topic or type. The
words mean the same as above, except:

- An area needs the right to act there, for example `fitness:use`.
- `own` is a message about the screen itself. Every device id in it must be that screen's.
- `service` is a sensor program or relay with a credential of its own. A person or a screen
  cannot send in its place. None of them has a credential yet, so all of them are reported.

Only the name of a message is logged, never what it says.

## Add a topic

Add a row to `LIVE_TOPICS`, and to `LIVE_SENDS` when a client sends it. The name is the part before the first colon. Ask who may see the
message on a wall, because everyone in the room can. Then run
`npm run test:file -- tests/isolated/api/access/liveTopics.test.mjs`. It fails when code
broadcasts or listens to a topic, by name, that has no row. It cannot see a name built at run time.

## Not covered yet

- Credentials for the sensor programs and the microcontrollers.
- A message the phone app sends over HTTP is judged as an HTTP request only.
