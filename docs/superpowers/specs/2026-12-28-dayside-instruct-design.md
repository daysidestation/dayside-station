# Dayside Instruct platform design

December 28, 2026 · Proposed for review. The shared instructional domain (approach B), parent experience, capability taxonomy, grantable standing observation of app activity and conditional progression are agreed. The contract shapes, lifecycle, defaults and release boundaries below are design proposals.

## Intent and acceptance test

An instructor prepares a lesson once, adapts it for a participant, conducts it live or assigns independent practice, then uses evidence to decide what comes next. A parent can oversee that work inside the same WebApp without teaching it. Participants keep using their native apps.

A future team must be able to add a physical activity with no sensor and a shared, turn-based activity with prepared moves by publishing provider modules, contracts, permissions, fixtures and installation declarations. **No changes to the lesson schema, progression engine, instructor shell, shared session protocol or existing providers** for either example. Test these cases with synthetic providers. Building Kitchen, Chess instruction, a hosted service, tunnels, accountless access or a general plugin marketplace is outside scope. Subjects such as languages can remain School content. A new subject alone requires no new provider.

## Approaches

| Approach | Benefit | Cost |
|---|---|---|
| A · Portal over separate consoles | Least initial migration | Each team rebuilds lesson sequencing, oversight and live coordination |
| B · Shared instructional domain and provider contracts, selected | Reuses common behavior while preserving native execution and evidence | Requires explicit contracts, adapters and parity work |
| C · Central learning engine owning every activity | Uniform storage and execution | Couples core releases to changes in grading, instruments and participant apps |

B lets the lesson author combine providers without making one provider responsible for another. A discipline is a catalog and access grouping. A provider is a versioned implementation of one or more capabilities. A single app can supply many, and several apps can use one.

## Ownership and dependencies

    Instruct WebApp          Admin                    Participant host
    roster, editor, live     shared editor slots       native activity + overlays
              \                 |                         /
             installed browser composition binds reviewed public entries
                                |
              Instruct application and domain services
              plans · enrollments · sessions · decisions · projections
                                |
                 narrow ports and portable contracts
                                |
             installed server composition binds implementations
              /                 |                         \
         IAM and audit     shared live and media        activity providers

- Proposed owner `__app_modules/learning/instruct` holds the application, domain, ports, adapters, browser and API contract. `InstructApp.jsx` consumes `frontend/src/lib/ui/AppChrome.jsx`. Register WebApp `instruct` at `/instruct` with launcher, identity, navigation, route activity and access metadata. Keep the shared shell unaware of instructors.
- Put portable schemas, identifiers, protocol versioning and conformance fixtures in shared contracts. Domain rules have no React, WebSocket, filesystem, IAM storage or media dependencies. Application services authorize, coordinate, persist and call injected ports. Adapters handle transport and storage. Register operations under the [API contract playbook](../../../__docs/runbooks/api-contract-playbook.md).
- Installed composition binds allowlisted provider entries using the [application registry conventions](2026-12-28-application-registry-design.md). Apps expose reviewed public entry points. Shared capabilities never import apps. No cross-app internal imports, runtime code from lesson data, global service locator or parallel event bus.
- IAM owns identity, grants and denials. Shared live infrastructure owns presence, ordered delivery and temporary control. Playback owns media sessions. Calling owns media negotiation. Instruct coordinates their lifetimes. Each provider owns resource validity, activity semantics, devices, participant state, evidence and native credit. Reuse the [live session design](../../../__docs/reference/sharing/contributions-and-live-sessions.md) through ports, without requiring a relay or assuming prototype code is deployed.
- Extract reusable editors at the provider boundary. Admin and Instruct supply independently authorized contexts to the same editor and application service. Keep administration of storage, access and station settings in Admin. An editor never receives an Admin credential.

## Durable model

| Entity | Meaning and invariant |
|---|---|
| Relationship | Household, instructor or guardian, participant, discipline or narrower assignment, validity and responsibility. Multiple instructors allowed. Links to IAM decisions, grants no authority itself. |
| Resource reference | Provider, stable ID, revision and optional typed selector. Shared material can be referenced in multiple contexts. Resolve authorized access at use time. Never embed credentials, absolute paths or temporary media URLs. |
| Curriculum and course | A curriculum organizes courses. A published course revision orders lesson references and prerequisites with optional competency goals. Standalone lessons are valid. |
| Lesson | Versioned plan of named activities, entry point, transitions, materials and instructor notes. An activity names an objective and a provider definition. A lesson can use more than one provider. |
| Cue | Reusable prepared instruction within an activity. Binds presentation, an optional typed action, actor, completion signal and next decision. Many cues may operate on the same running activity. |
| Enrollment | Participant, course revision, pacing, dates, accommodations and approved overrides. Assignment binds work to a participant, due window and completion criteria. An appointment schedules a meeting independently of the work. |
| Session | One execution of a resolved plan with participants, endpoints, delivery mode, active activity instances, cue cursor, control and checkpoints. A session may span many attempts. |
| Evidence and assessment | Provider-owned observation, artifact revision or outcome reference. Assessments record author, rubric or comment, visibility, provenance and superseded judgment. Progress derives from accepted results. |

Draft → validate → publish immutable revision → retire from new selection. Pin reused cues and resources by revision. Materialize course defaults, enrollment changes and one-session preparation in that order. Preview the resolved plan before launch. Live detours affect only this run. Saving a variation creates a draft. Existing enrollments upgrade explicitly with a preview of changed requirements and mapped progress. Never silently replace missing content or reinterpret old results.

## The unit of instruction

An activity is the work. A cue changes what is presented or what happens next. The activity's state, presentation, conversation and decision about advancement can change independently. This keeps a running exercise, board or reader alive when an instructor switches to a clip, speaks or demonstrates.

    Course revision → Lesson revision → Activity instance
                                         ├─ native state and attempts
                                         ├─ cues and transitions
                                         ├─ presentation layers and media
                                         └─ evidence references

A cue can select a resource segment, highlight a page region, request a provider operation, invite a participant action or wait for human judgment. An ordered list is the default. Named branches support repeat, remediate, skip with reason, seek help and return. Author reusable cue collections with in/out points, repeat policy, rate, audio mix, visual placement, notes and completion defaults. Keep private notes separate from participant projections.

**Illustrative plan fragment** using a synthetic shared workspace provider. Identifiers below represent data, never executable expressions.

    activity  explore   provider example.workspace@1   instance boardA
    cue       play      await participant.turnCommitted
    cue       explain   bookmark boardA, show clip revision 4, keep voice open
    cue       model     demonstrate sequence revision 2 on a practice branch of boardA
    cue       resume    restore boardA, await instructor decision
    decision  retry → play   advance → reflect   unavailable → ask instructor

The provider interprets a turn, sequence, branch and restoration. Instruct understands only the declared handles, events, capabilities and transitions. A participant's real turn and an instructor's demonstration have different attribution and effects. A provider can supply a native sequence editor and one opaque sequence reference. Never encode individual moves as special lesson fields.

### Decisions and delivery

- Independent runs advance on permitted participant actions or provider outcomes. Supervised runs add observation and authorized intervention. Instructor-led runs default to instructor advancement, including after a completed attempt. Moving the agenda forward never awards credit by itself.
- Each decision evaluates a declared outcome, participant acknowledgment, timer, attempt bound or authorized human decision. Use typed comparisons against provider-declared fields and an explicit fallback. No scripts. For example, after two unsuccessful attempts offer a prepared explanation, then request review. Missing or disputed evidence waits for review. A timer cannot establish competency.
- Validate references, schema versions, reachability, compatible hosts, return targets and bounded automatic loops before publication. Human-controlled repeats and explicitly stoppable media loops are allowed. Independent delivery must have an authorized path without an instructor or clearly stop for review. Show unsupported modes at authoring time.
- Save the active cursor and a provider checkpoint before a detour. A presentation-only overlay can leave activity state mounted. Explicitly choose continue, pause or branch when supported. Restore focus, viewport, playback position and activity state according to the provider contract. A running real-world timer can continue through an interruption. If restoration is unavailable, offer an overlay or a confirmed restart. Never invent a checkpoint.
## Extension interfaces

The following signatures define responsibilities and observable behavior. Concrete types, serialization and repository layout are builder decisions. Each server call receives verified context including actor, household, authorized target, purpose, correlation ID and any applicable session. Caller-provided identifiers are requests for resolution.

| Port | Minimum contract |
|---|---|
| ProviderDescriptor | Stable namespaced ID, contract major, supported definition versions, display metadata, typed resource kinds, activities, requirements, actions, events, outcome schemas and optional editor, presenter and control slots. Each operation declares its IAM action, target, effects and delivery class. |
| Resources | search(filter, cursor) → authorized summaries, resolve(ref) → revision and available selectors, validate(ref, context) → issues. Optional authoring publishes revisions through provider services. |
| ActivityDefinition | validate(config, refs, mode) → issues and required capabilities, prepare(validated, host) → immutable launch definition and supported outcomes. Provider config is typed and opaque to core. |
| ActivityRuntime | open(definition, instanceId, actorBindings) → handle, snapshot(handle, viewer) → authorized state with revision, dispatch(handle, command) → receipt, close(handle, reason) → final result references. Optional suspend, resume, branch, discard and observe. |
| Presentation | acquire(surface, slots, requirements) → scoped handles, present(handle, cue) → readiness, release(handle) → restored prior context. Optional shared playback, reader, pointer, camera, screen, audio mixing and timer ports. |
| Observation | subscribe(instance, stream, viewer, cursor) → filtered events and disposal. Separates durable outcomes from ephemeral readings. No raw topic or device access. |
| Evidence | resolve(ref, viewer) → permitted detail, submitAssessment(target, decision, expectedRevision) → receipt. A manual provider may accept an attestation or artifact without any telemetry. |
| Browser contributions | Lazy editor, resource picker, preview, participant presentation, instructor controls and evidence viewer receive scoped models and callbacks. Declare capability requirements per slot. Provide generic schema forms and human-readable fallbacks where feasible. |
| Infrastructure | Inject policy decisions, repositories, clock, schedule, live coordination, calling, audit and transport. Server owns authoritative transitions. Browser bindings display state and request commands. |

Providers implement only the ports they offer. A catalog can contribute a reference without a runtime. A manual activity uses the shared prompt and assessment providers. Commands and events carry provider and schema version, instance and attempt, actor provenance, session, unique ID and payload. Commands include expected state revision and, for direction, lease generation and sequence. Return accepted, rejected, conflict, unsupported or unavailable with a reason and current revision. Separate acceptance from eventual completion.

### Binding a cue to a provider

The author chooses an activity type and a published resource. Its editor emits serializable configuration validated by the same provider schema on save and on the server. For example, a shared-work provider could declare the following contract fragment.

    activityType     example.workspace@1
    action           example.workspace.demonstrate@1
    input            { sequence: ResourceRef, base: CheckpointRef }
    target           activity instance, practice branch only
    effect           execute
    authorization    example.workspace.demonstrate on this instance
    event            example.workspace.demonstrationEnded@1
    outcome          { reason: finished | interrupted }
    credit           none

The lesson stores the action ID, resource binding and transition for each declared outcome. The runtime supplies the current checkpoint handle only after validating the instance and revision. The provider resolves and executes the prepared sequence locally. A finished event unlocks an instructor decision. An interruption restores the original workspace. Neither event submits a participant attempt. Live improvisation uses the same authorized dispatch path as a prepared cue.

**Discovery.** Validate uniqueness, schemas, references to registered IAM actions, supported contract majors and reviewed entry points at installation. Resolve the intersection of provider features, endpoint support, available media and actor authority at preview and again at launch. Advertised support never authorizes use. Missing optional contributions degrade individually. A missing required provider blocks the affected step with a repair path, preserving history. Reject unknown payloads and incompatible revisions. Provider migrations produce a new draft and retain prior readers or an explicit unavailable state.

**Extension rule.** A new instrument, resource kind, editor, observation or action belongs in its provider. Promote behavior into a shared capability only when independent consumers need the same semantics. A genuinely new coordination requirement warrants a versioned contract change. Ordinary additions must pass the extension tests without changing core.

## Participant integration and result ownership

Proposed defaults for review. A provider can support these ports incrementally. No participant needs to enter the instructor WebApp.

- **Assignment projection.** Native apps request authorized work for a verified participant through a shared list, launch and resume interface. Show one assignment under its stable ID in the relevant native views, including the next compatible host. For a mixed course the source host keeps a continuation link. A host capable of rendering another provider's activity can stay in place. Showing a reader inside a lesson does not require a separate reading enrollment.
- **Handoff.** When a step needs another host, checkpoint and offer an explicit continuation there. On another device the participant opens the pending item in the target app. A short-lived, single-use handoff references the run and cursor revision. Recheck participant, endpoint and grants on redemption, transfer execution once, invalidate the old command lease and keep the source paused until acknowledgment. Expiry permits a fresh offer. No automatic device takeover.
- **One schedule owner.** Existing native enrollments keep their native planner and write path. An Instruct-authored course owns its schedule and publishes projections into compatible native agendas without creating duplicate native obligations. Reference existing work by ID when intentionally linked. Show conflicts for resolution by the owning planner. Never silently overwrite dates or bypass native prerequisites.
- **Result matching.** Use the assignment, participant, activity revision, attempt and provider receipt to match a result exactly once. Unrelated practice stays in history unless a permitted reviewer explicitly links it under the assignment's acceptance criteria. No automatic double credit. Regrades append superseding judgments, recalculate pending progression and flag affected started or completed work for review. Preserve historical decisions and avoid automatic rollback of completed work.

## Session coordination

1. Resolve an enrollment, ad hoc plan or authorized running activity. Bind the actual participant identity and endpoint separately. Silent observation can attach to an existing activity without creating an appointment, call or new attempt.
2. Preflight required providers and devices. Present explicit alternatives for missing prerequisites. A laptop instructor can select webcam, mic and optional MIDI input. The participant stays in the native app. Design for one directing instructor and one participant per initial run, with additional authorized observers. Use actor and endpoint IDs throughout. Group scheduling and simultaneous breakout instruction are deferred.
3. Start a durable run in ready, then active. Persist cursor, attempt, provider handles, evidence receipts and ordered decisions. Waiting, paused and reconnecting are distinct from completed, failed and abandoned. Resume from the last acknowledged revision. Finalize once, release media and controls, reconcile results and schedule follow-up.
4. One director holds a short, renewable command lease per target. Local takeover wins immediately. Validate actor, command scope, lease, target identity and monotonic sequence at dispatch. Reject duplicates and stale commands. Resolve simultaneous participant input against the provider revision. Reconnect from a fresh snapshot without replaying commands. On lost contact expire control within 30 seconds, release held notes and restore safe local behavior. A failed call alone does not erase work.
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
| Future physical-work fixture | A hypothetical Kitchen provider supplies a recipe reference, step instructions and a manual completion or photo review. Reuse timer, video, feedback and progression with zero sensors. A timer survives a detour. The core knows nothing about ingredients. |
| Future shared-work fixture | Two actors take turns, interrupt for video with uninterrupted conversation, replay a prepared sequence on a temporary branch, return to the exact position and reject a stale move. The provider alone understands legal moves and state restoration. |

Run the last two with fake providers in contract tests. Require registration-only integration, no core edits, no domain switch statements and no new generic fields. Uninstall one provider and verify unrelated lessons still run. Exercise version mismatch, denied content, duplicate completion, offline recovery, handoff, unsupported displays and missing evidence. Test a single instructor with different grants for two participants, a guardian with standing observation only and an author with no roster access. Verify denial through direct calls, deep links, projections, live delivery and revocation during use.

## Proposed delivery boundaries

1. Prove portable contracts, authority and extension tests with synthetic providers before migrating product behavior.
2. Establish the WebApp, parent oversight and Teacher parity with safe scoped reads and writes. Preserve existing admin access while restricted paths remain gated.
3. Deliver versioned authoring, enrollment, adaptive independent runs and durable review through native providers.
4. Add live coordination, observation, media and leased control incrementally against the same plans. Verify each discipline end to end on its actual host before enabling it.

These boundaries describe dependencies. The implementation plan follows design approval. Builders choose concrete storage, component layout, codec, interface syntax, provider packaging within reviewed entry boundaries and the order of individual adapter migrations. Any change to grant semantics, native credit ownership or the extension guarantees requires design review.
