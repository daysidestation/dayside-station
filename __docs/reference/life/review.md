# Life review

A review is one question a person asks about a stretch of their own life. They
answer it from memory first, then look at dated moments from their own records,
write down any decisions, optionally write a letter, and seal it. Thirty days
later a follow-up asks whether looking at the records helped.

It lives in `__app_modules/personal/life/`: `server/domain/review/` (rules),
`server/application/review/` (use cases), `server/adapters/` (the file store and
the Notes reader), `server/api/life/reviews.mjs` (routes) and
`browser/views/review/` (Tools → Reflect).

## The steps

1. **From memory.** The person answers with nothing shown. No record is read
   and no model is asked until this answer is saved.
2. **With evidence.** Up to 12 moments are shown, one per twelfth of the period.
   The person can keep or drop a moment, write a correction, add a moment that
   is missing, and say what mattered. From the first moment shown, the memory
   answer, the question and the period can no longer change.
3. **Decide.** Any number of decisions, each one of keep, change, release or
   remember. You can also continue without making a decision. To revisit an
   existing goal, write a decision, choose a goal and confirm **Link goal**.
   Remove the link at any time before sealing.
4. **Letter.** Optional. Sealing happens here and makes the review read-only.
5. **Follow-up.** Opens 30 days after sealing. Three answers, saved together,
   once.

Choose a calendar year in the selected time zone or enter custom dates. The
**Through** field includes the selected day. The API stores the next day as its exclusive end date. A draft saves on every step change and resumes at the
saved step on any device. Use **Save and close** before switching tabs.
Reloading with unsaved edits triggers the browser's leave warning.

Only the private decision stores the goal reference. The plan, its history
and the task list stay unchanged. The goal picker and follow-up link appear
only when Goals is enabled and the selected member is the signed-in account.
The link shows the current name from that person's plan. A missing goal
leaves the decision readable. Hiding Goals preserves existing links.

## Who can see a review

Only the signed-in account that wrote it.

- Every route needs a signed-in session that carries a session id. A token
  without one gets 401, as does a session that has been signed out.
- The owner is taken from the session. Nothing in the query, the body or the
  path names a person, and the member selector has no effect on Review.
- An id that belongs to someone else gets the same 404 as an id that does not
  exist.
- No other route, agent tool, notification or scheduled job reads a review. The
  review service is built in `composition.mjs` and handed to its router only.
- A review id and review text are never in a URL: every call that names a
  review is a POST with the id in the JSON body. Review routes are mounted
  ahead of the Life request log, so that log has no line for them.
- Review code logs counts, the id of the model that ranked, and reason codes.
  It does not log a question, a caption, a review id or an error message.

### Review permissions

When scoped access is enforced, the signed-in account also needs the
corresponding permission for its own person.

| Permission | Operations under `/api/v1/life/reviews` |
| --- | --- |
| `life.reviews.read` | `GET` and `HEAD` on `/` and `/due`, plus `POST /load` |
| `life.reviews.write` | `POST` on `/`, `/save`, `/moments`, `/seal` and `/followup` |

Opening a review leaves it unchanged. Asking for moments saves the selection
and advances the revision. A write returns the updated review. The full
workflow needs both permissions.

Neither permission has default grants. Existing `life.history` and `life.write`
grants still cover the log and plan as applicable. **Before enforcing the
split**, [review each existing member's access](../../runbooks/life-review-access.md).
An account missing a required grant gets 403. A guardian acting for a child
gets 403 at the permission gate or, if explicitly allowed through on a read,
404 at the review owner check. The child's reviews stay private.

An account is an owner only when the profile listing has an entry of exactly
that name. A session whose account name has no such entry gets 404 and no
directory is made for it.

### Startup check

A sign-in names an account by the `username` field of its profile, and Life
keys a person's files by the profile's directory name. Review treats the two as
one value. At startup it compares them for every profile. If any differ, review
routes are not mounted. Requests that pass the permission gate get 404.
The server logs one line.

```
life.review.not-mounted { reason: 'profile_identity_mismatch', count, directories }
```

`directories` holds directory names and nothing else from a profile. The same
line is written with `reason: 'no_profile_listing'` when the host passes no way
to list profiles, and with `reason: 'profile_listing_failed'` when listing them
throws.

Reflect then reads "Review is not available on this install." Fix the
profile (or its directory name) and restart.

When review routes are not mounted, the 404 comes from the Life username
middleware and its body differs from `{ error: 'not_found' }`. The browser
keys on the status, never on the body.

## Routes

All under `/api/v1/life/reviews`. Responses carry `Cache-Control: private, no-store`.

| Route | Body | Answer |
| --- | --- | --- |
| `GET /` | | `{ reviews: [row] }`, newest first |
| `GET /due` | | `{ due: boolean }`: a follow-up of this account is due |
| `POST /` | `{ question, period: { start, end, zone } }` | 201 `{ review }` |
| `POST /load` | `{ id }` | `{ review, unavailable, notes }` |
| `POST /save` | `{ id, revision, ...sections }` | `{ review }` |
| `POST /moments` | `{ id, revision }` | `{ review, shown, ranking, notes }` |
| `POST /seal` | `{ id, revision }` | `{ review }` |
| `POST /followup` | `{ id, revision, saw, affectedDay, worthIt, worthItNote?, specific?, repeat? }` | `{ review }` |

Save sections, each optional, each replacing that section: `cursor` (1 to 4),
`question`, `period`, `memory` (list of texts), `materials`
(`[{ ref, kept, correction }]`), `evidence` (`[{ text, materialRef? }]`),
`added` (`[{ text, occurredOn? }]`), `decisions` (`[{ kind, text, goalId? }]`), `letter`
(`{ text }` or `null`).

| Status | Reason |
| --- | --- |
| 400 | `invalid` |
| 401 | Session missing or expired (`login_required` at the owner check) |
| 403 | The permission gate refused access |
| 404 | `not_found` |
| 409 | `stale_revision`, `sealed`, `frozen`, `baseline_required`, `not_sealed`, `followup_done`, `not_due`, `load_limit`, `review_limit`, `exists` |
| 500 | `save_failed` |
| 503 | Access policy unavailable |

- `invalid` covers a field that fails its check and a `revision` that is
  missing or not a whole number. `stale_revision` is for a whole number that
  differs from the stored one.
- `not_found` also answers an `id` that is not 32 lowercase hex characters.
- `not_due` answers a follow-up sent before `followUp.dueOn`. Nothing is
  written, so the follow-up can still be answered once it is due.
- `load_limit` answers `POST /moments` on a review that already recorded 20
  loads. No record is read and no model is asked.
- `review_limit` answers `POST /` when the account already has 200 reviews.

`review` is the stored document without its owner key, plus `followUpState`
(`none`, `waiting`, `due` or `complete`), `noReturn`, and `kept`
(`{ model, spread }`: kept moments counted by how each was picked). Answers
from memory, what mattered and added moments all live in `review.responses`,
told apart by `basis` (`memory`, `evidence`, `added`).

`unavailable` lists indexes into `review.materials` whose source can no longer
be opened. `notes` is `{ offered: true }`, or `{ offered: false, reason }` with
`not_owner`, `not_configured`, `no_notebook` or `unavailable`.

## Storage

One file per review: `<data>/users/<owner>/life/reviews/<id>.yml`. There is no
delete.

- The store is built for one owner and has no method that names another. The
  owner key must be one safe path segment. An id must be 32 lowercase hex
  characters, the form the server makes.
- A listing leaves out a file it cannot read or parse, a file that is not a
  review document and a file whose name is not an id, and logs how many it
  left out. Opening one such file by id still answers 500.
- One account holds at most 200 reviews, and one review records at most 20
  moment loads (`MAX_REVIEWS` and `MAX_LOADS` in `reviewRules.mjs`).
- Every save carries the `revision` it loaded. A save whose revision differs
  from the file is refused with `stale_revision`, and the browser reloads.
- The document read is the document written, so keys this code does not know
  stay in the file.
- A sealed review accepts one more write, the follow-up, and then nothing.

## Moments

A moment is a reference to a record, never a copy of it:

- `{ context: 'lifelog', source, date, key? }`: one record of a lifelog source,
  or the source's whole day when its records have no id.
- `{ context: 'notes', date, key }`: a note in the resonance notebook, dated by
  its created time in the review's zone.

Each shown moment keeps a caption of at most 120 characters, taken when it is
shown, so a sealed review still reads sensibly after its source is trimmed or
trashed. Such a moment is marked "Source no longer available".

### How moments are chosen

The period is cut into 12 equal slices. Up to 10 candidates per slice are drawn
at random and sent to the typed-decision gateway in chunks of 20, one yes/no
question each: is this moment likely to help answer the question. Nine slices
show their best-ranked candidate (`pickedBy: model`). Three slices, chosen at
random, show a random candidate, preferring a source not shown yet
(`pickedBy: spread`).

The request holds the question and, per candidate, its caption, date and source
name. It holds no record body, reference, review id or owner. A journal message
is captioned by source and time of day and is never sent; it can appear only
through the spread draw.

If the gateway is not configured, fails or does not answer within 5 seconds,
every slice uses the spread draw. The 5 seconds are counted by a timer in the
ranker as well as by the gateway, so a gateway call that never settles still
ends in the spread draw. In each of these cases the load is recorded with
`ranking: fallback`. The review works the same and shows no error.

### Coverage

Step 2 lists every source the review read, with the first and last date it had
data for in the period, or "not available for this period". Some sources keep
only recent data where the aggregator can read it, so a missing range means the
review could not read those dates. It does not mean nothing happened.

### Notes

Resonance notes are offered only to the account configured as the Notes owner.
The notebook is found by title: household `life` app config
`review.resonance_notebook`, default `Resonance`. A note filed into another
notebook is no longer offered, and a moment that pointed at it is marked as no
longer available.

## The follow-up

Sealing sets `followUp.dueOn` to the sealing date plus 30 days, in the review's
zone. From that date a card appears on the person's own Now view. The card is
fetched from `GET /reviews/due`, and only when the member shown is the
signed-in account. Nothing is pushed and nobody is asked.

Before that date the follow-up cannot be answered: the server refuses it with
`not_due`, compared on the local date in the review's zone, and Tools → Reflect
shows the date it opens in place of the form. The worth-it choice is required.
The two text answers may be left empty.

A follow-up left unanswered more than 30 days past its date is reported as
`noReturn`. The review stays readable and the follow-up can still be answered.
An answer that late is stored, and the review stays `noReturn`.

## Comparing memory with records

The sealed view places memory beside the author's account after seeing the
records. It counts the kept suggestions from ranking and random selection.
Expand the source section to check the original captions, corrections and gaps.

The follow-up accepts two optional booleans. Only the author judges whether
they named a specific insight (`specific`) and whether this was their second
attempt after an unclear result (`repeat`). Both stay in the private review.
The view derives the result from those answers on every read.

- A specific discovery worth the effort passes.
- A blank discovery, a negative answer on effort, or missing the return window
  means the pilot did not pass. A late answer remains readable.
- An unclear discovery or unsure answer calls for one more question. A second
  unclear result ends the pilot without a pass.
- A positive answer with text and no specificity assessment remains unassessed.

For example, someone recalls a summer trip, then recognizes a weekly walk in
calendar entries. They correct a canceled walk, keep the others and write a
decision to protect that time. At follow-up they can check the kept dates and
describe whether the decision changed an ordinary week. The calendar remains
the source. Review owns the correction and decision. The plan is unchanged.

## Log lines

Each carries counts and codes only.

| Event | When | Fields |
| --- | --- | --- |
| `life.review.not-mounted` | The startup check refused to mount the routes | `reason`, `count`, `directories` |
| `life.review.moments-loaded` | A step 2 load finished | `candidates`, `shown`, `ranking` |
| `life.review.ranked` | The gateway ranked the pool | `candidates`, `chunks`, `model` |
| `life.review.ranking-failed` | The gateway failed or timed out; the load falls back | `candidates`, `chunks`, `reason` |
| `life.review.notes-unavailable` | Notes could not be reached during a load | `reason` |
| `life.review.availability-unchecked` | Opening a review could not check whether its sources still exist | `context`, `reason` |
| `life.review.files-skipped` | A listing left out files it could not use | `count` |
| `life.review.request-failed` | A route answered 500 | `reason` |

`reason` is an error code or an error class name, never an error message: a
filesystem message would hold a path that ends in a review id.

## Tests

```bash
npm run test:file -- __app_modules/personal/life/server __app_modules/personal/life/browser
```

`server/review.acceptance.test.mjs` runs the wired router, service and file
store in a temporary directory with fakes for records, notes and the model.
