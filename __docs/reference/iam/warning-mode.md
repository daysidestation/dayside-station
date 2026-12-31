# Warning mode

In the `warn` [access mode](access-mode.md) nobody at home is refused for who they are.
The saved policy only logs warnings about requests that would fail under Enforce.

## Who may refuse

One place says who is at home: [`pairAhead.mjs`](../../../__backend/src/5_composition/access/pairAhead.mjs)
sets `req.openAtHome` on every request, before any check. It is true for a caller on the
house network, and for a page whose own paired key proves which screen it is, whichever
way it came in. It is false for another site's page, and it is not set under Enforce.
`req.accessEnforced` is false in `off` and `warn`: a router whose answer needs a proof that only
Enforce supplies (Rewards) reads it.

At home, in `off` and `warn` alike:

- A page that names a declared screen is that screen, paired or not. A page that names none is served too.
- Signing in takes nothing away.
- A device that reports no activities answers 404, which is no refusal.

What is still refused there, in every mode:

| Refused | Why |
|---|---|
| Admin, Finance, Instruct, the sessions list, invitations | The [live browser policy](browser-policy.md), a switch of its own |
| A caller outside the house without a sign-in, for the apps behind the outside door | They are not at home |
| Another site's page, pairing a screen over plain HTTP, a wrong key or code, a bad path | Not about who is asking |
| An activity report on a lease the server no longer holds, 403 with `ACTIVITY_LEASE_LOST` | Not about who is asking. A restart ends every lease, so each screen gets this once and opens a new one |
| Actions a route keeps for one person, a grown-up or an administrator | Listed for review in `access-refusals.json` |

**A route has no 401 or 403 of its own.** Declare the permission and let the access layer
decide. `npm run audit:refusals` compares every line outside that layer that names a 401
or 403 with the reviewed lines in `tools/scripts/access-refusals.json`, before each push and in CI.
A new or changed one fails. It reads text, so it does not see a status computed elsewhere.

A check that has to run before that layer follows the mode itself: see
[Writing a check that follows the mode](access-mode.md#writing-a-check-that-follows-the-mode).

For HTTP requests the warning system observes, responses of 400 or higher
count as **Already refused by a route**. This includes other errors, such as
a missing resource. See [live updates](live-updates.md) for connection checks.

## The switch

```sh
node tools/cli/iam-rollout.mjs mode warn      # or: mode off, mode status
```

In a Docker install, run it inside the app's container, so it changes the live data:
`docker exec CONTAINER node tools/cli/iam-rollout.mjs mode status`. An administrator
switches the same thing on the Overview of Admin's Access view.

The running server notices within 15 seconds, without a restart. Warnings need no
pinned release and no member list. The household's policy is saved as warning mode
starts, if it has none.

`warn on`, `warn off` and `warn status` are the same switch under its older name.

Warnings are a flag of their own. `on` and `off` without `mode` or `warn` set the
[live browser policy](browser-policy.md), which guards Admin and Finance in a house
that has not been enrolled. Switching warnings never changes that setting.

| Mode | Who decides requests | Logs would-be refusals |
|---|---|---|
| `off` | Today's checks | No |
| `warn` | Today's checks; nobody at home is refused | Yes |
| `enforce` | The access rules | Refusals are real; see [observability](../../runbooks/iam-observability.md) |

## What it judges against

The saved household policy, and the people on the member list.

**The policy is saved when warning mode starts.** A household with no saved policy
gets one as the judge starts: on the change to `warn`, and when a server starts in
`warn`. It is the starter policy for the permissions this build declares, saved as
revision 1 with the history entry `seeded from profiles and declared defaults`. From
then on the judge and Admin read that one saved policy, and an administrator edits it
through the [policy routes](administration.md#policy-operations).

- A policy that is already saved is never replaced: not by entering `warn` again, not
  by a restart, and not after the mode has been `off` in between.
- A build that declares a permission the saved policy does not mention adds that
  permission's default grants as a new revision, reported as `iam.policy.defaults_added`
  and shown in the history. Every permission the policy does mention is left as saved.
- Saving it changes no verdict. It is the policy the judge proposed until then.
- A published change reaches the judge within five seconds.
- A policy that cannot be saved is reported once as `iam.policy.seed_failed`. The judge
  keeps using the proposed one and tries again every 15 seconds.
- In `off` nothing is saved.
- A saved grant whose permission this build no longer declares is left out as the judge
  and Admin read the policy, and reported as `iam.policy.retired_grants_ignored`. It is
  dropped from the file the next time a change is published. With enforcement on, such a
  policy is refused whole, as before.

**The member list is not saved.** Until enforcement imports it, the judge reads people
from their profiles, as the import would list them: a new member shows within a minute,
and the import finds nothing in its way. A saved member list is used when there is one.
The roles on a profile ("Assigned Roles") are what today's checks read. They give
nobody anything in the access rules, and the [access model](access-model.md) shows
them beside the policy's roles.

Only the installation's own household is seeded. The pairings of shared screens and the
keys of background services are not touched.

## The log

| Event | Meaning |
|---|---|
| `iam.warning.started` | Judging began. Gives the number of routes and members. |
| `iam.warning.would_refuse` | The first of a kind. Kinds differ by route, operation, permission, reason, caller, roles, device and app. |
| `iam.warning.repeated` | Every ten minutes, how often a known kind came back. |
| `iam.warning.unchecked` | Every ten minutes, counts by route and reason for requests and live messages without a separate Warn decision. |
| `iam.warning.summary` | Every ten minutes, counts since the preceding summary, including intervals without refusals. Each available HTTP breakdown travels with its count. |
| `iam.warning.kinds_capped` | Once, when 2,000 kinds are listed. Later kinds are counted in the summary and not listed. |
| `iam.warning.judge_failed` | A request could not be judged. It was still answered normally. |
| `iam.warning.unavailable` | The judge could not start. The house runs as with `off`. |
| `iam.policy.seeded` | The household's policy was saved for the first time. Gives the revision and the number of grants. |
| `iam.policy.seed_failed` | The policy could not be saved. The judge uses the proposed one and tries again. |
| `iam.policy.defaults_added` | A build declared new permissions and their default grants were added to the saved policy. Gives the new revision and the number of grants. |
| `iam.policy.retired_grants_ignored` | The saved policy holds grants for permissions this build does not declare. |

Warn counts HTTP errors from matched routes and from the Admin and Finance
entry checks. If an entry check ends the request, only the total and status
bucket increase. There is no matched API to list. If the check lets the
request through, only the route can count its response. Warn skips the
policy comparison for these errors. The summary splits
`alreadyRefused` into five counters for that interval. A response code
alone cannot identify the cause. For example, a 409 can mean the screen
state changed while a command was in flight.

| Summary field | HTTP status |
| --- | --- |
| `alreadyRefused401` | 401 Unauthorized |
| `alreadyRefused403` | 403 Forbidden |
| `alreadyRefused409` | 409 Conflict |
| `alreadyRefusedOther4xx` | All remaining 400–499 responses |
| `alreadyRefused5xx` | 500–599 |

In **Warnings → Not covered**, open **Already refused by a route** to
see household counts by status. The text report shows the same breakdown.
Older summaries still contribute to the total. If any interval lacks reliable
detail, both reports mark the breakdown unavailable. A recorded zero means
the server counted no responses of that kind.

Each summary can include `alreadyRefusedRoutes` and `failedRoutes` as JSON
strings. Each encodes up to 100 rows within 16 KiB, drawn from the first 500
distinct HTTP patterns seen for that outcome during the interval. The fields
carry only the operation ID when known, method, mounted pattern and count.
Requests contribute to the totals even when the pattern is unavailable or
the list is full. Counters reset with each summary. A request URL, parameter
value or caller identity has no place in these fields.

The [Admin report](access-model.md) adds these counts across the selected
period. A missing or malformed breakdown leaves its requests in the unlisted
count. A lost summary can lower the total itself. Check the report's gaps
and completeness before interpreting a quiet period.

| Reason | What fixes it |
|---|---|
| `sign_in_required` | Someone used the app without signing in, on a route only people may use. |
| `sign_in_or_enrolled_device_required` | Sign in, or enroll the screen. |
| `needs_enrolled_device_or_service` | Issue the device or service its credential. A phone that polls its inbox with the token of an older build, and not a key it was enrolled with, is reported here. |
| `not_on_the_service_list` | A [background service](background-services.md) used its key for a call its list lacks. Add the call in code, or stop the service making it. |
| `not_open_to_this_screen` | A paired screen asked for something outside its areas. `screenArea` names the area to add. With no area, enforcement will refuse it. |
| `not_permitted` | A signed-in member lacks the permission. Give it to one of their roles. |
| `assignment_role_unavailable` | Check the requested role. It must have at least one assignable permission on the installed routes. |
| `host_required` | The person has `gaming.write`. A game host must start a seated game or a game for anyone else. A player can start an unseated game for themselves. |
| `meeting_device_grant_required` | The person has the action but lacks an explicit grant for that meeting destination. Review the grant for that device. |
| `device_review_pending` | The device contract declares the route. Contracts are on and the station found neither a review nor an activation record. Check the enrolled phones and [complete the NFC review](api-contracts.md#nfc-activation-and-rollback). The two meeting permissions remain available during review. |
| `no_rule_for_route` | No active rule covered this request. Check whether the rule is installed and active before declaring a new one. Older events also used this reason for pending device reviews. The route alone cannot tell you which happened. |
| `no_permission_for_topic` | A live-update topic has no row in the [topic table](live-updates.md). Roles and enrollment cannot fix this: the topic needs one in code. |
| `rules_unavailable` | The rules could not decide, and enforcement would answer 503. |

### For whom

Each `would_refuse` and `repeated` event says who asked and what for, in the ids the
[access model](access-model.md) uses. Follow the caller link to their page
and the operation link to the exact entry in [Actions](access-model.md#actions-in-admin).

| Field | Holds |
|---|---|
| `callerKind` | `person`, `screen`, `service`, `program` or `anonymous` |
| `callerId` | The member id, the paired screen's id or the service's id. Absent for `program` and `anonymous`. |
| `roles` | A person's roles |
| `operationId` | The route's operation id in the contracts, with its variant after `~`; where a route has several variants, the one this request selected. Absent when the request selected none, for a route no contract names, and for live updates. |
| `route` | The route pattern, or `WS connect`, `WS subscribe <family>`, `WS send <name>` |
| `permission`, `reason` | The permission asked for, and the reason from the table above |
| `policyRevision` | The revision of the policy the request was judged by. On `repeated`, the latest. |
| `catalogVersion` | A digest of the declared operations and permissions judged by. It starts with `warn-` and is not comparable with the enforced catalog's version. Absent when only live updates are watched. |

A person is named by member id and never by display name. `WARN_WITH_MEMBER_ID` in
`AccessWarnings.mjs` turns that off: people are then reported by their roles only. Somebody
signed in whose profile has no account is a `person` too, and is refused everything under
enforcement.

A caller with no id is still a kind of its own and is counted like any other. `anonymous`
is nobody signed in, including a device that only claims a name in a header: the claim is
kept in `device` and is not an id. `program` is the same with no page behind it.

A kind is the fixed list of fields above together with `needs`, `caller`, `device`, `app`
and `screenArea`. No address with its values, request id, credential or body is part of
it. `policyRevision` and `catalogVersion` are not either, so saving a policy does not start every kind again.
`callerId` comes only from the member list, the pairings and the service list, so it adds
no more kinds than there are callers. Three parts are short labels the request chooses:
the device name it claims, the page that asked, and the name of a live topic or message.
A caller that varies them makes new kinds, which is why the list stops at 2,000.

### What the summary counts

| Field | Counts, since the last summary |
|---|---|
| `checked` | Requests and live messages the judge looked at |
| `wouldRefuse` | Those it would refuse |
| `unchecked` | Requests and live messages observed without a separate Warn decision. These are included in `checked`. |
| `failed` | Those the judge broke on |
| `alreadyRefused` | Responses of 400 or above from a matched route or the Admin or Finance entry check. These requests stay out of `checked`. Other refusals before a route matches remain outside the count. |
| `kinds`, `listIsFull` | How many kinds are listed, and whether the list is full |
| `live` | The live switch, `on` or `off`. With `off`, live connections stay open to the home network under enforcement and outside the rules. |
| `policyRevision`, `catalogVersion` | The revision and the catalog judged by. `iam.warning.started` carries the catalog too. |

The `iam.warning.unchecked` event counts each route and reason separately.
`count` is the change since the last summary. `total` is cumulative for that pair.
Use the summary for the full count, since the route list is bounded. The two
live reasons each have a reserved counter even when the route list fills.
No caller, topic, connection ID or message content is stored in these counts.

| Reason | Meaning |
|---|---|
| `route_check` | The route checks its own proof, such as a station challenge or session. |
| `connection_check` | The live bus checks the connection or call itself. |
| `missed_start` | Warn did not see the connection open. Review these separately to detect gaps in observation. Each affected subscription or send adds one to the count. |
| `unknown` | Warn could not identify a check. For example, it could not resolve the session scope or read the list of assignable roles. |
| `null` in the report | The old log line recorded no reason. |

`screenArea` names the [shared screen area](shared-screens.md) that would allow the
request once the screen is enrolled. `any` means every enrolled screen has it. No
value means enrollment does not help.

Entries hold route patterns, operation ids, permission and role names, the caller's id, a device label and the
app. A request made by a program and not a page has the kind of program there: `program:android`,
`program:player`, `program:script`, or `browser` when a page did not say which it was.
They never hold a display name, an address with its values, a body or a credential.

## The report

```sh
node tools/cli/iam-rollout.mjs report --since 3d            # or 90m, 24h; at most 7d
node tools/cli/iam-rollout.mjs report --since 1d --json
node tools/cli/iam-rollout.mjs report --log-store http://HOST:9428
```

It reads the warning events back from the log store and prints every kind of would-be
refusal under its caller, with its count, route, reason, permission, operation, and when it
was first and last seen. It then groups them by route. The "Not judged" section includes the following figures.

- how many requests and live messages Warn observed, how many summaries it wrote, and
  any stretch of more than 25 minutes with no summary.
- `unchecked`, `alreadyRefused` and `failed`, summed over the period, and the live switch
  from the latest summary.
- counts by route and reason, including unnamed rows for live messages.
- what warning mode never looks at, as listed under [What it does not cover](#what-it-does-not-cover).

Only events the server itself logged are read: a page or a device can log an event of any
name, and those are left out.

The log store is the one named by `--log-store` or `DAYSIDE_LOGSTORE`, otherwise the one
the server ships its log to (`logging.remoteSink`), which the command reads from the same
config as the server, the container's environment file included, so
`docker exec CONTAINER node tools/cli/iam-rollout.mjs report` needs no address. When it is not set up or cannot be
reached the command prints why and exits 2, so a report that could not look is never read
as nothing to fix. A period that is not one exits 1.

Events from before warnings said for whom are read too: their caller comes from the older
`caller` and `device` fields, with no member id, and their operation from the route.
`alreadyRefused` and the unchecked routes are "not counted" for a period with only such
events.

Admin reads the same report from `GET /api/v1/admin/access/refusals`
([access model](access-model.md#what-enforcement-would-refuse)).

To ask the log store directly:

```
_time:24h _msg:"iam.warning.would_refuse" | stats by (data.callerKind, data.callerId, data.operationId, data.reason) count() n | sort by (n desc)
```

### Where to start

Admin and the command line suggest a next step for each kind of refusal. The
[JSON report](access-model.md#what-enforcement-would-refuse) includes the same
`classification` and `nextStep`. The suggestions explain recorded events. They never
change permissions, enroll callers or remove requests from the counts.

| Classification | What to check |
|---|---|
| `identity_missing` | An anonymous caller or program reached a sign-in or enrollment check. Verify who should be calling. A claimed device name proves nothing. Live connections need a new handshake after sign-in. |
| `wrong_declaration` | A route lacks a contract or a topic lacks a permission. Older phone reports can also show the superseded `device.write` declaration. Check the contract first, then the credential. |
| `real_refusal` | Review the request against its intended scope. Examples include an area outside a screen's assignment, a service calling beyond its list, and a subscription to every topic. An unfamiliar reason or unavailable rules also requires review. |
| `noise` | Previously, the judge applied a screen check to the public `GET /build.txt` route. Look for repeats after upgrading. The report keeps a service denial under review even on a route often used to test denials. |

An `identity_missing` result describes the check that failed. A log entry alone cannot
tell whether a script has approval to run or a shared screen should show a private
widget. In either case it may be appropriate to stop the request and keep the refusal.

## When it is safe to turn enforcement on

Leave warning mode on for at least a week, so weekly routines are seen. Every
remaining kind should be one you want refused, `unchecked` and `failed` in the
summary should be understood, and the summary must be present for the whole
period. [What is pending](pending.md) lists the rest of what activation needs. Then
follow the [rollout runbook](../../runbooks/identity-access-rollout.md).

## What it does not cover

- A phone key, pairing claim or provider challenge can require proof that only the
  handler can check. Those requests count as `unchecked`. The judge can still check
  the account branch of a meeting and every command on an activated household NFC route.
  See [the route inventory](warning-coverage.md).
- The judge reuses the scoped session and invitation permissions and checks whether a
  requested role can be assigned. It does not execute the handler. A permission verdict
  cannot establish which records will be returned or whether a command will succeed.
- For `POST /api/v1/gaming/sessions`, Warn checks the game host requirement after
  allowing `gaming.write` for a signed-in account. It uses the member's person ID and
  roles, even when the network gives the original request host rights. An empty
  participant list also requires a host. The warning records only the reason alongside
  the usual fields. Other checks inside the game handler remain outside the forecast.
- Scheduled jobs, command-line tools and MQTT inputs are not judged.
- Roles that limit photos and films are not applied, so hidden items are not listed.
- A play from a paired screen is checked for its area, not for
  what is being played. [Playback rules](content-limits.md#playback-rules) are not applied. This matters only
  for a person or screen that has rules.
- A refusal by a route or the Admin or Finance entry check counts toward
  `alreadyRefused` and skips the judge. Other checks that end a request before
  a route matches remain outside the count. A device that is refused now,
  such as a phone with no key, never appears as a kind. Try one real action on each device
  as well.
- Enforcement also asks for a secure connection, a recent sign-in for some changes
  and the right address. Warning mode does not report those.
- A connection that stays open, such as an event stream, is judged when it closes.

## Reproduce the Access walkthrough

Use a fresh disposable Linux checkout with dependencies and Chromium installed,
a built frontend and no local `.env`. Run one installation at a time, separately
from the differential comparison. From the repository root, start the invented
Warn household and wait for `ready` in the first terminal.

```sh
work=$(mktemp -d)
echo "$work"
node scripts/access/e2e/serve.mjs --state "$work/state.json"
```

In a second terminal at the repository root, set `work` to the printed directory.
Choose the focused Actions and warning walk or the full walk. Both edit the
fixture. Stop the server with Ctrl+C and start fresh before another run.
Keep the state, screenshots and `walk.json` private.

```sh
node scripts/access/e2e/walk.mjs --state "$work/state.json" --shots "$work/focused" --only overview,links,view,refusal
node scripts/access/e2e/walk.mjs --state "$work/state.json" --shots "$work/full"
```

Before any edits, the walk checks the invented member’s `camera.get` in
Actions. The member lacks `camera.read`. The actual `GET /api/v1/camera`
returns 200 with a matching `not_permitted` warning. In a separate disposable Warn
trial, `GET /api/v1/automotive/service-types` returned 403 at an earlier
guard without a warning. The [scoped test](../../../tests/isolated/e2e/iamActions.runtime.test.mjs)
checks that route through assignment and removal.

## What warnings cannot tell you

`npm run access:differential` measures the judge against the enforcing stack. It builds
a disposable installation with invented data and sends the
[request set](../../../scripts/access/differential/requests.mjs) with warnings on.
It restarts with the same data and access enforced, then repeats the requests and
compares results. Both the owner and an administrator read the Access index,
filter History to a role and inspect a person's permissions grouped by source.
The school screen pairs with the school area and presents a supervised kiosk session.
It acknowledges the browser command and waits for a permit before reading the roster
or requesting a quiz. It has a separate supervision scope so the earlier stop request
does not lock it. A household account alone cannot satisfy this guard. The teacher
page also exercises a refusal that the judge predicts for the school screen.

Live warnings skip failed requests. In the disposable comparison only, selected
401 and 403 responses also get a separate read-only judgment after a matched route
finishes. Look for `refusalSample: true` in the artifact. The request tag, HTTP
method, mounted route template and permission must all match. The judge's verdict
is compared with enforcement independently of the first response. An unmatched
route or permission stays unchecked. The samples never enter the household's
warning counts or service activity.

In the [first passing CI job](https://github.com/daysidestation/dayside-station/actions/runs/51891878233/job/160436667862), the judge and enforcement agreed on 467 requests. Both allowed 183 and refused 284. The
[original list](https://github.com/daysidestation/dayside-station/blob/f41d2d65f6a8be51b56fe8633a4d596b16b21806/scripts/access/differential/known.json)
explains the other 235. See the [coverage review](warning-coverage.md) for what has changed.
The command fails on any difference outside the current
[known.json](../../../scripts/access/differential/known.json). CI publishes `/tmp/access-differential.json`
alongside `api-contract-coverage.json` in the `api-contract-coverage` artifact. A difference
has `known: false` when its request ID or kind differs from the reviewed entry, or the
enforcing status differs from the recorded status. Any such row fails CI. An agreement
has `known: null`. Check `noLongerDiffer` for entries that no longer match a measured
difference, including requests that now agree. In that run, 229 requests were unchecked
and six involved a 503 response. None had `known: false`, no entries were unused, and
neither `judge_lenient` nor `judge_strict` occurred.

| What the measurement found | Requests | What it means for you |
|---|---|---|
| Refused today as well (401 or 403), and by enforcement | 170 | The judge is silent, and nothing changes. |
| Today's handler answers 400, 404, 409 or 428 before it does anything | 53 | The judge is silent. Enforcement may refuse the same request first, with 401 or 403. |
| Refused today, allowed by enforcement | 2 | A member may list their own sessions (`GET /auth/sessions`). |
| An address that is no household's | 4 | 404 in both, before any access check. |
| A feature the disposable installation lacks (503 today) | 6 | Speech and the agenda rules check were not measured. |

The judge does not execute a handler's side effects. The differential includes the household
owner's and administrator's requests, as well as client logs sent by paired screens and
the playback hub, to catch a handler refusing a caller the judge allowed. The owner activates
the state-gates policy, reads policy and assertions, and records and retracts a sample statement.
The second pass advances the statement revisions because it uses the same data.

The measurement also had to do these things before the two stacks could be compared, and
warning mode assumes each of them:

- The owner and each admin sign in with a second factor. A password alone does not open
  the administration area under enforcement, and the judge takes every session for a strong one.
- The household's owner is made the installation's owner, and the starter policy is saved
  for the installation as well as for the household.
- One household. An installation with two cannot run on today's checks at all, so the
  judge was never measured there. A request for another household was measured only as a
  session sent to an address that is not this household's.

A route with a proof only its handler can check (`unchecked` in the summary) needs a real
phone tag, pairing code or meeting approval. None could be sent with invented data, so
none was measured: try each on a real device.
