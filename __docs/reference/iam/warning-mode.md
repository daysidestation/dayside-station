# IAM warning mode

Warning mode shows what full enforcement would refuse, without refusing it. Use
it before turning enforcement on. Every request is answered by today's checks.
Afterwards the full access rules judge the same request, and a request that
worked but would have been refused is logged.

## The switch

```sh
node tools/cli/iam-rollout.mjs warn on      # or: warn off, warn status
```

In a Docker install, run it inside the app's container, so it changes the live data:
`docker exec CONTAINER node tools/cli/iam-rollout.mjs warn off`.

The running server notices within 15 seconds, without a restart. Warnings need no
pinned release, member list or saved policy.

`warn on` is the same as `mode warn`, and `warn off` the same as `mode off`. The
[access mode](access-mode.md) names this switch together with the pinned release, and Admin
reads and sets it through `/api/v1/admin/access/mode`.

Warnings are a flag of their own. `on` and `off` without `warn` set the access
policy itself, which also guards Admin and Finance in a house that has not been
enrolled. Switching warnings never changes that setting.

| Policy | Warnings | Who decides requests | Logs would-be refusals |
|---|---|---|---|
| `on` or `off`, no release pinned | off | Today's checks | No |
| `on` or `off`, no release pinned | on | Today's checks | Yes |
| `on`, release pinned | either | The access rules | Refusals are real; see [observability](../../runbooks/iam-observability.md) |

## What it judges against

A saved member list and policy are used when they exist. Otherwise the judge uses
the ones the migration would propose: members from the current profiles, and the
starter policy with every permission's default roles. Saving a policy changes the
warnings within a few seconds, so roles can be corrected while warning mode runs.

## The log

| Event | Meaning |
|---|---|
| `iam.warning.started` | Judging began. Gives the number of routes and members. |
| `iam.warning.would_refuse` | The first of a kind. Kinds differ by route, permission, reason, caller, roles, device and app. |
| `iam.warning.repeated` | Every ten minutes, how often a known kind came back. |
| `iam.warning.summary` | Every ten minutes, even with no refusals: requests checked, would-be refusals, unchecked and failed. |
| `iam.warning.judge_failed` | A request could not be judged. It was still answered normally. |
| `iam.warning.unavailable` | The judge could not start. The house runs as with `off`. |

| Reason | What fixes it |
|---|---|
| `sign_in_required` | Someone used the app without signing in, on a route only people may use. |
| `sign_in_or_enrolled_device_required` | Sign in, or enroll the screen. |
| `needs_enrolled_device_or_service` | Issue the device or service its credential. |
| `not_on_the_service_list` | A [background service](background-services.md) used its key for a call its list lacks. Add the call in code, or stop the service making it. |
| `not_open_to_this_screen` | A paired screen asked for something outside its areas. `screenArea` names the area to add. With no area, enforcement will refuse it. |
| `not_permitted` | A signed-in member lacks the permission. Give it to one of their roles. |
| `no_rule_for_route` | The route has no reviewed permission. |
| `no_permission_for_topic` | A live-update topic has no row in the [topic table](live-updates.md). Roles and enrollment cannot fix this: the topic needs one in code. |
| `rules_unavailable` | The rules could not decide, and enforcement would answer 503. |

`screenArea` names the [shared screen area](shared-screens.md) that would allow the
request once the screen is enrolled. `any` means every enrolled screen has it. No
value means enrollment does not help.

Entries hold route patterns, permission and role names, a device label and the app. A request made by a
program and not a page has the kind of program there: `program:android`, `program:player`, `program:script`, or
`browser` when a page did not say which it was.
They never hold a person's name, an address with its values, a body or a credential.

To see what remains, group by kind in the log store:

```
_time:24h _msg:"iam.warning.would_refuse" | stats by (data.permission, data.reason, data.caller) count() n | sort by (n desc)
```

## When it is safe to turn enforcement on

Leave warning mode on for at least a week, so weekly routines are seen. Every
remaining kind should be one you want refused, `unchecked` and `failed` in the
summary should be understood, and the summary must be present for the whole
period. Then follow the [rollout runbook](../../runbooks/identity-access-rollout.md).

## What it does not cover

- Requests with a proof only their handler can check (screen pairing, contract-only
  meeting and phone tag routes) count as `unchecked`.
- Scheduled jobs, command-line tools and MQTT inputs are not judged.
- Roles that limit photos and films are not applied, so hidden items are not listed.
- A play from a paired screen is checked for its area, not for
  what is being played. [Playback rules](content-limits.md#playback-rules) are not applied. This matters only
  for a person or screen that has rules.
- A request already refused today is not logged. A device that is refused now, such as a
  phone with no key, never appears here. Try one real action on each device as well.
- Enforcement also asks for a secure connection, a recent sign-in for some changes
  and the right address. Warning mode does not report those.
- A connection that stays open, such as an event stream, is judged when it closes.
