# Learning architecture and session rules

[Learning](README.md) shares published content, participant assignments and presentation
components across hosts. A learner working through a workbook and a presenter advancing
slides have different rules for what comes next.

## Who owns each decision?

| Owner | Decision | Entry point |
| --- | --- | --- |
| Learning | Validate modules, publish revisions, run polls and project a safe audience view | [Portable lesson](../../../__capabilities/learning/portable/lesson.mjs), [room](../../../__capabilities/learning/server/domain/Room.mjs) |
| Instruct | Publish plans, pin each enrollment to a revision and freeze each lesson at first launch | [Instructor workflows and owner acceptance](instruct.md) |
| Household Identity | Bind devices to participants and assign session roles | [Session roster](../../../__capabilities/household-identity/portable/sessionRoster.mjs) |
| Screen Host | Capture gamepad actions and report connected devices | [Browser input](../../../__capabilities/screen-host/browser/input.mjs) |
| Household Agenda | Choose attendees, schedule presenters, record substitutions and advance rotations | [Agenda reference](../household/agenda.md) |
| Content Catalog | Resolve participant-aware targets and coordinate launch, retry and resume | [Participant launch contract](../content/participant-launch.md) |
| Party Games | Bind teams, arbitrate the first buzz and apply game-specific scoring | [Party Games reference](../gaming/party-games.md) |
| School | Verify enrollment, adopt a mapping, record evidence and decide mastery | [Assignment](../../../__app_modules/learning/school/server/application/LessonAssignment.mjs), [evidence](../../../__app_modules/learning/school/server/application/RoomEvidence.mjs) |

The [installed composition](../../../__backend/src/5_composition/learning.mjs) supplies
content providers, storage location and household authority. [Room orchestration](../../../__capabilities/learning/server/application/RunRoom.mjs)
coordinates storage and result delivery. Domain rules operate on values. The
[DDD reference](../core/layers-of-abstraction/ddd-reference.md) describes the dependency
direction. In particular, Learning has no need to import School, Agenda or Party Games.

## Instruction across hosts

An Instruct plan can refer to a published lesson. The learner’s first launch fixes
the plan and selected activities. Learning owns the room and its pending question.
School, Piano and Fitness each verify and store their own results. Instruct uses a
receipt to decide progress once for each enrollment, activity slot and step.
A demonstration or closing a session alone earns no credit.

Agenda and Instruct share calendar and selection functions. Showrunner and
Instruct share display arbitration. Each app keeps its own records and permissions.
The [Instruct guide](instruct.md) describes the Teacher links, session recovery,
restricted accounts and checks before deployment.

## From draft to room

1. Admin and paper capture both produce the same draft. A beat has a stable ID,
   a versioned module in `use`, module inputs in `with` and, when relevant, response
   and attribution rules. For example, this is a two-choice question in a private draft.

   ```json
   {
     "id": "first-growth",
     "use": "choice@1",
     "with": { "prompt": "Which grows first?", "options": ["Root", "Flower"] },
     "response": "each",
     "answerKey": 0
   }
   ```

   The zero-based key stays outside the audience inputs. An audience projection copies
   only declared fields and approved narration. Keep private material out of those fields.
2. **Save** advances the draft revision. **Publish** creates a separate revision
   that a session can pin. A stale save or publish must be reconciled against the newer
   draft. The [repository](../../../__capabilities/learning/server/adapters/LessonRepository.mjs)
   installs complete events with hard links, so the content filesystem must support them.
3. The [TV entry](../../../frontend/src/composition/participants/LessonApp.jsx) accepts
   a prepared launch from Agenda or begins a direct launch. Resuming reattaches the
   existing room. A new family room selects the latest publication. A School attempt
   selects the teacher's adopted revision and mapping.
4. The [presentation check](../../../__capabilities/learning/browser/usePresentation.js)
   evaluates remaining slides against the installed renderers, width, audio support,
   connected inputs and response capacity. A transcript can replace unsupported playback.
   A blocking warning identifies the slide and what to change. Browser audio support
   cannot tell whether a TV is muted.

## A person, a role and a device

Suppose Bailey is scheduled to teach. Agenda provides Bailey's participant ID. Bailey
selects their portrait with a gamepad, then pairs a phone. These are two controls for
one participant. Bailey can present and answer the same poll. A later School assignment
uses School's own enrollment check before any answer can earn credit.

| Event | Effect |
| --- | --- |
| A guest joins by nickname | The name belongs to the session. No permanent directory entry is created. |
| Two pads claim one person | The first claim stands. Use explicit transfer to move control, or pair a companion to share it. |
| TV approves **Slides only** | The phone can present. It has no named ballot. |
| TV approves **Vote as** | The phone shares that participant's ballot with their controller. |
| A sibling helps | The helper can drive the slides. The scheduled presenter remains assigned. |
| An authorized host records a takeover | Agenda records a one-date substitution. The room changes presenter after acknowledgement. |

For a rotation of Alex, Bailey, Casey, suppose Alex presented last and Casey substitutes
for Bailey today. Bailey is next. A lost acknowledgement leaves the change pending.
The next command retries it with the same operation ID before applying later changes.
A closed date cannot be rewritten. See [launch and handoff](../../../__capabilities/learning/server/application/LaunchLesson.mjs).

## One question, different outcomes

- **Open.** A `one` question accepts one respondent. An `each` question accepts one
  ballot per respondent. A later choice by that respondent replaces the earlier choice
  until close. Anonymous inputs use temporary slots. A named response needs a bound
  household user or guest. An explicit beat attribution setting overrides the room default.
- **Close.** The [poll](../../../__capabilities/learning/server/domain/Poll.mjs) freezes
  totals. Anonymous results omit individual choices. A School session can record
  evidence for eligible mapped answers at this point, before the presenter reveals the key.
- **Reveal.** A keyed poll can now show the answer. Tally mode gives each correct
  named respondent one point. A family poll never writes School evidence. Party Games
  retains its own competition rules.
- **Retry.** Room commands carry a command ID and room revision. Reuse the command
  ID after a lost reply. Result consumers deduplicate by event ID. School identifies
  evidence by learner, attempt and beat. Repeating a close or reveal must not award
  a second grade or point.

## School exchange

The teacher can [select workbook material](../../../__app_modules/learning/school/server/application/WorkbookPresentation.mjs)
to create a draft. It records the selected sequence and source revision. The export
filters reserved answers. A later workbook change does not rewrite a published slide.

In the other direction, School can adopt a family publication. A question is eligible
when it is a keyed `choice@1`, requests `one` or `each`, and does not explicitly
require anonymity. The teacher maps eligible questions to skills. Unmapped questions
receive no credit. Changes to the publication or mapping require explicit review.
An attempt keeps its original version even after another version is adopted.

The [learner activity host](../../../__app_modules/learning/school/browser/activities/SchoolActivityHost.jsx)
mounts the individual Guided Lesson tutor. The [teacher panel](../../../__app_modules/learning/school/browser/teacher/panels/LessonMapping.jsx)
mounts the shared room with School's fixed roster. The [screen app registry](../../../frontend/src/lib/appRegistry.js)
mounts the family room as `lesson`. These entry points determine whose policy applies.

See [module registration and rollback](lessons.md#register-a-module) and the
[seven-card integration test](../../../tests/integrated/learning/familyLesson.test.mjs).
