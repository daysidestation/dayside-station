# Parent approvals

A kiosk asks a parent for something State Gates would otherwise deny ("Ask a
parent" on the piano's games lock). The approver's phone shows a card, the parent
answers it with a press the phone signs, and a granted request becomes a State
Gates claim the household policy reads. Nothing outside State Gates decides
whether the capability is on.

Owner: `__capabilities/approvals/server/` (domain, use cases, adapters, API,
composition; `public.mjs` is the only import other owners use). The backend's
composition root wires it in `app.mjs`.

## The flow

1. **Raise.** The kiosk posts `POST /api/v1/approvals/requests`. The request is
   checked against its type (requester device, subject, one open per subject, the
   daily limit), and against the active policy: if the type's entitlement does not
   read its claim from the `approvals` publisher, the raise is refused with
   `TYPE_NOT_WIRED` rather than asking a parent for something that could never
   take effect.
2. **Ask.** For each approver due (the first `quorum`, then one more every
   `escalate_after`, or all at once without it), the service issues a device-trust
   challenge (`approval:decide`, subject the request id, lifetime the request's) for
   each of the approver's devices that holds an active key of the type's strength,
   and sends that device one card. Cards go through `deliveryRequired: 'push-android'`
   and never through Home Assistant. An undelivered card is retried on the next
   tick, at most five times per device.
3. **Decide.** The phone signs `{decision, terms, message}` against the card's nonce
   and posts it to `POST /api/v1/notifications/actions`. The action door asks the
   approvals handler what the press must prove; device trust checks it. An approval
   (Approve, a preset, Options) needs the device key on a `low` tier and the
   biometric key on `high`; a device key where the fingerprint is needed answers
   `BIOMETRIC_REQUIRED`. A deny is a dismissal that grants nothing, so it needs only
   the device key on any tier, also for an unknown request, and is recorded with
   `biometric: false` (`ApprovalActions.proofStrengthFor`). The handler then applies the
   decision: one deny closes the request; approvals count by distinct approver
   until the quorum is met, and the grant takes the shortest of the approved terms.
4. **Grant.** A granted request publishes `<claim_type> = true` for the subject
   with `validUntil` at the end of the terms, the approver as actor (role
   `parent`), and `evidenceRef: approval:<requestId>`. When it runs out the
   service publishes `false`. Each subject has
   one slot per claim type; overlapping grants publish the latest end.
5. **Close.** Other approvers' cards are dismissed by tag (`approval-<requestId>`),
   and the outcome is broadcast on the `approvals` WebSocket topic
   `{requestId, type, subjectId, deviceId, status, terms, validUntil, message}`.
   The [notifier](../../../__capabilities/approvals/server/adapters/NotificationServiceApprovalNotifier.mjs)
   sends the request’s `typeId` as `type` on the wire.

At midnight local time (and at boot) every subject of every type gets a `false`
baseline, so a missing claim never reads as unknown. At boot every open card is
sent again, since challenge nonces live in memory and do not survive a restart.

## Why a literal period

The kiosk reads `piano.games` on the school-day interval instance
(`school-day:YYYY-MM-DD`), the period School publishes. A claim on any other period
would make its own instances, never the one the kiosk reads. So the approvals
publisher writes one assertion per subject on a fixed period,
`{kind: interval, id: approvals-current, startsAt: 0, endsAt: null}`, and the gate
reads it through a literal period in its claim selector. The gate evaluates on
whatever period its other evidence brings, and the approval claim is read the same
way on all of them. The `validUntil` on the assertion is what ends a grant; the
State Gates boundary timer re-evaluates at that moment.

The instance on the `approvals-current` period itself is evaluated too (no School
claim there, so it is degraded); consumers that read the school-day instance never
see it.

## Household config

Approval types live in `household/state-gates/approvals.yml` (config key
`state-gates-approvals`). The file is re-read on each use; an invalid edit is
logged once as `approvals.config-invalid {code: APPROVALS_CONFIG_INVALID, errors}`
with each YAML path, and the last valid config stays in force. Without the file
there are no types and every raise answers `UNKNOWN_TYPE`.

| Key | Required | Meaning |
|---|---|---|
| `schema` | yes | `dayside.approvals/v1` |
| `approver_groups.<name>` | no | A list of user ids, named for `approvers` |
| `request_types.<id>` | yes | One type per id (`[a-z0-9.-]`) |
| `.label` | yes | What the card says is asked: "<learner> is asking to <label>" |
| `.entitlement` | yes | The State Gates capability the grant opens (`piano.games`) |
| `.claim_type` | yes | The boolean claim the approvals publisher writes; the entitlement's gate must read it with `publisher: approvals` |
| `.subjects` | yes | User ids who may be asked about |
| `.requesters` | yes | Device ids (devices.yml) that may raise this type |
| `.approvers` | yes | A group name or a list of user ids; their phones are their devices with `owner:` set to them |
| `.quorum` | no, 1 | Distinct approvals needed; at most the number of approvers |
| `.escalate_after` | no | ISO duration; ask the next approver after it. Without it everyone is asked at once |
| `.tier` | no, `low` | `low`: the device key signs. `high`: the biometric key signs an approval; a deny is signed by the device key on either tier |
| `.requires_unlock` | no, true | The phone asks for unlock before signing a `low`-tier approval. A `high`-tier approval's fingerprint prompt runs over the lock screen instead, and a deny never asks |
| `.expires_after` | no, `PT20M` | How long the request stays open, at most `P1D` |
| `.on_expiry` | no, `deny` | What an unanswered request becomes (`deny`) |
| `.deny_message` | no, `optional` | `off` (Deny is a button), `optional` or `required` (Deny is a reply, 200 characters) |
| `.attention` | no | `{level, vibration}` as for any push; default `full-screen`, `double`. The phone opens an approval full screen whatever level is set; Do Not Disturb, the phone's `push.attentionMax` and the Full-screen alerts grant can still lower it |
| `.limits.open_per_subject` | no, 1 | Open requests per subject |
| `.limits.per_day` | no | Requests per subject per local day |
| `.conditions.default_terms` | yes | What Approve grants: `{minutes: N}` or `{until: end_of_day}` |
| `.conditions.presets` | no | Up to three `{id, label, terms}`, each a button on the card (id `[a-z0-9-]`, 16; label 20) |
| `.conditions.custom` | no | What the Options sheet offers: `minutes`, `until`, `scope` |
| `.conditions.minutes` | with `custom: minutes` | `{min, max}` for the picker |

The State Gates `policy_revision` must go up by one on every change to
`state-gates/config.yml`, or the new graph is refused.

## API

| Call | Answers |
|---|---|
| `POST /api/v1/approvals/requests {type, subjectId, deviceId?, item?, note?}` | 201 `{requestId, status, expiresAt}`; 400 `BAD_REQUEST`; 403 `REQUESTER_NOT_ALLOWED`, `SUBJECT_NOT_ALLOWED`; 404 `UNKNOWN_TYPE`; 409 `ALREADY_OPEN`, `LIMIT_REACHED`; 503 `TYPE_NOT_WIRED` |
| `GET /api/v1/approvals/requests/:id` | `{requestId, type, subjectId, deviceId, item, status, terms, message, decidedBy, raisedAt, expiresAt, validUntil}`; 404 `REQUEST_UNKNOWN` |
| `GET /api/v1/approvals/grants?subject=&entitlement=` | `{grants: [{requestId, type, terms, validUntil}]}` |

The device is the `X-Dayside-Device: fleet:<id>` header's, else `deviceId`; both
present must agree. The routes are mapped for the household roles, kiosk included
(`withApprovalsAuthenticationConfiguration`). A forged raise costs a notification,
never a grant, and the type's limits bound it.

Approval presses answer on the notifications door: 409 with `ALREADY_DECIDED`,
`REQUEST_EXPIRED`, `NOT_AN_APPROVER`, `TERMS_NOT_ALLOWED`, `DECISION_MISMATCH`,
`MESSAGE_REQUIRED`, `BIOMETRIC_REQUIRED`; 401 `DEVICE_UNAUTHORIZED {reason}` for a
failed proof. Device trust spends the nonce before it checks the signature, so a
press with terms other than the ones signed both fails and spends that card; the
request stays open for the other approvers and for the next boot's resend.

## Storage and logs

| What | Where |
|---|---|
| Requests (open, and closed ones for 30 days) | `household/state/approvals/requests.yml` |
| Audit, one file per local day | `household/history/approvals/YYYY-MM-DD.yml` (`raise`, `notify`, `escalation`, `decision`, `decision-refused`, `grant`, `grant-end`, `expiry`) |
| Log events | `approvals.<verb>` as above, `approvals.config-invalid`, `approvals.tick-failed`, `approvals.policy-unreadable` |

The requests file is a mapping with a `requests` mapping inside. If it is there but unreadable, malformed, empty or
another shape, reads and saves fail and the file is left as it is. The audit files hold the same events, so use them to
check a repaired file. Only an absent file, or `requests: {}`, starts empty.

## A first real type

`household/state-gates/approvals.yml`:

```yaml
schema: dayside.approvals/v1
approver_groups:
  parents: [<parent user id>]
request_types:
  piano.extra-game-time:
    label: play piano games
    entitlement: piano.games
    claim_type: approvals.piano-games.granted
    subjects: [<learner user id>, <learner user id>]
    requesters: [piano]
    approvers: parents
    quorum: 1
    tier: low
    requires_unlock: true
    expires_after: PT20M
    deny_message: optional
    limits: { open_per_subject: 1, per_day: 3 }
    conditions:
      default_terms: { minutes: 15 }
      presets:
        - { id: 15m, label: 15 min, terms: { minutes: 15 } }
        - { id: 30m, label: 30 min, terms: { minutes: 30 } }
        - { id: today, label: Rest of today, terms: { until: end_of_day } }
      custom: [minutes, until]
      minutes: { min: 5, max: 60 }
```

and in `household/state-gates/config.yml` (bump `policy_revision`):

```yaml
publishers:
  approvals: { description: Parent approvals from the approvals service }
claim_types:
  approvals.piano-games.granted:
    schema_version: 1
    value: { type: boolean }
    subject_kinds: [learner]
    period_kinds: [interval]
    accepted_publishers: [approvals]
    visibility: subscriber
gates:
  piano.games-allowed:
    schema_version: 1
    subject_kinds: [learner]
    period_kinds: [interval]
    expression:
      any:
        - reference: { gate: school.day-complete }
        - claim:
            type: approvals.piano-games.granted
            publisher: approvals
            period: { kind: interval, id: approvals-current, startsAt: 0, endsAt: null }
entitlements:
  piano.games: { gate: piano.games-allowed, failure_posture: fail_closed }
```

The claim type sets no `must_fit_period` (the fixed period has no end) and no
`actor_required`: the actor rides on a grant, never on the baseline `false`.

## A browser nobody signed in asks: `meeting.join`

A person at a browser that is not signed in (a share link opened from a text) can still ask a
parent to open one Zoom meeting on a room screen. The browser raises nothing itself: it calls
`/api/v1/meeting-approvals/*` (public routes that grant nothing; see
[API contracts](../iam/api-contracts.md)), and the server raises this approval for the asked parent.

| Call | Answers |
|---|---|
| `GET /api/v1/meeting-approvals/screens` | `{screens: [{id, label, parents: [{id, name}]}]}`: only screens that can open a meeting (`content_control.meetings.zoom: true`, a share target) and parents who are configured for the type and own a phone with a confirmed biometric key |
| `POST .../screens/:deviceId/asks {approverId, url}` | 201 `{askId, expiresAt}`; 400 `INVALID` or `NOT_ACCEPTED` (not one direct Zoom meeting link, or a screen that cannot open it); 403 `NO_PHONE`; 409 `ALREADY_OPEN`; 429 `JUST_ASKED`; 503 `PHONE_UNAVAILABLE` |
| `GET .../screens/:deviceId/asks/:askId` | `{state: pending, opening, launched (observedInFront), failed (reason), denied, expired or closed}` |
| `DELETE .../screens/:deviceId/asks/:askId` | `{ok}`; withdraws an unanswered ask |

`ScreenLaunchApprovals` (State Gates, the sibling of the tablet escape and the parent unlocks) holds the
pending ask in memory. The card says only "Open a meeting on <screen>": the invitation (which can carry
a passcode) stays in that memory, out of the card, the request store, the audit and every log, and is
dropped when the ask ends. The handoff `meeting.join` (keyed by the type's entitlement) opens the screen only if
the request is the pending ask for that exact screen, the approval was by the asked parent with the
biometric key, that parent is still a parent, and the key is still an owner-confirmed biometric key of a phone
they own. It runs `JoinMeetingService.join` once for that invitation, in the background (a screen wake can take 45 s),
and the page follows the result. One open ask per screen, 15 s between asks on a screen; nothing survives a restart.

```yaml
request_types:
  meeting.join:
    label: open a meeting
    entitlement: meeting.join
    grant: handoff
    subjects: [<parent user id>]
    requesters: [<room screen device id>]
    approvers: subject
    tier: high
    expires_after: PT10M
    deny_message: off
    limits: { open_per_subject: 1, per_day: 10 }
    conditions: { default_terms: { minutes: 5 } }
```

Why not supervision approval: that flow belongs to a supervised screen's learner asking for an activity the
household declared, proved by the screen's own supervision cookie; it grants a State Gates period for an
activity and has nowhere to carry a per-ask invitation, and a stranger's browser has no such screen.
