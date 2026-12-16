# Phone media triggers

A telephone handset is a media remote. A child picks up, dials a number from a
printed listening book, presses `#`, and the selection plays on a speaker or
screen. A suffix can send it to another room. Reserved numbers set one of three
volume levels or move to the next or previous item. An optional indicator light
follows the call and shows whether playback really started.

This page is the end-to-end contract. The `phone.yml` fields are specified in
the [trigger schema](../trigger/schema.md#phone-dials); this page links to the
relevant parts of that section.

```
handset → ATA (syslog over UDP) → PhoneDialAdapter → TriggerDispatchService
        → PhoneResolver → target check → media policy → wake-and-load / Playback Hub
        ↘ PhoneFeedbackService → Home Assistant script (indicator)
```

---

## 1. Handset activity and the completed dial

The handset is plugged into an analog telephone adapter (ATA). The ATA sends its
syslog to the backend's UDP listener (`listen.port`). The adapter reads two
kinds of line from it.

**Handset activity.** Pickup (`off_hook`), the dial tone (`dial_tone`), each key
press (`digit`) and hangup (`on_hook`). These are observations only and never
dispatch anything. The ATA reports each key press twice. The adapter counts it
once, so pressing the same key twice in a row counts as two presses. Activity
carries only a handset session ID and the count of presses so far, including
`*` and `#`. The keys themselves are not forwarded.

**The completed dial.** A dial is complete only when the ATA **sends** an
outgoing SIP INVITE, which the ATA sends when it has finished collecting the
number (for example after `#`). Pickup, digits and hangup without an
INVITE (an abandoned dial) dispatch nothing. From the INVITE's number the adapter:

1. accepts `*` (also when encoded `%2a`) and strips one trailing `#` (or `%23`);
2. requires the number to start with the reader's `listen.prefix` and to be
   longer than it, then strips the prefix;
3. keeps the rest exactly, including `*` fields and leading zeros, and passes it to
   the dispatcher as the trigger value.

An incoming call's INVITE, a number without the prefix, and (when `listen.host`
is set) a datagram from any other address are ignored.

**Exactly once.** SIP resends an INVITE until it is answered. The adapter sends
one `submitted` event and one dispatch for each dial:

- A resend with the same `Call-ID` from the same handset within 120 s is
  dropped. Only a digest of the `Call-ID` is kept.
- A handset session that has already submitted never submits again.
- An INVITE with no `Call-ID`, for a number that the same handset submitted
  within the last 64 s, is dropped unless the current handset session keyed that
  exact number.
- A new pickup starts a new session, so dialing the same number again on a new
  call works.

The dispatcher's 30 s debounce is keyed by the handset session as well as the
value, so it never merges two separate calls.

A datagram can carry SIP account details. The adapter never logs, stores or
forwards one. It logs `phone.dial.code` with the dialed code only.

## 2. Resolving a dial

A dialed value is `<number>` or `<number>*<selector>`, digits only (the
[grammar](../trigger/schema.md#dial-grammar)). Anything else does not resolve.
Resolution follows these rules in order:

1. **Reserved commands.** If the first field equals the reader's `command_base`,
   the whole sequence must match a key in `commands` exactly. A command
   sequence is never looked up as content. An unbound sequence in that range
   does nothing.
2. **Selector check.** At most one `*` field is allowed, and it must be one of
   the reader's destination values. Matching is exact: `*02` and `*2` are
   different selectors. An unknown, empty or extra field does not resolve. There
   is no fallback to the default target.
3. **Content, by precedence:**
   1. the reader's `overrides` entry for the number;
   2. the shared `codes` entry for the number;
   3. with `direct_dial: plex`, a number of up to 9 digits as a Plex rating key
      (`4567` plays `plex:4567`). The key is read as a number, so `0042` plays
      `plex:42`.

   A listed code always takes precedence over a rating key with the same
   digits. A binding with `when:` outside its window refuses with
   `CONDITION_NOT_MET`. The first `variants` entry whose `when` holds overrides
   the binding's fields. A phone dial has no actor, so a `users` condition never
   holds.

The dispatcher records where the content came from (`reader`, `shared` or
`direct`). Later steps use this, because a rating key typed on the keypad is
checked more strictly than a binding the household wrote.

Reader settings that are not reserved keys (for example `volume` or `shuffle`)
are playback defaults. The binding's own fields override them, and a matching
variant overrides both. Reserved reader keys never become playback options.

## 3. Media policy

**Direct dials are always checked.** Before anything wakes, the item must exist.
When the reader declares a `media_policy`, the item must also pass it. The
policy is the shared default-deny allowlist (`MediaPolicyGate`: excluded
ancestors first, then libraries, item or ancestor IDs, labels and playlists).
The check fails closed: if the lookup fails or cannot run, the dial is refused
rather than played. The same Plex item can therefore play through a listed
alias but be refused when its rating key is dialed directly.

**Listed codes are trusted bindings** and skip the policy. When the indicator
service is running (Home Assistant is set up and any listening reader declares
a feedback hook), every listening reader's listed codes are also checked for
existence on handset dials (the HTTP route skips this check), so the indicator can show `connecting`. A missing item or an empty
list is refused as `not_found`, a source that cannot be looked up as
`cannot_check`, and a lookup that throws as `lookup_failed`. Without the
indicator service a listed code is delivered without this check.

A policy or existence refusal logs `trigger.media-policy.refused` with a
reason. An allowed direct dial under a policy logs
`trigger.media-policy.allowed`. Every refusal also appears in `trigger.fired`
as `phoneOutcome`. Nothing is woken or played.

## 4. Destinations

The reader's `target` is the default destination. With a Playback Hub speaker
as the target, a bare dial plays through Playback Hub on that speaker. Each
destination selector (`parameters`, `name: destination`) maps a digit string to
another device ID. `<number>*<selector>` plays the same content there. A
binding's own `target` applies when there is no selector. The reader's location
never changes with the destination.

Before delivery, the destination must be addressable:

- it must be a known device ID;
- a Playback Hub speaker needs a paired slot in the hub's current configuration;
- any other device needs a screen path and the `contentControl` capability.

Otherwise the dial is refused as `target_unavailable` and nothing wakes. The
target check runs before the media policy, so an unavailable target is refused
without a content lookup.

## 5. Navigation and volume presets

Commands are full sequences in the reserved range, for example `0*001`. They
always act on the reader's default `target`, so a selector cannot be added to
a command.

| Command | Effect |
|---|---|
| `{ action: volume, preset: low \| medium \| high }` | Sets the absolute level from `volume_presets`. Repeating it sets the same level. |
| `{ action: next }` / `{ action: previous }` | Moves to the next or previous item in the playing queue. |
| `{ action: seek-forward, seconds: N }` / `{ action: seek-back, seconds: N }` | Seeks relative to the current position. |

There are exactly three volume presets and no arbitrary level. There are no
power commands: the speaker's wall switch controls power. A command executes
against the target's own control service: the Playback Hub session for a hub
speaker, or the screen's session control and the fleet volume for a screen. An
operation the target does not support is refused as `unsupported_control`. An
invalid level or seek is refused as `invalid_control`. A command whose target
is not addressable (§4) is refused as `target_unavailable`. No control triggers
a content lookup.

## 6. Indicator cues

`feedback` maps cue names to Home Assistant scripts
([fields](../trigger/schema.md#feedback)). Each cue calls `script.turn_on`
for the configured script with these variables:

| Variable | Value |
|---|---|
| `cue` | the cue name |
| `cue_id` | `<handset session>:<n>`, unique per cue |
| `digit_count` | key presses so far (the keys themselves are never sent) |
| `expires_after_ms` | on `loading` and `connecting`: `confirmation_timeout_ms`; on `success` and `failure`: `cue_duration_ms`. How long the cue should last before the script switches it off on its own. Absent on other cues. |

The script owns the colors, effects and switching off. One script can serve
every cue by branching on `cue`. Script calls are fire-and-forget. A slow or
failing call never delays the next cue or the dispatch, and a failed call is
logged as `phone.feedback.script_failed`. It never changes the dispatch. The
one dispatch difference is the existence check for listed codes (§3), which
runs only while the indicator service is running. The service runs when Home
Assistant is set up and any listening reader declares a hook.

| When | Cue |
|---|---|
| Handset picked up | `off_hook` |
| Dial tone | `dial_tone` |
| Each key press | `digit` (with the new `digit_count`) |
| Hangup before the dial completed | `on_hook` if set, else `clear` |
| Dial completed (INVITE sent) | `submitted`; the confirmation deadline starts |
| The dial resolved to content (`play`, `queue` or `play-next`) | `loading` |
| The item was found (a direct dial that passed policy, or a listed code when feedback is on) | `connecting` |
| The selected target confirmed the content (§7), or a command executed | `success` |
| Not resolved, condition not met, refused, delivery failed, playback failed or timed out, or the deadline passed | `failure` |
| `cue_duration_ms` after `success` or `failure` | `clear` |

After the dial is submitted, the call belongs to that dispatch. Hanging up
afterwards does not clear the indicator and does not stop playback. Picking up
again starts a new indicator session, and later cues from the earlier attempt
are ignored. A terminal cue is sent once, and whichever terminal signal
arrives first wins. A late playback report cannot overwrite it. A dispatch
result that reports cancellation sends `clear` and neither terminal cue. A dry
run sends no cues.

All three content actions are tracked (`loading`, `connecting`, then a
terminal cue). What counts as confirmation depends on the action (§7).

## 7. Confirming playback

A request that reaches the target counts as **delivered**, not as playing. A
dial from the handset asks the delivery path for playback confirmation, with
the dispatch ID attached:

- **Playback Hub speaker:** the hub receives the dispatch ID with the play
  command and reports that request's phase on `playback-hub:status`. Only
  `started` for the same speaker and dispatch ID counts as success. `failed`
  counts as failure. The hub's acknowledgement of the command, or a report for
  another dispatch ID, does not count.
- **Screen:** the wake-and-load `playback` step for the same target and dispatch
  ID (or its `queue` step, see below). `confirmed` counts as success and
  `timeout` as failure (`failed` and `cancelled` are also treated as failure
  if reported). A screen also says whether a handler on it **acknowledged**
  the request. A page that loaded, or a command broadcast that nobody
  answered, is delivered but not acknowledged.

What confirms a delivery depends on what the action does:

| Action | Success when | Failure when |
|---|---|---|
| `play` | the target reports this dispatch started | the target reports it failed or timed out, or the deadline passes first |
| `queue` | the same as `play`: a `queue` dial replaces what plays and starts it, on a screen and on a hub speaker | the same as `play` |
| `play-next` | the target acknowledges it (`phoneOutcome` is `delivered` with `accepted: true`), or reports it started. It lines the item up behind what is playing, so no start may follow, and a later playback timeout does not overturn the success. Without an acknowledgement there is no evidence, so it waits for a start like `play` | the delivery fails or is refused, the target reports a failure first, or (unacknowledged) the deadline passes first |

A confirmed `queue` step (the step a screen uses for an Add) also counts as
success. A phone dial is never turned into an Add today, so this is a
safeguard; a `play-next` lined up on deck is confirmed by its
acknowledgement, not by a `queue` step.

When the target says no playback report will follow (`playbackReport: none`
in `phoneOutcome`) and it acknowledged the request, the acknowledgement is
the confirmation and the indicator shows `success` at once instead of
failing at the deadline. A screen says no report will follow when nothing
watches the load: a paused load, a screen whose state cannot be observed, or
a request with no concrete item to match. An unacknowledged delivery of that
kind has no evidence either way and fails at the deadline.

**`play-next` on a Playback Hub speaker is refused** with reason `no-queue`
and shows `failure` at once. A speaker plays one thing at a time and has no
queue, and playing the item now would cut off what is playing, which is not
what "next" means. Nothing plays, so the failure is true; the indicator does
not wait out the deadline. Bind speaker numbers to `play` or `queue`.

If no confirmation arrives within `confirmation_timeout_ms` (default 120 s)
after submission, the attempt fails. A command has no playback to confirm.
Its own execution result decides the outcome.

The dispatch result carries `phoneOutcome`:

| `status` | Meaning |
|---|---|
| `delivered` | content was handed to the target; success follows the action's confirmation above. `accepted: true` when the target acknowledged it; `playbackReport: none` when no playback report will follow |
| `executed` | a command ran |
| `refused` | with a `reason`: `target_unavailable`, `not_found`, `cannot_check`, `lookup_failed`, `not_allowed`, `policy_failed`, `no_policy_gate`, `policy_unavailable`, `invalid_control`, `unsupported_control`, `cancelled`, `no-queue` (a `play-next` on a hub speaker), or the reason given by another content interceptor's claim or by the target's own refusal (`delivery_failed` when none is given) |

A refusal after resolution arrives inside an `ok: true` result, so when `ok`
is true, read `phoneOutcome`. Results with `ok: false` carry no
`phoneOutcome`: a dial that does not resolve (`TRIGGER_NOT_REGISTERED`), a
binding outside its `when` (`CONDITION_NOT_MET`), and a dispatch that threw
(`DISPATCH_FAILED`).

## 8. The listening book

A reader with `catalog.enabled: true` publishes a printable listening book. It
is served by the generic printable-sheets route:

```
GET /api/v1/sheets/<catalog.sheet_id>.pdf
```

The page size and margin come from the household sheets config's `defaults`
(US Letter when unset). The `sheet_id` must not also be a key under `sheets:`
there, and only one enabled reader may use a given `sheet_id`. Otherwise the
download fails with a 500. The filename carries a fingerprint of the printed
numbers. An unknown or disabled book answers 404. Building it is read-only:
it fires no trigger, wakes no device and calls no Home Assistant script. The
settings are in the [schema](../trigger/schema.md#catalog).

### What can be printed

The reader must declare a `media_policy`. Without one the book has no entries.
Candidates come from three places:

- **Discovery** (for sections with neither `include_ids` nor `alias_codes`): the
  policy's approved and label-gated libraries (their items and collections,
  with artists expanded to their albums), its approved IDs with their children,
  and its allowed playlists with their members.
- **Aliases:** every reader override or shared code that resolves to `play`
  of a numeric `plex:` item. A binding with `when` or `variants` is never
  printed, because the book cannot promise a fixed title for a number whose
  meaning changes.
- **`include_ids`:** a section's own list. With `expand_album_tracks: true` each
  listed album is replaced by its tracks.

Each candidate is looked up fresh and printed only if it is a playable Plex
album, book, audiobook, collection, playlist, show, season, movie, episode or
track **and** passes the reader's media policy. A label used only to choose
printed items (`print_labels`) narrows a section and never approves anything.

### Which number is printed

For each item the book prints a number that resolves to that item under the
reader's current rules:

- the item's rating key, if dialing it resolves to the same item (direct dial
  is on and no override, shared code or command range takes that number);
- otherwise the item's first alias (in numeric order);
- otherwise the item is left out.

A section with `alias_codes` prints only those aliases. A track is printed only
if it is listed in `include_ids` (directly or through `expand_album_tracks`) or
named by an alias in `alias_codes`. Every printed number includes the reader's
`listen.prefix`.

### Layouts

The first block, **How to listen**, is generated from the same reader:

- pick up the handset, dial the number, then press `#`;
- a "Try this number" example (the first printed entry);
- where playback starts (`speaker_label`, else the target's ID);
- that the wall switch turns the speaker on or off;
- that the prefix is already included, when there is one;
- one line per destination selector (`*<selector>` with its
  `destination_labels` text, else the target ID);
- one line per command, with its full number and label, for example
  `Low volume (25%)`, `Next item`, `Back 10 seconds`.

The guide lists only the commands and selectors that are configured.

Then each section is printed in order, under its title and a divider:

| Style | Default grid | Print |
|---|---|---|
| `featured` | 2 × 3 | an outlined card with cover art, a large number, and the title |
| `dense` | 3 × 24 | compact number-and-title rows |
| `grouped` | 1 × 24 | rows under artist (default) or album headings |

`columns` and `rows` override the grid. `group_by` adds headings to any style.
Entries are sorted by title. Grouped entries are sorted by heading, and with
album grouping or `album_gap_pt` they keep album and track order. An entry with
no artist or album goes under "Other selections". `show` chooses which fields
are printed: the title (on by default), the artist and album (off by default),
and the artwork (on by default only for `featured`). In a grouped section the
artwork appears on the headings rather than on each row.

### Regenerating

Every download builds the book again from the current reader, bindings,
library and policy. A change to the library or to a playlist or label is
included the next time the book is downloaded. `phone.yml` is read at boot, so
after editing bindings, selectors, commands or the catalog, restart the
backend and download the book again. Reprint whenever the fingerprint in the
filename changes, because the printed numbers have changed.

## 9. Checking a dial without playing

```
GET /api/v1/trigger/<location>/phone/<value>?dryRun=1
```

Use the value without `#` (`4567`, `4567*2`, `0*001`). The response shows the
resolved `action`, `target` and `response`, including `phoneContentSource`
for content and `kind: phone-control` for a command. A dry run checks
resolution only. It skips media policy, the target check, delivery and the
indicator, so an approved-looking dry run can still be refused for real. The
same URL without `dryRun` dispatches as a dial would, but without the
handset's playback confirmation or indicator cues.

## Not handled

Ordinary telephone calls stay with the household's existing provider. The
backend only reads the ATA's syslog. It does not route SIP, intercept or answer
calls, or play audio, silence or recorded prompts into the handset. It also
does not identify the caller.

## Files

- **Phone input:** `__backend/src/1_adapters/hardware/phone-dial/PhoneDialAdapter.mjs`, started by `__capabilities/device-dispatch/server/composition/phoneDial.mjs`
- **Config and resolution:** `__capabilities/device-dispatch/server/adapters/parsers/phoneParser.mjs`, `domain/services/PhoneResolver.mjs`
- **Policy, delivery, controls:** `application/MediaPolicyInterceptor.mjs`, `application/responseHandlers.mjs`, `application/TriggerDispatchService.mjs`, `composition/phoneControls.mjs` (all under `__capabilities/device-dispatch/server/`); the gate is `MediaPolicyGate` in `__capabilities/content-catalog/server/application/`; hub speaker loads (including the `no-queue` refusal) in `__backend/src/3_applications/devices/services/HubSpeakerLoad.mjs`, and `playbackReport` / `commandAcknowledged` in `WakeAndLoadService.mjs` beside it
- **Indicator:** `__capabilities/device-dispatch/server/application/PhoneFeedbackService.mjs` (per-action confirmation), wired in `__backend/src/app.mjs`; screen progress and hub status are mapped to indicator reports by `phoneProgressPhase` and `phoneHubProgress` in `composition/phoneDial.mjs`
- **Tests:** `PhoneFeedbackService.test.mjs` (indicator cues), `TriggerDispatchService.phone.test.mjs` (dial dispatch, controls and the indicator end to end, plus `phoneProgressPhase` and `phoneHubProgress`), `PhoneListeningBook.test.mjs`, all under `__capabilities/device-dispatch/server/application/`; `composition/phoneControls.test.mjs` and `adapters/parsers/phoneParser.test.mjs` beside those files; `playbackReport` and `commandAcknowledged` in `tests/isolated/application/devices/WakeAndLoadService.playbackReport.test.mjs`; the hub `no-queue` refusal in `WakeAndLoadService.hubSpeaker.test.mjs`
- **Listening book:** `__capabilities/device-dispatch/server/application/PhoneListeningBook.mjs`, `__capabilities/content-catalog/server/adapters/RegistryPhoneCatalog.mjs`, `__backend/src/5_composition/modules/printableSheets.mjs`, the `dial-number` cell in `__backend/src/1_rendering/pdf/cellRenderers.mjs`
