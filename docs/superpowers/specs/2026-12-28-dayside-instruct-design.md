# Dayside Instruct platform design

December 28, 2026 · Revised proposal · [ASCII class diagram and record shapes](2026-12-28-dayside-instruct-class-model.md)

## Intent and acceptance test

An instructor prepares work, assigns it, leads or observes a session and decides what comes next. Parents oversee participants and instructors in the same WebApp. Participants use their native apps.

The first implementation should let two learners follow the same weekly plan at different rates. An instructor can repeat a drill, present a demonstration, resume the activity and review the outcome. Editing the plan must preserve prior work. The same design must support a single lesson with no schedule.

## Approaches

| Approach | Trade-off |
|---|---|
| A · Separate consoles | Easy migration but duplicates scheduling, oversight and live coordination |
| B · Shared instruction with native activities, selected | Common plans and decisions with adapters to existing services |
| C · Central learning engine | Consistent execution at the cost of moving grading, instruments and participant state out of their owners |

Use B with a small shared model. Extract behavior when two real consumers need it. Keep local decisions with the app that can verify them. A syllabus is a Program in instructional use. A show can use a SessionPlan directly. No shared code branches on a discipline tag.

## Ownership and dependencies

| Decision | First implementation |
|---|---|
| Reuse | IAM, account sessions, content catalog, Learning rooms and polls, native planners, playback, device dispatch and Home Line media |
| Extract when connecting the second consumer | Agenda's date and selection functions, Showrunner's target coordination and receipt handling, provider editors needed by both Admin and Instruct |
| Introduce | Program and SessionPlan data, run state, inline cues, progression decisions and narrow provider interfaces |
| Preserve | All native content, grades, evidence, schedules and device behavior behind their existing owners |
| Defer | Abstract class families, generic registries beyond installed composition, speculative providers, a common assessment engine and a general presentation layer model |

Proposed owner `__app_modules/learning/instruct` contains the WebApp and its application services. Register `InstructApp.jsx` at `/instruct` with shared AppChrome, account navigation, launcher and route activity. Use [existing registration conventions](2026-12-28-application-registry-design.md) and the [API contract playbook](../../../__docs/runbooks/api-contract-playbook.md). Installed composition supplies reviewed public entries. Shared functions have no dependencies on app internals, React or transport. Admin and Instruct mount the same domain editors with different authorized contexts.

## Durable model

| Concept | Responsibility |
|---|---|
| Program | A published revision orders session plans and supplies optional schedule defaults. A course can have several syllabi referencing the same content. |
| SessionPlan | Ordered activities with stable slot IDs. Each activity names a provider and configuration. Optional section labels group activities. Optional inline cues describe presentation or direction. |
| ProgramRun | Holds the pinned revision, effective calendar, exceptions and progress cursors. For instruction it belongs to an enrollment. Reuse native enrollment IDs and ownership where they exist. |
| Occurrence | One planned opportunity. It can move or be skipped. First launch freezes the resolved plan. |
| Session and ActivityRun | A session executes the snapshot. Each running activity retains its native state as cues change. One-off sessions freeze a plan directly. |
| Attempt and Outcome | The provider returns an attributed result with optional permitted measurements and an evidence reference. |
| CursorDecision | A policy evaluates confirmed facts, then holds, advances, branches or requests review. A decision records the actor or policy, reason and expected revision. |

These are records or values. Persist only what cannot be reconstructed, including published revisions, dated changes, frozen selections, accepted decisions and provider receipts. Reference materials by owner, stable ID, revision and optional selector. Resolve access at use time. Never save credentials or temporary URLs in a plan.

## Syllabi and recurring instruction

A syllabus organizes the delivery of a course. A weekly program can repeat one SessionPlan with changing materials or schedule a sequence of different plans. A participant's enrollment supplies dates and accommodations. Appointments reserve time independently of assigned work. Self-paced programs can omit dates entirely.

### Author the whole term

In Library, edit the reusable structure and preview a sample term. In Schedule, inspect one enrollment's actual plan. Rows are stable activity slots, columns are opportunities. Opening a cell previews its resolved lesson materials, cues and selection reason. Show predictions distinctly from fixed choices and completed history. Preview edits before applying them to one occurrence, this and future unstarted occurrences, or a new syllabus revision.

| Template slot | Selection | Advance when | Week 1 | Week 2 | Week 3 |
|---|---|---|---|---|---|
| Warm-up | Rotate | Attended | A | B | C |
| Technique | Next in sequence | Completed | Drill 1 | Drill 2 | Drill 3 |
| Repertoire | Next in sequence | Mastered | Piece A | Piece A | Piece B |
| Discussion | Pick | Instructor decides | Clip 1 | Guest demonstration | Clip 3 |
| Review | Repeat | Calendar | Debrief | Debrief | Debrief |

Here Piece A was mastered in week two. Before that result, week three shows a conditional choice, never a promise of advancement. One lesson can advance each slot independently. The activity's own cues govern what happens within the lesson.

### Shared planning boundary

Extract reusable parts of [Household Agenda](../../../__docs/reference/household/agenda.md) into a proposed shared series planning capability. Keep it portable and pure. Both apps supply their own adapters through public entries. A syllabus never becomes a household meeting. No Instruct import of private Agenda code.

| Layer | Responsibility |
|---|---|
| Shared planning | Extract date calculation, row availability, effective-dated changes, one-time overrides, ordered selection and preview from Agenda's `portable/occurrences.mjs`, `presence.mjs` and `resolveTable.mjs`. Accept opaque, stable item references and explicit cursor inputs. Reuse the content catalog's existing `ListDraftEditor` and extract date-column controls where their behavior matches. |
| Agenda | Preserve household series and occurrence files, participant rotation, presenters, substitutions, held-date closure, journal, undo, launch and household permissions. Keep the existing adapter and planner behavior compatible. |
| Instruct | Own syllabus revisions, enrollment calendars, instructional progression decisions, assignment projections and accepted evidence for its courses. Supply domain-specific cell editors and authorization. The shared planner cannot grant access, grade work or infer attendance. |
| Learning and native apps | Follow the [Learning architecture](../../../__docs/reference/learning/architecture.md) for published lessons, participant launch, rooms, roles and results. Keep native planners and credit authoritative. School's existing learner-free syllabus materializes into an enrollment. Preserve its ID, profile, policies, term, passing criteria, `timingTemplate`, `schedule` and unknown fields through native writes. Do not mirror it into a second scheduler. |

Proposed interfaces separate selection from permission to advance.

- **Planning** — `expand(calendar, range, exceptions)` returns stable occurrence keys and effective dates. `resolve(template, occurrence, cursorBySlot, sequences, overrides)` returns ordered selections, provenance, diagnostics and candidate cursor changes. Accept explicit inputs for clocks and catalog versions. Browser and server use the same functions. Server rechecks revisions, identity and permissions before committing.
- **Selection** — `repeat` keeps a value, `next` walks a pinned ordered source, `rotate` cycles eligible items and `pick` takes an explicit choice with a declared fallback of hold, omit or request input. A one-time substitution preserves the underlying sequence. Evidence from a substitute satisfies the original requirement only through an explicit equivalence approved under the assignment criteria. An explicit carry-forward edit changes future selections. Surface missing items, exhausted sequences and unsupported capabilities for repair or an authored fallback. Never wrap a finite sequence implicitly.
- **Progression** — `decide(policy, occurrence, slot, facts, cursor)` returns hold, advance, select a declared branch, or require review with a reason. Agenda supplies its existing held-and-enabled rule. Instruct chooses per slot from elapsed calendar opportunity, verified attendance, accepted completion, demonstrated mastery, instructor decision or bounded adaptive rules. Only a confirmed decision commits a candidate cursor. Future projections can simulate assumptions without writing state.

### Calendar and progress invariants

1. Materialize the pinned syllabus into the enrollment with stable slot IDs. Track a cursor for each enrollment and slot, separately from the last item actually presented. Shared appointments may serve multiple enrollments. One learner's progress can never consume another's sequence.
2. Identify an occurrence by enrollment and stable original opportunity key, including an ordinal for same-day additions. Moving it changes its effective date only. Apply course defaults, syllabus, enrollment adjustments, dated exceptions and session preparation in order. Recompute only unstarted forecasts in effective order. Flag collisions and edits that cross frozen history for explicit resolution.
3. Skip and restore an unstarted opportunity without consuming sequence entries. An omitted slot makes no progress. An unskipped calendar slot can elapse without attendance. Mark missed work separately and allow a make-up linked to the original requirement. A missed appointment never establishes participation or credit. Show unfinished requirements at term end for extension, reassignment or review.
4. Freeze the resolved plan and revision at first launch. Preserve the actual selections, exceptions and decision history at close. Ending a session or crossing midnight cannot establish mastery. Missing evidence holds the affected slot pending review. A late result may change future projections only. Retain the occurrence, slot and attempt IDs on every evidence receipt. Commit progression atomically by enrollment, stable slot and step key against the expected cursor revision.
5. Existing series edits must preserve launched snapshots and prior decisions. Preview changes to future dates, displaced overrides and outstanding assignments. Require explicit reconciliation for removed slots. Use optimistic version checks and reject stale edits. A published template edit creates a new revision with opt-in adoption.

### From forecast to assignment

A forecast is visible for planning only. Release an assignment into native work lists when its window opens and required prerequisites are met. Default to the effective planning day after local rollover, or the next eligible step for self-paced work. An authorized early release may change the window, never the prerequisites. Resolve actual selections against confirmed progress at release and recheck before launch. Show changes to unstarted assignments under the same ID. If a required choice is unresolved, show a waiting reason and allow independent slots to proceed where the lesson permits it.

Each advancement step has a stable key within the run and slot. Repeating the same unresolved mastery step in weeks one and two, or scheduling a make-up, keeps that key. Either eligible attempt can satisfy it. The first accepted success advances once. Later results remain evidence for that requirement and cannot advance its successor. A genuinely new repetition, such as the next week's attendance goal or another pass through a rotation, receives a fresh key even when its resource is identical. A pending mastery decision can therefore release Piece A again, never a predicted Piece B. If mastery arrives after the new lesson starts, preserve its snapshot and offer the instructor the next piece as an explicit adjustment.

Two boundary cases keep the storage model small.

- **Late make-up.** A result may satisfy overdue work after the slot has advanced. Record the credit against the original step. Only the current step can move the cursor. Recheck the step key after a revision conflict and never apply an old decision to a newer step.
- **Partially ready lesson.** Freeze the known selections and mark unresolved slots as waiting. An authorized instructor can supply a missing choice as a logged session adjustment subject to the same prerequisites. Keep the original snapshot intact. If no choice is made, the work remains pending for a later session.

## The unit of instruction

An activity describes what the participant does. A cue is an optional command within that activity. Most activities need only a provider and configuration. A simple authoring example follows. IDs are illustrative.

```yaml
id: weekly-practice
revision: 3
activities:
  - slotId: warmup
    provider: piano.exercise
    config: { exercise: major-scale, tempo: 80 }
    progression: instructor
  - slotId: repertoire
    provider: piano.passage
    config: { collection: repertoire-v2 }
    selection: next
    progression: mastery
    cues:
      - operation: show-score
      - operation: demonstrate
        args: { source: instructor }
        display: { camera: inset }
        waitFor: instructor
      - operation: practice
        waitFor: outcome
```

The teacher can repeat the demonstration, play a prepared clip or return to the same passage. The provider keeps the passage open. The student's attempt is separate from teacher input. For saved cue collections, copy the selected cues into the published revision. Editing a favorite affects future preparation only. Introduce independently versioned bindings only if live reuse requires them.

### Decisions and delivery

Independent work advances on permitted participant actions or native outcomes. Supervised work adds authorized observation and intervention. Instructor-led work waits for direction by default. An instructor can advance the presentation without awarding credit. Validate mode compatibility, required resources and reachable next steps before launch. A lesson requiring a live instructor must offer an independent alternative or declare that limitation.

Use explicit conditions on approved outcomes, such as offering a hint after two misses and requesting review after the next attempt. Bound automatic retries and require a fallback when evidence is missing. Preserve human-controlled repetition. Keep the within-session cue position separate from the enrollment's progress cursor.

## Extension interfaces

Use ordinary modules supplied by installed composition. Bind only the operations needed by the activity. All server operations take a verified caller and authorized target. Configuration stays with the provider. Shared code handles references and delivery, never instrument semantics.

| Interface | First consumer contract |
|---|---|
| ActivityProvider | `validate(config, mode)` reports incompatibilities. `open(snapshot, actors)` returns a native handle. `dispatch(handle, command)` returns a receipt. `close(handle)` releases resources. Providers publish outcomes through existing result paths. |
| ObservationPort, optional | `subscribe(handle, viewer, stream)` returns authorized updates and a disposal function. A manual activity needs no stream. |
| PresentationPort | `acquire(target, slot, mode)`, `present(handle, cue)`, `observe(handle)` and `release(handle)` wrap existing services. Typed control commands use the same authorized target path. |

Use the existing catalog for search and resource resolution. Use the native editor, preview, controls and evidence viewer through public entries. Supply only the relevant model and callbacks. Missing optional features disable those controls. Block an unavailable required step with a repair path. Never substitute content silently.

### Outcomes and review

An attempt references its native result. The core consumes `{ attemptId, status, evidenceRef?, measurements? }` after verifying attribution and eligibility. Apply a decision exactly once against the slot's current step key and cursor revision. A stable step key is enough to distinguish a make-up from a new obligation. No shared requirement repository is needed.

School retains rubrics, attestations, corrections, regrading and locked history. Piano evaluates student input. Fitness owns repetitions and biometric interpretation. Instruct links to those records under the viewer's permissions. Keep human review possible when no automated measurement exists.

## Participant integration and result ownership

Proposed defaults for review. A provider can support these ports incrementally. No participant needs to enter the instructor WebApp.

- **Assignment projection.** Native apps request authorized work for a verified participant through a shared list, launch and resume interface. Show one assignment under its stable ID in the relevant native views, including the next compatible host. For a mixed course the source host keeps a continuation link. A host capable of rendering another provider's activity can stay in place. Showing a reader inside a lesson does not require a separate reading enrollment.
- **Handoff.** When a step needs another host, preserve native state and offer an explicit continuation there. On another device the participant opens the pending item in the target app. A short-lived, single-use handoff references the run and cursor revision. Recheck participant, endpoint and grants on redemption, transfer execution once, invalidate the old command lease and keep the source paused until acknowledgment. Expiry permits a fresh offer. No automatic device takeover.
- **One schedule owner.** Existing native enrollments keep their native planner and write path. An Instruct-managed enrollment owns its schedule and publishes projections into compatible native agendas without creating duplicate native obligations. Reference existing work by ID when intentionally linked. Show conflicts for resolution by the owning planner. Never silently overwrite dates or bypass native prerequisites.
- **Result matching.** Use the assignment, participant, activity revision, attempt and provider receipt to match a result exactly once. Unrelated practice stays in history unless a permitted reviewer explicitly links it under the assignment's acceptance criteria. No automatic double credit. Regrades append superseding judgments, recalculate pending progression and flag affected started or completed work for review. Preserve historical decisions and avoid automatic rollback of completed work.

## Live presentation shared with Showrunner

[Showrunner](../../../__docs/reference/household/showrunner.md) already coordinates screens. Reuse that work through the PresentationPort. Showrunner retains its manual scene changes, room defaults and performer checklist. Instruct decides when to advance a lesson. Learning keeps the authoritative slide, presenter and poll state.

- **Preview and delivery.** Keep inspected and live items separate as in [ShowrunnerApp](../../../__app_modules/household/showrunner/browser/ShowrunnerApp.jsx). Reuse now/next feedback, target status and transport controls when their inputs match. Extract the common part of `useShow.js` only as needed. Leave show-specific URLs, branding and action rules local.
- **Ordering.** Adapt [RoomLane](../../../__app_modules/household/showrunner/server/application/RoomLane.mjs) for per-target serialization. Coalesce replaceable volume commands, preserve ordered input and let Stop cancel pending display changes. Recheck authority at dispatch. Never coalesce learner answers or repetitions.
- **Confirmation.** Reuse [ShowrunnerService](../../../__app_modules/household/showrunner/server/application/ShowrunnerService.mjs) delivery semantics through existing screen and stage gateways. Sent, confirmed on screen and instruction completed are separate outcomes. Reconcile timeouts from current target state before retry. Ignore stale reports. Buffering or disconnect never means playback ended.
- **Ownership.** A TargetHandle identifies an authorized surface, slot and generation. A ControlLease identifies who may direct it, for which actions and until when. Resolve aliases to the same physical target. One target arbiter must reject competing exclusive requests. Releasing an old handle cannot stop a newer presentation. Showrunner retains show-held handles for authorized phones and resting screens until release or handoff.
- **Composition.** Use existing display options for an overlay, camera inset, audio ducking and clip controls. During a call retain the TV gateway's refusal of incompatible loads. Request an in-app slot, a second screen or continue by voice. Never silently replace the call. If presentation fails, leave the native activity intact.

For example, a tutor can privately preview a clip, present it over a Learning question and return to the same pending response. The room remains open throughout. No second copy of the poll or grade exists.

## Session coordination

1. Resolve a scheduled occurrence, on-demand enrollment step, ad hoc plan or authorized running activity. Bind the actual participant identity and endpoint separately. Silent observation can attach to an existing activity without creating an appointment, call or new attempt.
2. Preflight required providers and devices. Present explicit alternatives for missing prerequisites. A laptop instructor can select webcam, mic and optional MIDI input. The participant stays in the native app. Design for one directing instructor and one participant per initial run, with additional authorized observers. Use actor and endpoint IDs throughout. Group scheduling and simultaneous breakout instruction are deferred.
3. Start a session in ready, then active. Persist the cursor, attempt IDs, native resume references, evidence receipts and ordered decisions. Reacquire temporary handles on reconnect. Waiting, paused and reconnecting are distinct from completed, failed and abandoned. Resume from the last acknowledged revision. Finalize once, release media and controls, reconcile results and schedule follow-up.
4. For Instruct, one director holds a short, renewable command lease per target. Local takeover wins immediately. Validate actor, command scope, lease, target identity and monotonic sequence at dispatch. Reject duplicates and stale commands. Resolve simultaneous participant input against the provider revision. Reconnect from a fresh snapshot without replaying commands. On lost contact expire control within 30 seconds, release held notes and restore safe local behavior. A failed call alone does not erase work.
5. Use authorized WebSocket delivery for state and commands. Coalesce transient telemetry, sequence performance events where order matters and reset streams on gaps. Use WebRTC for conversation and sharing. Keep call, presentation, activity and scoring lifecycles independent. Home Line's current screen lease can conflict with a call. Add coordinated simultaneous screen, voice and camera support behind the media port, with explicit source selection, stop controls and a voice-only fallback. A saved cue can request screen selection, never preauthorize capture.
6. Persist transitions and pending provider writes with stable idempotency keys. Reconcile uncertain writes by receipt before retry. Derive progress from confirmed native results. Keep raw telemetry ephemeral by default. Preserve pre-existing native retention policies. Audit grants, access, interventions, outcomes and revocations by actor and target without copying media or private submissions into logs.

## Access and oversight

Use [IAM](../../../__docs/reference/iam/README.md) for account-backed household administrators and restricted designated instructors. A guest seat, profile picker or network location cannot authenticate them. Resolve a supported account binding before exposing a guest. If no restricted binding exists, add one through IAM before enabling that path. Keep future remote transport independent of this policy. Never confer general household access to make a guest work.

Each item below is independently grantable. Presets combine reviewed named permissions, with no blanket future grant.

| Family | Actions |
|---|---|
| Visibility | Identify, view enrollment, schedule, progress, history, submissions, recordings, biometrics, instructor notes |
| Assessment | Annotate, give feedback, keep notes, grade, regrade, attest, request revision, approve advancement, flag |
| Curriculum | Browse, author, compose, define criteria, publish, revise, retire |
| Assignments | Recommend, enroll, assign, schedule, set goals, adjust pacing, excuse, unlock, reassign, withdraw, override |
| Live observation | Presence, activity, performance, telemetry, app view, listen, watch |
| Communication | Message, prompt, invite, call, present, point, annotate live, demonstrate, participate |
| Direction | Navigate, transport, configure, direct, assist, intervene, override |

- Proposed composable presets include observer, monitor, reviewer, assessor, author, program manager, mentor, live instructor and director. A guardian perspective aggregates permitted oversight across children and instructors. Only authorized IAM administrators can change access. Link to Admin → Access for policy edits. Guardian status alone cannot expose private records.
- Evaluate each grant for the same actor, household, participant, discipline, resource, action, validity and conditions. Never combine authority on one target with scope on another. Resolve nested scopes through an instructional policy evaluator alongside IAM. Explicit denial wins. Person-scoped records require appropriate delegation or a separately authorized projection. Return filtered rosters, counts, search, previews, evidence and subscriptions.
- Support standing, notify, scheduled, accepted-session, participant-initiated and per-action conditions. An explicit standing app observation grant allows silent access without a scheduled session, notification or call. Exclude mic, camera, screen capture, raw biometrics, recording and control unless separately authorized. Default direction to accepted sessions. Require consent for media, separate agreement from everyone for recording and immediate stop on withdrawal. Honor stricter provider restrictions.
- Enforce these checks at server reads, dispatch, stream delivery and media admission even in IAM warning mode. The [live switch](../../../__docs/reference/iam/live-updates.md) can leave general topics open. Require effective isolation of equivalent legacy routes and streams before enabling restricted accounts. Fail closed where unavailable. On revocation, expiry, participant switch or target change, stop affected streams, invalidate leases, end unauthorized media, clear cached views and reauthorize before resuming.
### Shared screens and media

An enrolled screen establishes endpoint identity only. Require a verified participant session or a server-validated, time-limited binding to that participant and activity approved by an authorized guardian. A profile tap alone cannot grant access. Ambiguous identity permits no private observation, direction or evidence attribution.

Follow the [existing child and recording rules](../../../__docs/reference/sharing/contributions-and-live-sessions.md). Require a guardian grant for child-facing communication, image or voice. For a guest-led session require visible presence, local acceptance of direction and media, and a guardian's ability to join or stop it. Standing silent application observation covers permitted activity data only. It cannot hide a guest communication channel or expose another participant on a shared display. End capture on identity change.

Initial scope authorizes access to existing provider recordings and preserves their restrictions. New call recording and storage are deferred. Any future recorder must collect all required consents, display recording status, support immediate stop and honor withdrawal and deletion of affected tracks and mixes.

## Product surfaces and migration

Proposed navigation uses Today, People, Library, Schedule and Live with a focused session view. Today prioritizes reviews, stuck participants and upcoming appointments. People opens a participant's cross-course record. Parents get a dedicated overview of activity, assigned instructors, feedback, commitments, progress and intervention history. Live keeps the current work, next cue, instructor notes, authorized controls and connection state together. Use phone-friendly oversight and desktop authoring. Preserve real links, back navigation, accessibility and focus restoration. Visual layout remains open.

Retain the original Teacher workflows during migration. Use the installed composition seam in `frontend/src/composition/school/teacher.jsx`. Replace the legacy shell progressively, avoiding a second navigation shell. Preserve School's public API and canonical records. Introduce scoped operations for instructors because current `school.teacher.read` and `school.teacher.write` cover broad admin workflows. Attribute writes to verified actors. Keep unsupported administrative operations admin-only.

| Existing Teacher workflow | Destination and parity requirement |
|---|---|
| Home, roster, learner day/week, backlog, action queue | Today and People retain status, stuck reasons, print queue, quiz requests, review and day navigation |
| Courses, syllabus, enrollments, pacing, periods, days off | Library and Schedule use existing School planner writes, including priority order and exceptions |
| Reading, cards, sentences, debriefs, milestones, coins | Provider panels in participant records preserve specialist actions and history |
| Worksheets, pairing, grading, attestations, reports, frozen periods | Review and history preserve artifacts, attribution and finalized records |
| Fix, overrides, reassignment, stale sessions, diagnostics | Scoped intervention actions and explicit admin repair links |
| Piano programs and lesson sittings | Piano provider contributions preserve existing learner links and outcomes |

Maintain `/school/teacher` and `/school/teacher-next` aliases including learner, course, reading, day, session, query, return and fragment state. Use `teacherUrl.js` and existing tests as compatibility fixtures. Cut over one workflow at a time with reversible routing and one writer per record. No duplicate enrollment or regrading during import. Existing CLI and Admin callers keep their domain services.

## Contract scenarios and verification

| Scenario | What must work |
|---|---|
| School | Tutor interrupts flashcards to open a magazine at a selected page and zoom region, narrates a screen share, returns to the pending card and opens a quiz or guided lesson. Native grading, self-grades, answers and saved reading position remain distinct. |
| Piano | Prepare MusicXML and a passage through shared editor tools. Observe a scale attempt, repeat or advance manually, demonstrate through a separate MIDI source, cue a composer video and resume with a backing track. Never count teacher or playback input as student performance. |
| Fitness | Prepare a video course or a sequence of sets with a looping instructional clip, coach inset, playlist, voice ducking, rest timer and manual rep counts. A demo alone earns no workout credit. Preserve capture protections. Labels assist discovery, duration only suggests classification. |

Exercise version mismatch, denied content, duplicate completion, offline recovery, handoff, unsupported displays and missing evidence. Test a single instructor with different grants for two participants, a guardian with standing observation only and an author with no roster access. Verify denial through direct calls, deep links, projections, live delivery and revocation during use.

### Recurring planning acceptance tests

- Compare Agenda before and after extraction using identical fixtures for weekly dates across daylight saving, rollover, absences, skipped dates, moves, one-time picks, rotation and frozen history. Assert identical browser previews, server resolutions and persisted Agenda formats.
- Preview a twelve-week syllabus for two enrollments. Skip a holiday, move a meeting, substitute one drill, hold one participant on a piece and advance the other. Verify stable links, independent cursors, no duplicate assignments and no progress writes from preview. Fill a waiting slot after launch and verify the original snapshot remains unchanged.
- Retry a completion, receive a late assessment, resume a session and edit future cadence. Confirm that a late make-up after the next attendance goal earns only its own credit, each current step advances at most once, started plans stay fixed and stale edits fail. Round-trip existing School syllabi without dropping timing or scheduling fields.

### Shared presentation acceptance tests

- Capture existing Showrunner scenarios before extraction. Preserve explicit start, preview without dispatch, repeated tap IDs, ordered remote presses, urgent stop, delayed screen acknowledgment, return to rest, offline refresh and the active-call guard. Exercise two authorized phones and a disconnected operator during return to rest. Run the same target contract fixtures through both callers.
- Race a show and a lesson for one screen using different aliases. Require one exclusive owner. Revoke a queued action, deliver an old receipt and release an obsolete handle. None may change the current output or expose another session.
- Interrupt a Learning question with a narrated clip. Verify independent camera and presentation lifetimes, no duplicate interaction or evidence, and restoration after failure. A target lacking overlays must leave the call intact. Exercise a sent-only target and require an explicit fallback before advancement.

## Proposed delivery boundaries

1. Start with a real School workflow inside Instruct. Connect authorized parent and instructor views to the existing roster, assignment and result services. Verify the restricted path before opening it to guests.
2. Add a recurring plan for a second real workflow such as Piano. Reuse Agenda's selection and date logic with compatibility tests. Demonstrate independent pacing and recovery from late results.
3. Connect one live demonstration through shared Showrunner delivery and native controls. Verify contention, authorization, reconnection and attribution before extending to Fitness.
4. Complete Teacher parity, course editing and specialist controls incrementally. Preserve an authorized fallback for each workflow until its replacement passes the relevant acceptance tests.

The first slices establish integration boundaries. The scenarios above describe the intended platform. No phase depends on building hypothetical domains, hosted access, accountless sharing, tunnels or a new recording service.

## Addendum · Response to architecture review

The original eleven diagrams were a vocabulary reference. This revision replaces them with a [working class model](2026-12-28-dayside-instruct-class-model.md) and a small set of interfaces. The changes below apply to the proposed design only.

### Suggestions adopted

| Review point | Revision |
|---|---|
| Keep definitions separate from execution | Published plans contain no participant progress. Runs own cursors. Occurrences freeze at launch. Sessions execute those snapshots. |
| Keep selection separate from advancement | Pure selection can preview future work without writing progress. Only a verified policy decision advances the cursor. |
| Keep domain behavior behind narrow interfaces | Installed composition supplies native activities, presentation and optional observation. Existing catalog, IAM and evidence services stay in use. |
| Remove pass-through superclasses | Program and SessionPlan replace the hierarchy. Syllabus, meeting and show remain meaningful names in their own apps. |
| Defer speculative consumers | Removed event and routine subclasses, synthetic Kitchen and Chess provider requirements, and the generic workspace branch contract. Physical work and turn-taking remain thought experiments. |
| Collapse cue and assessment graphs | Use inline cues, display options and Attempt → Outcome → CursorDecision. Defer shared cue binding, layer, rubric and attestation types. |

### Suggestions adopted in part or declined

| Decision | Reason |
|---|---|
| Keep ProgramRun and a stable step key alongside the four-part flow | An occurrence alone cannot tell whether two different weeks represent another attempt at the same piece or a new assignment. The run preserves individual progress. The key prevents a second advancement when an older grade arrives. |
| Allow descriptive labels but avoid dispatch by program kind | A central switch over School, Piano and Fitness would require editing the core for each new consumer. The activity's provider ID resolves an installed implementation and its own validation. |
| Keep lightweight simultaneous presentation | Narrated video, coach picture-in-picture and a score beside an instructor are current use cases. Existing overlay options meet them without a general layer graph. |
| Preserve native assessment depth and resume behavior | School already supports regrades, attestations and frozen periods. A tutor also needs to resume a real pending question. Native records and handles preserve those guarantees without a second assessment or checkpoint system. |
| Keep authorization and target checks in the first slice | The review flags wiring cost. Reuse existing IAM rather than duplicating it. A guest's rights can vary by participant, and a revoked observer must immediately lose the feed. Checking only WebApp entry would leave those cases unprotected. |
| Keep Agenda and Showrunner compatibility tests during extraction | Both have active consumers. A smaller shared interface must still preserve date exceptions, confirmation semantics and existing screen ownership. Defer broader generalization until an additional consumer demonstrates a specific need. |

Revisit a deferred abstraction when a real workflow demonstrably needs behavior the current interface cannot express. Record that example and the invariant the new abstraction would enforce before expanding the shared model.
