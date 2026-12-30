# Patterns and Anti-Patterns

> The mistakes that lose data or tell someone something false while every import check passes, and what to do instead.

The [DDD reference](./ddd-reference.md) says which layer may import what, and the gates enforce most of that. This page
covers what an import check cannot see: what a value means, who owns it, and what happens when a step fails.
Examples marked as anti-patterns describe code to avoid copying.

The [application model](../application-model.md) covers how interface parts nest. [Loading shapes](../loading-shapes.md) covers what they show while they wait.

For mistakes inside one layer, see the anti-pattern tables in the [API](./api-layer-guidelines.md#anti-patterns-summary),
[application](./application-layer-guidelines.md#anti-patterns-summary),
[rendering](./rendering-layer-guidelines.md#anti-patterns-summary) and
[system](./system-layer-guidelines.md#anti-patterns-summary) guidelines.

## The short version

| When you | Do | Don't |
|---|---|---|
| [Amend a stored file](#1-a-failed-read-is-not-an-empty-file) | Refuse when it cannot be read | Treat unreadable as empty and write it back |
| [Cache what you store](#2-the-cache-follows-the-disk) | Update the cache after the write lands | Edit the cached object, then try to save |
| [Change two records](#3-one-change-in-several-writes-can-be-finished-later) | Give the change an ID and let a retry finish it | Assume the second write follows the first |
| [Move or merge records](#4-remove-the-source-last) | Remove the source after checking the target | Delete, then hope the copy was complete |
| [Report a result](#5-report-what-you-know-and-no-more) | Keep accepted, done and confirmed apart | Answer `ok` because nothing threw |
| [Return a failure](#6-outcomes-are-returned-faults-are-thrown) | Return expected outcomes by name, throw faults | Return `{ error }` that a caller can miss |
| [Lack a value](#7-unknown-has-its-own-value) | Say unknown, zero, none and unlimited differently | Use `?? 0`, or a missing field with a meaning |
| [Compare or store an ID](#8-one-canonical-id-with-its-scope) | Make it canonical once, and keep its scope | Compare raw strings, or drop the person or household |
| [Use another context's data](#9-the-owner-publishes-the-fact) | Read a fact its owner publishes | Copy the owner's rule or constant |
| [React to an event](#10-events-arrive-late-twice-and-out-of-order) | Use the event's own time, order and subject | Assume it is new, single and about you |
| [Control a device](#11-act-on-a-device-only-on-its-own-evidence) | Check its current state just before acting | Act on what you started earlier |
| [Share data](#12-share-by-naming-fields) | Copy named fields, default to private | Spread the record and remove what looks private |
| [Support a provider](#13-provider-facts-stop-at-the-adapter) | Translate to a neutral fact in the adapter | Branch on the provider's name further in |
| [Define a port](#14-a-port-is-a-promise-with-tests) | Prove it against two adapters | Trust a fake that agrees with the caller |
| [Install content](#15-deliver-content-through-existing-providers) | Use the same reader and access rules as household content | Add a provider, catalog or permission for the way it arrived |

## Storage

### 1. A failed read is not an empty file

One file often holds many records. If a reader answers "empty" for a file it could not read, the next small edit
replaces everything in it.

```javascript
// WRONG: a corrupt file becomes {}, and the save keeps only the new memo
const memos = loadYamlSafe(path) || {};
memos[id] = memo;
saveYaml(path, memos);

// RIGHT: only a file that is absent starts empty; anything else throws and nothing is written
const { found, value } = loadYamlForUpdate(path, isMemoMap);
saveYaml(path, { ...(found ? value : {}), [id]: memo });
```

- Check the shape of the whole document, not only that it parsed. A list where a map belongs is damage too.
- Read and write inside the same lock or queue, or two saves can each drop the other's change.
- A change that changes nothing writes nothing.
- A read must never write. Serve a default from memory and leave the file alone.
- The [helper table](./ddd-reference.md#filesystem-access) says which `FileIO` reader fits which need.

For guarded amendments see `#readAnnotations` and the memo writer in [`YamlFinanceDatastore`](../../../../__app_modules/money/finance/server/adapters/persistence/YamlFinanceDatastore.mjs). Its permissive `#readData` is unsuitable for amendments.
[Storage regression tests](../../../../tests/isolated/application/guardedAmendments.test.mjs) exercise malformed records, aliases and archive replay.

### 2. The cache follows the disk

Changing the cached object before saving means a failed write leaves the process believing something the disk does not
hold. Everything looks right until the next restart. Build the next document, write it, then publish it to the cache.
Let the failure reach the caller, and announce the change only after the write.

Example: [`YamlMediaProgressMemory`](../../../../__capabilities/playback/server/adapters/persistence/YamlMediaProgressMemory.mjs).

### 3. One change in several writes can be finished later

A process can stop between any two writes. "These two lines cannot be separated" is never true of two files.

- Use one transaction when the store has them.
- Otherwise give the change an ID that every record carries. A retry, or the next start, finds the missing step by that ID.
- Make each step safe to repeat. A payment is found by its ID, never paid again because the reply was lost.
- Do not acknowledge the sender until the last required write is done.
- Test it by stopping after each write in turn.

Examples: [`FitnessSchoolAssessmentBridge`](../../../../__app_modules/learning/school/server/application/FitnessSchoolAssessmentBridge.mjs)
and its [flow test](../../../../tests/isolated/application/school/fitnessSchoolAssessment.flow.test.mjs), which stops after every write.

### 4. Remove the source last

Merge, move, rotate and archive all have the same order: copy, check that everything arrived, then remove. Refuse first
if source and target are the same record. List everything the record owns, including files beside it. Check what the
delete returned. If anything is incomplete, keep the source.

Example: `mergeSessions` in [`SessionService`](../../../../__app_modules/wellness/fitness/server/application/services/SessionService.mjs).

## Results

### 5. Report what you know, and no more

Several different facts hide behind "it worked":

| Fact | Means |
|---|---|
| Accepted | The request passed every check |
| Dispatched | It left for the device or provider |
| Succeeded | The other side said it did it |
| Confirmed | Something observed the effect |
| Failed | The other side said it did not |
| Unconfirmed | Nobody answered |

Carry the ones your caller needs as separate fields. "Unconfirmed" is neither success nor failure, and it is not a reason
to send again: a second print job prints a second copy.

- Await a write before counting it, and change your own copy only after the owner accepted it.
- Once the main write is stored, a failed follow-up is a warning beside the success. It does not turn the save into an error.
- A scheduled job that did nothing it was asked to do has failed.

Examples: [`readPrintOutcome`](../../../../__backend/src/2_domains/core/utils/printOutcome.mjs),
[`TriggerDispatchService`](../../../../__capabilities/device-dispatch/server/application/TriggerDispatchService.mjs),
`save` in [`FitnessSessionOperations`](../../../../__app_modules/wellness/fitness/server/application/services/FitnessSessionOperations.mjs).

### 6. Outcomes are returned, faults are thrown

- An **outcome** is an answer the use case expects: saved, conflict, invalid, not found. Return it by name, for example
  `{ outcome: 'conflict' }`.
- A **fault** is anything that stopped the use case from answering: a disk error, a provider that is down. Throw it.

`{ success: false, error }` mixes the two, and callers such as a scheduler read a returned object as success. Where a
service still returns one, translate it to a throw at the caller that needs a failure.

HTTP codes belong to the router. A use case never returns 409, and a router never answers with exception text.

Examples: [`StudyLayoutService`](../../../../__capabilities/content-catalog/server/application/services/StudyLayoutService.mjs)
for outcomes, [`NewsReporterJobExecutor`](../../../../__app_modules/media/newsreporter/server/application/NewsReporterJobExecutor.mjs)
for the translation.

### 7. Unknown has its own value

Zero, none, unknown, unlimited and "not my decision" are different answers. Decide how each is written, and refuse a
value that is none of them.

| Written as | Meaning in an Arcade grant |
|---|---|
| No grant (`null`) | This provider has no opinion; ask the next one |
| `grantedMs: null` | Unlimited, stated on purpose |
| `grantedMs: 0` | None left |
| `grantedMs` missing | A fault, never "unlimited" |

- A provider that **failed** did not abstain. Do not fall back to another source as if it had.
- A source that is unavailable must not erase what it supplied before. One that answered "nothing" may.
- Do not show a verdict that depends on a number you do not have.
- `value || fallback` replaces a real zero. Use `??`, and only when absent truly means the fallback.

Examples: [`arcadeGameBudget`](../../../../__app_modules/games/arcade/server/domain/services/arcadeGameBudget.mjs),
[`CompositeArcadeGameTimeGrants`](../../../../__app_modules/games/arcade/server/adapters/CompositeArcadeGameTimeGrants.mjs),
[`IHealthObservationSource`](../../../../__app_modules/wellness/health/server/application/health/ports/IHealthObservationSource.mjs).

## Meaning and ownership

### 8. One canonical ID, with its scope

- Make an ID canonical once, at the edge of the operation, and use that value for the read, write, event and reply.
- If a request names the record twice and the two disagree, refuse it before any side effect.
- An ID is unique only inside its scope. A session ID needs its household, and a ledger entry needs its person. Leave the
  scope out of a key or path and two owners share one record.
- If an ID alone matches several records, answer that it is ambiguous. Never take the first.
- Equal contents do not make two records one. Two walks of the same length are two walks.

Examples: `canonicalSaveId` in [`sessionRecords`](../../../../__app_modules/wellness/fitness/server/application/sessionRecords.mjs),
[`FitnessLifelogSource`](../../../../__app_modules/wellness/health/server/adapters/health/sources/FitnessLifelogSource.mjs).

### 9. The owner publishes the fact

If Economy needs to know when a workout is final, it must not copy the 30-minute rule from Fitness. The copy is right
until Fitness changes its rule. Fitness puts the time in its event, and Economy waits for that time.

- Ask the owner for the answer, not for the inputs to work it out again.
- State the unit and the meaning in the name: `playedMs` in this session, or in the whole sitting?
- One value has one source. Derive the duration from start and end in one place instead of storing three that can disagree.
- Time rules have owners too. A study day comes from School's calendar. Adding 24 hours is wrong on two days each year.
- Credit goes to the person the evidence names, never to everyone who was in the room.

Examples: [`sessionEndedPayload`](../../../../__app_modules/wellness/fitness/server/application/services/sessionEndedPayload.mjs),
[`MarketCalendar`](../../../../__app_modules/money/economy/server/adapters/market/MarketCalendar.mjs).

## Events and devices

### 10. Events arrive late, twice and out of order

- Measure a window from the time in the event, not from when it arrived.
- Compare order before replacing state. If the order is unknown, read a fresh snapshot.
- Handle a retired fact as well as a new one.
- Repeating an event must not repeat its effect.
- A subscription has an owner that ends it. A second start must not leave two listeners.
- Say in the event which household, person and device it is about.

The list of events and their listeners is in [business events](../business-events.md). Examples:
[`agendaStatusModel`](../../../../__app_modules/learning/school/browser/status/agendaStatusModel.js),
[`EmulatorAccessPolicy`](../../../../__app_modules/games/emulator/server/application/EmulatorAccessPolicy.mjs).

### 11. Act on a device only on its own evidence

Something playing somewhere does not mean this TV is busy, and a screen you turned on an hour ago may be showing someone
else's film now.

- An event that does not name the device says nothing about it.
- Before turning something off, check with a fresh report that it still shows what you started. No report means no action.
- Offer only the commands the current item takes, and check again when the command is sent.
- Never catch up on a missed start after its window has passed.

Examples: [`evaluateAmbientSchedule`](../../../../__app_modules/household/screens/server/domain/ambient/evaluateAmbientSchedule.mjs),
[`PlaybackPresenceTracker`](../../../../__app_modules/household/donow/server/application/presence/PlaybackPresenceTracker.mjs),
[`SessionControlService`](../../../../__backend/src/3_applications/devices/services/SessionControlService.mjs).

## Boundaries

### 12. Share by naming fields

Spreading a record into a reply publishes every field added to it later. Build the reply from a list of names, at every
level: a permitted `photos` field must not carry each photo object whole.

- A missing privacy record means private. An unreadable one means nothing is served.
- Record that something is private before its bytes can be reached.
- Check permission again after any wait, just before sending. It can be revoked while you sign the reply.
- Storage paths and exception text never leave the station.

Examples: [`schoolWorkPolicy`](../../../../__app_modules/personal/weekly-review/server/domain/schoolWorkPolicy.mjs),
[`AssetVisibility`](../../../../__capabilities/learning/server/application/AssetVisibility.mjs),
[`GuestGateway`](../../../../__capabilities/connectivity/server/application/GuestGateway.mjs).

### 13. Provider facts stop at the adapter

Renaming a variable does not remove a provider. If the domain reads `strava.sportType` in one place and
`activity.sportType` in another, the same run is treated in two ways. The adapter reads both and hands inward one fact:
the sport.

The test: could another provider supply the same facts without a change to domain, application or API code? If not, the
provider has leaked.

Example: [`activityFacts`](../../../../__app_modules/wellness/fitness/server/adapters/persistence/activityFacts.mjs).

### 14. A port is a promise with tests

An interface with one implementation describes that implementation. The usual faults are a method the caller needs that the
port never declares, and a fake that has a method the real object lost.

- Declare every operation the callers use, including optional ones and what they answer when unsupported.
- For interchangeable ports, run one contract against at least two different adapters, one in memory. For a single implementation, document why and test its behavior with the real adapter.
- In application tests use that in-memory adapter, or a real object that has been saved and loaded. A hand-made fake
  agrees with whatever you believed when you wrote it.
- Check required ports when wiring. A missing store must stop the start, not switch the feature off.

How to write one: [Filesystem Access](./ddd-reference.md#filesystem-access) lists the ports with a contract, and
[`portContract.mjs`](../../../../tests/_lib/portContract.mjs) runs them.

### 15. Deliver content through existing providers

**Before adding an adapter, name the operation the existing provider cannot perform.** A download, demo seed or
import tells us how an item arrived. That fact alone must never introduce a runtime provider, ID prefix, application
port method, parallel catalog or access exception. Section 13 covers how to isolate a provider once one is justified.

**Anti-pattern in Fitness.** `StarterFitnessCatalog` builds a second show hierarchy. The application port exposes
`STARTER_FITNESS_LIBRARY` and `listInstalledShows()`. The scope check admits that library even when it is absent
from the allowed set. Renaming the constant or moving the branch into a wrapper keeps the same dependency.

**Preferred design.** Install a workout series in the format the [file adapter](../../../../__backend/src/1_adapters/content/media/files/FileAdapter.mjs)
already reads. Use the normal collection settings to include it in Fitness. A household can play the series without
Plex. If the household later chooses Plex, its API is a distinct way to access the same program. A lesson or structured
workout should use its module's existing reader and schema.

- Let the installer own the manifest, verification, attribution, updates and safe removal. Keep origin and edition
  records so an update can distinguish managed files from household edits.
- Enforce access and withdrawal rules on every route to managed bytes, including direct file URLs. If the ordinary
  path lacks a required check, add the capability at the shared boundary before exposing the files. Keep protected
  assets out of unrestricted folders.
- Preserve existing references, progress and history when changing providers. Verify the destination before retiring
  the old path, as in [section 4](#4-remove-the-source-last).

**Review test.** Give the same workout to two empty stations, once by household import and once by pack installation.
With the same permissions, both must browse, order, play, resume and record progress through the same application
code. Exclude the collection and verify both disappear from Fitness. Withdraw the managed copy and verify its old
URLs fail while the household copy still works. A genuinely new access protocol can justify an adapter. Document
the missing operation and test the [port contract](#14-a-port-is-a-promise-with-tests).

## What is checked for you

| Checked by a gate | Left to you and the reviewer |
|---|---|
| Imports between layers and owners, direct file access, timers in applications (`audit:layers`, `audit:owners`, `audit:fs`) | Everything in sections 1 to 12 |
| Files that name a provider in inner layers, as a count that may only fall | Whether a neutral name still carries a provider's rule |
| Links and paths in reference pages (`audit:docs`) | Whether the page still says what the code does |
| That a port contract covers two adapter classes | Whether the port needs a contract at all |
| Layer and owner imports | Whether a new adapter exists only because content arrived in a pack, import or demo |

A static importer can itself be unused. Trace it from a runtime entry before treating a port as live. The documentation check skips fenced examples. Before you call a change finished, ask:

1. If this read fails, what does the next write destroy?
2. If the process stops after each write, what finishes the job?
3. Does the answer claim more than was observed?
4. Can the caller tell zero, unknown and failed apart?
5. Which person, household and device is this about, and is that in the key?
6. Am I repeating a rule that another context owns?
7. What if this event comes twice, late, or not at all?
8. Did a test fail before the fix, using the real serializer and adapter?
9. If the household supplied the same content itself, which runtime code or permission would change, and why?

## Related documentation

- [DDD reference](./ddd-reference.md): layers, ports, use cases and error classes
- [Decision register](./decision-register.md): exceptions that were agreed, and why
- [Core data model](../3-data-model.md): who owns each stored record
- [Business events](../business-events.md): events, publishers and listeners
