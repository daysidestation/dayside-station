# Access mode

The access mode is one name, `off`, `warn` or `enforce`, for states the installation
already has. It adds no behaviour and no stored field, and it is installation-wide.

| Existing state | Mode | A request the rules would refuse |
|---|---|---|
| Warnings off, no pinned release | `off` | Answered at home, else by today's checks; nothing logged |
| Warnings on, no pinned release | `warn` | Answered at home, else by today's checks; a [warning](warning-mode.md) is logged |
| Pinned release, scoped sessions in every household | `enforce` | Refused |

In `off` and `warn` nobody at home is refused for who they are. [Who may refuse](warning-mode.md#who-may-refuse) lists the exceptions.

The mode reads two places:

- `warn` in `system/auth/iam-rollout.yml`, the switch record.
- `iam.release_revision` and `iam.households.<id>.sessions` in `system/config/auth.yml`. These are
  start-up settings. A pinned release with scoped sessions wins over the warning flag.

Reading the mode writes nothing to either place, so a server start changes nothing.

`enforce` says the installation is pinned and scoped: today's checks no longer answer. Whether
the access rules themselves decide is in the checklist (`enforce.ready` from the API). With the
policy switch off the release's baseline rules decide, and with a release that is not verified
for the running build every request is answered 503.

## Warn and enforce side by side

| | `warn` | `enforce` |
|---|---|---|
| Somebody at home the rules would refuse | Served, and logged | Refused |
| Who decides | [Today's checks](warning-mode.md#who-may-refuse) | The access rules |
| What the saved policy does | Only judges, after the answer is sent | Decides |
| A screen that names itself and is not paired | Is that screen | Needs its paired key |
| Rewards on a page with nobody signed in | Shown at home, refused outside | Need a paired screen or a sign-in |
| [Pairing a screen](../core/network-exposure.md) from another origin | Goes on, and is logged | 403, except for Dayside Dispatch's own id |
| Admin, Finance and Instruct | The [live browser policy](browser-policy.md) | The access rules |
| Turned on by | Admin or `mode warn`, within 15 seconds | The [activation procedure](../../runbooks/identity-access-rollout.md) and a restart |
| Turned off by | Admin or `mode off`, within 15 seconds | The same procedure |
| Where to see what was refused | [`iam-rollout.mjs report`](warning-mode.md#the-report) or Admin's Access view | [Decision observability](../../runbooks/iam-observability.md) |

These refuse in both, because they are not about who is asking: a page of another website, plain
HTTP where screens pair, a wrong key or code, and a caller outside the house with no sign-in, for
the apps behind the outside door.

## Writing a check that follows the mode

**A check that refuses somebody for who they are must let them through in `off` and `warn`.** One
that ignores the mode refuses people in a house that was told nobody would be.

1. Declare the permission and leave the answer to the access layer. It follows the mode, and its
   would-be refusals are in the report.
2. A check that runs before the access layer is told the mode by `app.mjs`, as `stationIngress`
   is: `{ enforce: false, logger }` lets the request through and logs what it would have refused.
   Its default is `enforce: true`, so a caller that forgets to say gets the strict check.
3. A router whose answer needs a proof that only `enforce` supplies reads `req.accessEnforced`.
4. Test both: the request passes and is logged in `warn`, and gets 403 in `enforce`.

**A check of its own is not in the report.** Pairing logs `access.station.would_refuse` with the
step and the origin, at most 20 a minute. Before activation, look for it in the log store. Each
origin there will be refused under `enforce`. A Dispatch installed before it had a fixed id shows
up this way: remove it from the browser, load it again and pair it again.

## What the mode is not

- **`enabled`** in the switch record is not part of the mode. It is the
  [live browser policy](browser-policy.md): with `enabled: true`, Admin, Finance, Instruct, the
  sessions list and invitation creation refuse anyone but an administrator, in every mode. Setting
  the mode never changes it. Its own command is `iam-rollout.mjs on | off | status`.
- **`live`** in the switch record is the [live-connection switch](live-updates.md). Setting the
  mode never changes it. Its own command is `iam-rollout.mjs live on | off | status`.

## The command

```sh
node tools/cli/iam-rollout.mjs mode status   # or: mode off, mode warn
```

In a Docker install, run it inside the app's container, so it changes the live data:
`docker exec CONTAINER node tools/cli/iam-rollout.mjs mode status`.

| Command | Effect |
|---|---|
| `mode status` (or `mode`) | Prints `Mode <mode>` and, below it, the switches as saved. Writes nothing. |
| `mode off` | Writes `warn: false`. Every other field of the record stays as it was. |
| `mode warn` | Writes `warn: true`. Every other field of the record stays as it was. The running server then [saves the household's policy](warning-mode.md#what-it-judges-against) if it has none. |
| `mode enforce` | Sets nothing. Prints the [activation procedure](../../runbooks/identity-access-rollout.md) and what it still needs. Exit code 1. |

The command itself saves no policy: the server does, as its judge starts. Running `mode warn`
again on an installation already in `warn` changes nothing.

`off` and `warn` take effect in the running server within 15 seconds, without a restart. On an
installation in `enforce`, `mode off` and `mode warn` change nothing and exit 1: enforcement is
entered and left only by the activation procedure.

A house with no switch record runs as if it said `enabled: false`. The first `mode off` or
`mode warn` creates the record with that value spelled out.

`warn on`, `warn off` and `warn status` keep working. `warn on` is `mode warn` and `warn off` is
`mode off`, and each prints its equivalent.

## The Admin API

Both routes are on the Admin router, behind Admin's own guard. Their permissions are
`access.policy.read` and `access.policy.write`. Setting the mode also needs a proven
administrator: a session admitted by the browser policy (`enabled: true`) or by scoped sign-in.

| Request | Answer |
|---|---|
| `GET /api/v1/admin/access/mode` | `200 { mode, live, enforce: { ready, missing, procedure } }` |
| `POST /api/v1/admin/access/mode` with `{ "mode": "off" }` or `{ "mode": "warn" }` | `200 { mode }` |
| `POST` with `{ "mode": "enforce" }` | `409 { code: "enforce_needs_activation", missing, procedure }` |
| `POST` with any mode, on an installation in `enforce` | `409 { code: "enforce_active", procedure }` |
| `POST` with anything else | `400 { code: "invalid_mode" }` |
| `POST` where Admin trusts the house network (browser policy off, no scoped sign-in) | `403 { code: "administrator_required" }` |
| The switch record cannot be read or saved | `503 { code: "mode_unavailable" }` |
| The record changed while it was written | `409 { code: "changed_concurrently" }` |

- `mode` is `off`, `warn` or `enforce`.
- `live` is `on` or `off`, the live-connection switch as saved.
- `enforce.missing` lists what the activation procedure still needs: a pinned release, scoped
  sessions in each household, a release verified for the running build, and the policy switch on.
  `enforce.ready` is true when the list is empty. `enforce.procedure` is the runbook's path.
- A change is logged as `iam.mode.changed` with `from` and `mode`.

With the browser policy on (`enabled: true`) or with scoped sign-in, a caller with no session
gets 401 and a member who is not an administrator gets 403, reading or writing, and nothing is
read or written for them. With the browser policy off, Admin's role check decides who reads the
mode, as it does for every other Admin route, and nobody sets it through the API: use the
command.
