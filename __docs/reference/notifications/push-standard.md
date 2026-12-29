# Push notification standard

A push is read on a lock screen by someone who didn't write the code, often
mid-task and at a glance. Every push DaysideStation sends, directly or through a
Home Assistant script, follows the rules below. They came out of an audit of 30
days of real pushes
(`ops:docs/_wip/audits/2026-09-22-ha-push-notification-audit.md`).
That audit found `None` in 60% of school pushes, raw ids in almost every
producer, UTC timestamps, and the same event ringing two to six times.

## The rules

1. **Names, never ids.** People go through `personDisplayName` (profile
   `display_name`). Rooms and devices use their configured `name`/`location` from
   the devices config. Slugs, learner ids, device ids, NFC UIDs and Plex keys
   never appear in a title or body. An id may ride in an action payload, where no
   one reads it.
2. **Local, spoken times.** `until 6:13 PM`, `for 30 min`, `from Mon Sep 14`.
   Never ISO, never UTC.
3. **Every push has a `tag`** keyed to the thing it's about, so a repeat replaces
   the earlier card instead of stacking. If the repeat is the *same* state (a
   second tap, a re-sent approval), also set `alert_once` so it updates without
   ringing.
4. **Choose the channel deliberately.** A family of pushes that someone may want
   to hear or silence separately gets its own named channel: School progress,
   School needs you, Household alerts, DoNow approvals. One-off device notices
   (NFC tag, TV, story time) stay on the default channel. `alarm_stream`
   (bypasses Do Not Disturb) is reserved for real safety events.
5. **The text is composed in code and unit-tested.** HA scripts relay it; they
   don't format it. Every composer test runs its output through
   `findPushTextDefects`, which rejects `None`/`null`/`undefined`, `plex:` keys,
   kebab-case slugs, snake_case enums, ISO timestamps, `?.`, and empty text.

## Where it lives

| Module | Role |
|---|---|
| `__backend/src/2_domains/notification/push/pushText.mjs` | Shared helpers: `personDisplayName`, `titleCaseId` (last resort only), `formatClockTime`, `formatDuration`, `formatStudyDay`, `pushData`, `findPushTextDefects` |
| `__app_modules/learning/school/server/domain/notifications/schoolPush.mjs` | `composeSchoolPush(event)`: every school outcome's copy, or `null` for no push |
| `__backend/src/2_domains/shutdown/shutdownPush.mjs` | `composeKioskShutdownPush` |
| `__backend/src/2_domains/notification/push/harvesterHealthPush.mjs` | `composeHarvesterHealthPush`: a data source failing, stale or recovered (`__docs/reference/harvesters/health-and-reconnect.md`) |
| `__app_modules/learning/piano/server/domain/lessons/presenceLadderPush.mjs` | `composePresenceLadderPush`: piano presence ladder — a lesson sitting reached the top check-in rung (🎹, School needs you, high; tag `piano-presence-{userId}-{day}`; off unless `videos.practice.presence_ladder.notify_top_rung`; `__docs/reference/piano/lesson-engagement.md`) |
| `__backend/src/2_domains/notification/value-objects/NotificationAttention.mjs`, `NotificationView.mjs` | Attention levels and the full-screen view (below) |
| `__backend/src/3_applications/notification/CalendarAttentionReminders.mjs` | Calendar events as attention pushes (below) |
| `__capabilities/approvals/server/adapters/NotificationServiceApprovalNotifier.mjs` | Parent approval cards: one device each, app only, never HA (below) |
| Producers that call `pushData` directly | NFC unknown tag (`TriggerDispatchService`), TV power failure (`WakeAndLoadService`), story time (`NotifyReadingSessionFailure`), DoNow approval (`HaApprovalNotifier`) |

## School pushes

The title is `{emoji} {Child} — {Course}: {Lesson}`:

- **Child:** display name.
- **Course:** the course `_index.yml` `short_title`, falling back to `title`.
- **Lesson:** the published sheet title.

The body is one plain line with no percentages. A missing label drops its
clause; it never renders an id.

| Outcome | Emoji | Channel |
|---|---|---|
| Passed / retake cleared | ✅ | School progress (low) |
| Piano lesson done | 🎹 | School progress (low) |
| Needs remediation | 🔁 | School needs you (high) |
| Needs remediation, retries used up (a teacher hold formed) | 🙋 | School needs you (high) |
| Unreadable answer card: work reprinted on a new card, or nothing to reprint (needs a grown-up) | ⚠️ | School needs you (high) |
| Awaiting review | 👀 | School needs you (high) |
| Rows blank or double-marked, unreadable/refused card, nothing marked | ⚠️ | School needs you (high) |
| Unmarked old record on a card whose other work graded | none (logged `school.push.suppressed`) | — |
| Card ladder: the tuning agent read a day as a concern | 🔤 | School needs you (high) |
| Debrief finished: parent conversation hook | 💬 | School progress (low) |
| Parent digest: the day for every child (`digest`) | none | School progress (low) |
| Two study days in a row with nothing done (`zero-days`) | 📭 | School needs you (high) |

- `tag` is `school-{learnerId}-{sessionId ?? testId}`, so a rescan, or a Partial
  followed by the Pass for the same session, replaces one card. A retake's
  graded push uses its original sheet's session instead (`tagSessionId`, from
  `CloseSessionOutcome`'s `lineageSessionId`), so the retake's ✅ replaces the
  sheet's 🔁 or 🙋 card. With no learner it is `school-card-{sessionId ?? testId}`.
- `group` is `school-{learnerId}`: one stack per child.
- A piano lesson is tagged `school-{learnerId}-piano-{studyDay}`.
- A finished after-school debrief is tagged `school-{learnerId}-debrief-{studyDay}`.
  Its title is `💬 {Child} — after school`; the body is the questioner's
  one-line conversation starter (model text, shown only when
  `findPushTextDefects` passes it, else nothing is sent) then the study day.
  It goes to each teacher at low urgency and is never awaited by the child's
  completion.
- A card-ladder concern is tagged `school-{learnerId}-card-ladder-{package}`, so
  the next day's concern replaces the card. Its title is `🔤 {Child} — {Deck}`.
  The body is the tuner's first note only when `findPushTextDefects` passes it,
  else a fixed line, then the study day (`Mon Sep 21`). Setting ids in a note
  become plain words first. A push held by quiet hours is retried every 15
  minutes for up to 48 hours, never dropped silently. It is sent to each
  teacher through `NotificationService`. `PushNotificationAdapter` relays an
  intent's `metadata.pushData` block (from `pushData`) as the HA `data:`, so the
  tag and channel reach the phone.
- The piano body shows **unit** progress (`Folk Songs: 3 of 8 lessons`). The
  launcher's `score` is course completion, not a lesson score, and is never shown.

## The parent digest and the zero-days alert

`SchoolDayDigest` (`__app_modules/learning/school/server/application/`)
sends both, composed in `composition/dayDigest.mjs`.

- **When.** On the economy catalog's `digest.cron`. It is
  read once at boot, so a change needs a restart; a null cron registers
  nothing. The job runs only where the scheduler runs (production or
  `ENABLE_CRON`).
- **`digest`.** Title `School today` (`School · Tue Oct 20` for a replayed
  day or one resent after its day). One line per child:
  `{Child}: {served} of {asked} done`, then `{n} silver`, `{n} pass(es) used`
  and the day's most actionable failure, each only when there is something
  to say. Excused sections are not asked. A day with nothing asked reads
  `nothing asked`; a day that could not be judged reads `couldn't be
  checked`. A child with no name reads `A learner (1)`, `A learner (2)`.
  Tag `school-digest`, group `school`.
- **Silver** is the ledger's: positive silver payout deltas inside the study
  day. With the catalog mode `dry-run` nothing is minted, so no figure is
  shown and the body ends `Coins not live yet`; with `off` coins are not
  mentioned. Passes used are the day's purchases less refunds.
- **Failures** come from the school ledger (`media/logs/school/*.jsonl`).
  One is shown per child, ranked print, then sheet, then code, the earliest
  within the top rank:
  - `a print failed`: any `status: print_failed`, `school.issue.failed` or
    `school.selfservice.action.failed` at stage `print`, and
    `school.card.print-failed`.
  - `a sheet couldn't be made`: `school.issue.failed` at any other stage.
  - `an old code was typed`: `school.selfservice.code.rejected` for an
    expired code; `a code was turned away` for other rejections that name a
    learner. A used-up code is left out: retyping one is normal.

  An event is a child's when its `learnerId` names them or its `sessionId`
  is theirs; one naming neither is left out. A code nobody issued has no
  learner and is never attributed to anyone.
- **Rescans.** `counted sheets rescanned N times`, after the failure, when
  the day's ledger holds 3 or more `school.printed-activity.scan-duplicate`
  events for the child's sheets (the sheet's owner; who held the scanner is
  not recorded). A rescan prints no slip, so this line is where it shows.
- **Length.** A line over 100 characters (counted in code points, so an
  emoji is never split) drops its clauses from the end: rescans, then
  failure, then passes, then silver. A body over 600 characters keeps the first children,
  then the `Coins not live yet` footer if any, then `+N more in the teacher
  view`.
- **`zero-days`.** Title `📭 {Child} — School`, body `Nothing done for the
  second study day in a row`. Sent when today asked for work and none was
  done, and so did the previous study day (`digest.zero_days_alert` days in
  all, today included). The previous study day is the last earlier day that
  asked for something: weekends and days off are skipped. The copy counts
  the whole run (`third`, `fourth`, then `N study days in a row`): the
  look-back goes on to a day with work done, a day that cannot be judged, or
  14 days, reading earlier days from the term-verdict cache. A stop at a day
  that cannot be judged still fires on the days counted before it. Tag
  `school-{learnerId}-zero-days`.
- **Delivery.** Each teacher through `NotificationService` (`category:
  school`), dedupe keys `digest:{day}` and `zero:{learnerId}:{day}`. A send
  held by quiet hours (`reason: quiet_hours`) is resent hourly (the
  scheduler runs a job at most once per clock hour) until it is delivered or
  the next evening's run drops it. A `cooldown` suppression means that
  teacher already has it: it counts as sent and is never resent. A push
  resent after its day names that day (`School · Tue Oct 20`, `… · from Tue
  Oct 20`). The day, the ledger window and the silver window all use the
  economy's study calendar (household zone, 4 am). The hold lives in memory;
  a restart drops it.
- **Logs.** `school.parent-digest.sent|skipped|failed|dropped`,
  `school.zero-days.sent`, and warnings `school.parent-digest.name-failed`,
  `learner-failed`, `economy-failed`, `ledger-failed`, `verdict-failed`.

## How a push travels

Every household push is one `NotificationService.send(intent)`; no app calls
Home Assistant `notify` itself. The exceptions are the owner-configured trigger
actuation (`TriggerActuationGateway`), the school grading HA script (below) and
the supervision approval notifier, which keeps its own nonce callback path.

This is the service in `__backend/src/3_applications/notification/`. A second class with the same name, in
`__backend/src/3_applications/messaging/services/`, keeps channel notifications in memory for the older messaging
interface. It applies no preferences, quiet hours or delivery ledger, and a restart empties it. Do not send household
pushes through it.

**The rich model** (domain, transport-neutral):

- `presentation` (`NotificationPresentation`): `tag` (replace the card),
  `group`, `alertOnce`, `ttlSeconds`, `importance` (`low|default|high`),
  `channel`, `imageUrl` and `deepLink` (backend paths starting with `/`), `icon`
  (a key).
- `actions` (`NotificationAction[]`): `id` (the producer's string, unchanged on
  every transport), `kind` (`button|reply|open`), `label`, `requiresUnlock`,
  `destructive`, `replyPlaceholder`, `deepLink`. An action without an
  `id` is an older in-app action (`{label, action, data}`) and push transports
  skip it.
- Calling back and navigating are separate. A `button` or `reply` calls back with its
  `id`, and that id is the same string on both transports. An `open` action only
  navigates: it must have a `deepLink` that is an app path (one leading `/`), or the
  intent is refused, and no press comes back. The Home Assistant app needs the word
  `URI` as the action name to open a link, so an open action's `id` does not travel
  there, and `URI` is refused as an id. Without a public base URL the Home Assistant
  adapter leaves an open action out, since that app cannot open a relative path.
- `recipient: {username}`; `household_alert` and `system` with no username go to
  the head of household. A producer whose own config names an HA target keeps it
  as `metadata.haNotifyService`, and its recipient is the user whose profile names
  that target, else the head of household.
- Legacy `metadata.pushData` (the `pushData()` block) still works: it maps into
  `presentation`, and its other keys pass through to Home Assistant unchanged. Its own
  `actions` reach Home Assistant only when the intent has no push actions of its own.
- `attention` (`NotificationAttention`) and `view` (`NotificationView`): how hard
  the push asks for attention, and what a full-screen push shows (below).
- `recipient.deviceId` (optional): one of the user's app devices only. Without it
  every fresh device of the user receives the push and each lowers it to its own
  `push.attentionMax`.

**The `push` channel** (`CompositePushChannel`) uses the DaysideStation Android
app when one of the recipient's devices is connected and fresh, and acks;
otherwise the HA companion app. Events: `notification.push.route {transport,
fellBack}`, `notification.android.connected | delivered | rendered | ack-timeout |
dismissed | hello-refused | hello-unauthorized`.

- **Hello auth.** The app sends `push.hello {username, deviceId, installId, token,
  helloEverySec, caps, economy, app}` on connect and every `helloEverySec` seconds
  (30 in the foreground, 240 in the background). `InboxTokenPushDeviceAuth` accepts
  it only when `token` is the device's inbox token (the check the phone inbox uses:
  household auth `dayside-android`, or `content_control.auth_ref`) and `username`
  is the device's `owner:` in devices.yml. A wrong or missing token, no `owner:`, or
  another user is refused and logged with the reason; the token is never logged.
  Without a token check (a composition that passes none) every hello is refused.
- **Device proof.** When the device has an active `device` key in device trust
  (`__docs/reference/device-trust/README.md`), a valid token is not enough: the first
  hello on each connection must carry `proof {keyId, nonceId, signedAt, signature}`, a
  `push:hello` proof whose subject is the challenge id. An unsigned hello is refused
  (`hello-refused {reason: proof_required}`) and the bus sends that connection
  `push.challenge {id, nonce, expiresAt}`; the phone answers with a signed hello
  (`hello-proven`). A bad proof is refused as `proof_<code>` with a fresh challenge;
  the phone answers at most three per connection. Later hellos on a proven connection
  carry no proof. A device with no active key is accepted on its token.
- **Per-device registry.** `InMemoryPushDeviceRegistry` keys by `deviceId`, so one
  user may hold the phone and the tablet at once (`devicesFor(username)`;
  `currentFor` is the newest). A device is fresh for 2.5 × its own
  `helloEverySec`, at most 900 s (`PushRoute.helloFreshMs`); a device saving
  battery (`economy: true`, its background hello every 15 min) at most 2250 s.
- **Send and ack.** `AndroidAppPushAdapter` sends `push.notification` to
  `recipient.deviceId` when the intent names one, else to every fresh device of the
  user, and counts it delivered when any of them answers `push.ack` from the
  connection it was sent on: within 4 s, or 10 s for a device whose last hello had
  `helloEverySec > 60` (a dozing radio answers slower). A device saving battery
  gets the 4 s for an ordinary push, so Home Assistant shows it instead of the
  phone being kept awake for it; a critical push or an approval card still waits
  the 10 s (`notification.android.ack-timeout` lists `economy` devices). The ack may carry
  `{rendered, requested, reason}`, logged as `notification.android.rendered {id,
  deviceId, rendered, requested, reason}`. When no device acks, each device it went
  to (and its newest connection, if it reconnected) is sent `push.cancel`, so only
  one transport shows a notification.
- **Dismiss.** `push.dismiss {tag}` removes a card by tag on the user's devices
  (`AndroidAppPushAdapter.dismiss`), for a card another approver already answered.

**Answerable pushes stay on Home Assistant, except approval cards.** A push with a
`button` or `reply` action goes through HA, and the Android wire carries `open`
actions only. The inbox token identifies a device for low-risk calls only (any app
on the phone can read it), so it never approves anything: `InboxTokenPushDeviceAuth.allowPress`
accepts a press only with a device-key proof that device trust verifies, from a
device whose `owner:` is the presser. What the proof covers is the owning handler's
`requiredProof(press)` when it gives one, else the generic press (context
`notification:press`, subject the notification id, decision `{decision: actionId,
message: reply}`).
`POST /api/v1/notifications/actions {notificationId, actionId, reply?, username?,
deviceId, decision?, proof}` (any other key is a 400; `decision` at most 2 KB)
answers 200 / 400 / 401 `DEVICE_UNAUTHORIZED {reason}` (no proof: `PROOF_REQUIRED`;
a failed one: its device-trust code; another owner: `OWNER_MISMATCH`) / 404
`ACTION_UNKNOWN` / 409 / 502. DoNow's `DoNowActionHandler` is built and not
registered.

**Approvals** ([Parent approvals](../state-gates/approvals.md)) are the one
answerable push on the app. The approvals service sends each card to one device
(`recipient.deviceId`) with `deliveryRequired: 'push-android'`, so the
`push-android` channel (`AndroidAppPushAdapter`, registered on its own) takes it or
nothing does; there is no HA fallback, since an HA press could not carry a device
proof. The intent's `approval` block (`NotificationApprovalPrompt`: `requestId`,
`tier`, `nonceId`, `nonce`, `requiresUnlock`, `defaultTerms`, `presets`, `custom`,
`minutes`, `item`, `denyMessage`, `expiresAt`) is allowed only on `category:
approval` with a `recipient.deviceId`, and only then does the wire carry its button
and reply actions with it. Action ids are `APPROVAL_<requestId>_APPROVE`,
`_P_<presetId>`, `_TERMS` (the phone's Options sheet) and `_DENY`. The phone signs
`approval:decide` over `{decision, terms, message}` against the card's nonce (the
biometric key on a `high` tier); a device key where the fingerprint is needed
answers 409 `BIOMETRIC_REQUIRED`. Cards are tagged `approval-<requestId>` and
dismissed on the approver's other devices once the request closes.

**Producers bypass governance on purpose.** The migrated senders already decide
when to push, so `createPushSender` sends each one `critical` (quiet hours never
apply) with its own dedupe key (the cooldown never applies), and resolves
`{ok, results}`: `ok` is false when nothing took it (suppressed, no target, no
transport), so a producer that retries (the piano bridge supervisor) retries.
A producer's own `pushData` block reaches Home Assistant verbatim; only push
actions are translated on top. The pending list keeps the last 100 undelivered.

## Attention levels

| Field | Values | Default |
|---|---|---|
| `level` | `passive` (in the tray), `heads-up` (a card over the screen), `wake` (heads-up, and the screen turns on for 10 s), `full-screen` (a view over the lock screen, like an incoming call) | `heads-up` when `presentation.importance` is `high`, else `passive`: a producer that names no attention is shown as before |
| `vibration` | `none`, `tick`, `double`, `long`, `car-here`, `alarm` (a closed catalog; the waveforms live in the app's `VibrationCatalog` and in `HA_VIBRATION_PATTERNS`) | `none`: the phone's own settings decide |
| `sound` | `default`, `none`, `alarm` | `default` |
| `timeoutSec` | 0 to 3600: how long a full-screen view stays (0: until closed). The card stays in the tray either way | 0 |
| `critical` | Never lowered under Do Not Disturb, and its vibration plays with the ringer off. Reserve it for real safety events (rule 4) | false |

Unknown values are refused when the intent is built. A device may show less than
asked and says so in its ack: `push.ack {rendered, requested, reason}` with
`reason` one of `device_max` (above the device's `push.attentionMax`),
`fsi_not_granted` (full-screen without the person's full-screen grant),
`dnd` (wake or full-screen under Do Not Disturb, not critical),
`notifications_off` (Android blocks the channel, its family group or the app),
`category_off` (the person switched that channel off with the app's own switch on the
phone's This device page, under Notifications, Household; an approval's outcome card is
not posted either), and `economy` (the phone is saving battery: `wake` and
`full-screen` shown as heads-up, never for a critical push or an approval; see
"Battery budget" in `__docs/reference/android/phone.md`). The backend
logs it as `notification.android.rendered`.

## The full-screen view

A `view` is 1 to 8 blocks, drawn top to bottom by the phone with its own
components. A producer describes content; the phone decides how it looks.

| Block | Fields |
|---|---|
| `title` | `text`, 1-80 characters |
| `body` | `text`, 1-600 characters |
| `image` | `url`, a backend path (`/api/...`) |
| `countdown` | `until`, an ISO time with its offset; `label`, up to 40 characters |
| `actions` | none: the push's own actions as buttons (at most one block) |
| `link` | `label`, up to 40 characters; `deepLink`, an app path |

plus an optional view-level `deepLink` (an "Open" button). Every text runs
through `findPushTextDefects` and a defect refuses the view. Without a view a
full-screen push shows its title, body and actions. The phone refuses a view it
cannot draw (an unknown block type) and draws the default one instead.

```js
await notificationService.send({
  title: 'Your ride is here', body: 'Blue Prius, front of the house',
  category: 'household_alert', urgency: 'high',
  recipient: { username },
  presentation: { tag: 'ride-here', importance: 'high', channel: 'Rides' },
  attention: { level: 'full-screen', vibration: 'car-here', timeoutSec: 120 },
  view: { blocks: [
    { type: 'title', text: 'Your ride is here' },
    { type: 'body', text: 'Blue Prius, front of the house' },
    { type: 'countdown', until: '2026-12-07T18:05:00-08:00', label: 'Waits until' },
    { type: 'actions' },
  ] },
});
```

**Home Assistant fallback.** HA cannot go full-screen: `wake` and `full-screen`
become `priority: high, ttl: 0` (heads-up at most) and the send is logged
`notification.push.attention-lowered {id, username, requested, rendered:
'heads-up'}`; a vibration becomes the companion app's `vibrationPattern`. A
legacy `pushData` block gets these keys on top. A push that names no attention
adds nothing.

## Calendar reminders

`CalendarAttentionReminders` turns calendar events into attention pushes. Every
minute (the `calendar-reminders` scheduled job) it reads each configured user's
upcoming events from the file `GCalHarvester` saves (`current/calendar`, through
`IUpcomingEventsReader`) and sends one push per timed event starting within the
rule's lead time: title the event, body "Starts at 6:05 PM · <location>", a
full-screen view with a countdown to the start, tag `cal:<eventId>`, channel
"Calendar", category `household_alert` (`critical` when the rule's attention is).
All-day events are skipped. Each event is sent once per start time (dedupe key
`cal:<eventId>:<start>`), so a moved event is reminded again at its new time;
the household's push-free hours (`quiet_hours`) and the category cooldown apply as to any push.

Household config, two places:

| File | Key | Value | Meaning |
|---|---|---|---|
| `notifications.yml` (household app config) | `calendar_reminders` | a list of rules | Who is reminded, how early and how loud |
| | `- user` | a username | Required |
| | `  lead_minutes` | 1-240 | How long before the start; default 5 |
| | `  attention` | an attention block | Default `{ level: heads-up }` |
| | `  calendars` | a list | Optional: calendar ids (as Google names them) or `primary`; absent means every harvested calendar |
| `jobs.yml` (system config) | `- id: calendar-reminders` | `schedule: "* * * * *"` | Runs the reminders every minute; without it nothing is sent |

```yaml
# notifications.yml
calendar_reminders:
  - user: <username>
    lead_minutes: 5
    attention: { level: full-screen, vibration: double, timeoutSec: 300 }
    calendars: [primary]

# jobs.yml
- id: calendar-reminders
  name: Calendar reminders
  schedule: "* * * * *"
```

A rule that cannot be used (no user, a lead outside 1-240, an unknown attention
value) is skipped and logged `notification.calendar.rule-invalid`; the others
run. Events harvested before the harvester recorded `calendarId` match no
`calendars:` filter until the next harvest (every 10 minutes). Log events:
`notification.calendar.reminded {user, eventId, level}`,
`notification.calendar.read-failed`, `notification.calendar.send-failed`.

## The `notification` script variable

`SchoolGradingHookAdapter` sends a `notification` variable with every call. The
kiosk-shutdown cue sends it too. The HA script branches on it:

| Value | HA script does |
|---|---|
| object `{title, message, data}` | relays it verbatim to the phone |
| `null` | no push. The siren still plays. Use this for siren tests. |
| undefined | an older backend is still deployed: a minimal legacy message |

The siren tone always branches on `result`, independent of the push.

## In the car

A push says what it does while the phone projects to Android Auto, in `car`
(`NotificationCar`, on the intent and on the wire):

| `car.mode` | While driving | Use for |
|---|---|---|
| `speak` | Read aloud as a message from "Dayside Station", answerable by voice | Something the driver should hear now: a calendar start, a door left open |
| `hold` (the default) | Not shown; kept on the phone and summed up in one card ("3 updates while you drove") when projection ends | Everything else |
| `never` | Shown on the phone as always, never in the car | Rare: a push that must reach the phone screen at once |

`speak` needs `car.spoken`: 1-240 characters, written to be heard (no links,
symbols or emoji; the same text checks as any push). Without valid spoken text
the push is held. A producer that sets nothing gets `hold`, so a new producer
never talks in the car by accident. Calendar reminders speak "Dentist starts at
6:05 PM, at Main Street Dental." and hold when that text does not pass.

**Answering.** Each spoken push carries `car.reply {nonceId, nonce, expiresAt}`
per phone: a `notification:press` challenge issued for that phone and that push,
good for 15 minutes. The driver's spoken reply is a notification press with
action `CAR_REPLY`, signed with the phone's device key over that nonce (subject
the push id, decision `{decision: "CAR_REPLY", message: <reply>}`), posted to
`POST /api/v1/notifications/actions`. `AnswerCarReply` (household concierge)
runs the household agent as the satellite `car` with the reply and the message
it answers, conversation `car:<deviceId>`, and sends the answer back as the next
spoken push, which brings the next nonce. A missing `car` satellite or an agent
failure is spoken as a short apology. The reply text is never logged; its
length is.

The `car` satellite is an entry in `household/agents/concierge.yml` with
`in_process: true` (no token, reached only from the backend) and its own scopes.
Without it, a reply is answered with "The car is not set up to talk to home yet."

Log events: `car.reply.received`, `car.reply.answered`, `car.reply.no-satellite`,
`car.reply.agent-failed`.

## Android channel caveat

The companion app creates a channel the first time it sees the channel name, and
Android fixes that channel's importance from then on. Changing `importance` in
code later has no effect on an existing channel. Rename the channel, or retune it
in the phone's notification settings.

Each channel also has the app's own on/off (This device, Notifications, Household), kept by
the app rather than Android, so the person can switch a family's tier without leaving the
app. It reads the channel's importance as what the person gets: "In the list only" (min),
"Shown, no sound" (low), "Shown with sound" (default), "Pops up with sound" (high), "Off".
See "This device" in `__docs/reference/android/phone.md`.

## Composition can never withhold a cue

A push is optional; the siren, chime and lockdown cue are not.

- In the scan consumer, the notification is composed on its own promise chain.
  Label lookups (catalog, name, sheet title) are capped at 2 s by the injected
  scheduler (`pushLabelTimeoutMs`).
- A failure or timeout recomposes the **same outcome without labels**, so a pass
  still reads as a pass and a suppressed push stays `null`. Generic "couldn't be
  graded" copy is only the last resort.
- The piano bridge, the shutdown service and the story-time alert compose inside
  their own guards, so a composer throw falls back to `notification: null` or to
  unlabelled copy and the cue still fires.
- Hook fires on one card can reach HA in either order, because each waits on its
  own lookups.

## Log events

- `school.push.composed` (debug: `testId`, `kind`, `tag`)
- `school.push.suppressed` (info: `reason`)
- `school.push.compose-failed` (warn): a lookup threw; the unlabelled copy of the
  same outcome was sent.
- `school.push.compose-timeout` (warn): a lookup exceeded the deadline; same
  fallback.
- `trigger.notify.label_failed` (warn): the NFC room-label lookup threw; the
  title uses the title-cased location id.
