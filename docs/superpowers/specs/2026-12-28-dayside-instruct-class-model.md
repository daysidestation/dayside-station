au# Dayside Instruct · Class model

[Architecture and decisions](2026-12-28-dayside-instruct-design.md) · December 28, 2026 · Proposed logical model

**A syllabus is an instructional program definition.** A program specifies how to organize work over multiple opportunities. A session plan describes what happens on one occasion. Both are plans. A series arranges dates. An enrollment binds one participant to a published syllabus and tracks their progress.

## Whole model at a glance

```text
INHERITANCE  (a child is a kind of its parent)

PlanDefinition                             ProgramRun
|-- ProgramDefinition                      |-- Enrollment
|   |-- InstructionalProgram               |-- MeetingSeriesRun
|   |   +-- Syllabus                       +-- EventRun
|   |-- MeetingProgram
|   |-- EventProgram                       PlanSlot
|   +-- RoutineProgram                     |-- SessionSlot
+-- SessionPlan                            +-- ActivitySlot
    |-- LessonPlan
    |-- MeetingPlan                        ProviderRecord
    |-- ShowPlan                           |-- ArtifactRevision
    +-- RoutinePlan                        |-- RecordedOutcome
                                           +-- Attestation

COMPOSITION  (* owns, -> references, => resolves or executes)

Curriculum -> Course -> LessonPlan
                ^
                | delivers
             Syllabus <- Enrollment -> Participant
                |             |
                |             * Series -> Calendar rules + Exceptions
                |             * Occurrences -> Appointment (optional)
                |             * Assignments -> Requirements
                |             * ProgressCursors -> PlanSlots
                |
ProgramDefinition * SessionSlots -> SessionPlans
                                       |
SessionPlan * Sections * ActivitySlots -> ActivityDefinitions
                                                |
                                                * CueBindings -> CueDefinitions
                                                    |       |
                                                    |       +-> Resources
                                                    +-> Transitions and layers

Both slot types -> SelectionRule       (repeat, next, rotate, pick)
                -> ProgressionPolicy   (calendar, attendance, mastery, ...)

EXECUTION

Occurrence => ResolvedPlan <- Session -> ActorBindings -> People + Endpoints
                                 |
                                 * ActivityRuns -> Checkpoints
                                 |    * CueExecutions -> Presentation
                                 |    * Attempts -> Evidence <- Assessment
                                 |                     |
                                 |                     v
                                 |             Decision -> ProgressCursor
                                 +-> MediaCall, ObservationStreams, ControlLeases

SHARED INTERFACES

Agenda ---------+--> SeriesPlanner <-- Instruct
                |                         |
                +-> Meeting policy        +-> Instructional policy
                                          |
Showrunner --------> PresentationPort <---+
                            |
                    TargetArbiter -> Handle -> Surface
                    CommandLane   -> Command -> Receipt

Admin + Instruct + Participant hosts
    -> Scoped editor, preview, controls and activity views
    -> Provider ports for resources, preparation, execution and evidence
    -> Learning rooms, Piano, Fitness, future Kitchen or Chess adapters

IAM evaluates actor + action + scope + conditions at each boundary.
```

Each panel is a view of the same model. Repeated class names refer to the same type. A hollow triangle points to a supertype, a dashed triangle to an interface, and a solid diamond marks the owner of a part. Plain arrows reference independently owned objects. Dashed arrows indicate use. Multiplicity appears beside the end it counts. Published definitions are referenced by ID and revision.

## 1. Plan hierarchy

```mermaid
classDiagram
direction TB
class PlanDefinition {
  <<abstract>>
  id
  revision
  title
  validate()
}
class ProgramDefinition {
  <<abstract>>
  entrySlotId
  resolveOpportunity()
}
class SessionPlan {
  <<abstract>>
  entryActivityId
  resolveActivities()
}
PlanDefinition <|-- ProgramDefinition
PlanDefinition <|-- SessionPlan
ProgramDefinition <|-- InstructionalProgram
ProgramDefinition <|-- MeetingProgram
ProgramDefinition <|-- EventProgram
ProgramDefinition <|-- RoutineProgram
InstructionalProgram <|-- Syllabus
SessionPlan <|-- LessonPlan
SessionPlan <|-- MeetingPlan
SessionPlan <|-- ShowPlan
SessionPlan <|-- RoutinePlan
ProgramDefinition "1" *-- "1..*" SessionSlot
SessionSlot --> "1..*" SessionPlan : candidates
```

A single show can use a ShowPlan directly. An EventProgram can arrange several shows. Agenda's existing series record supplies both MeetingProgram and MeetingPlan projections. These are logical types, with no requirement for new files per class or JavaScript inheritance across module owners. EventProgram and RoutineProgram illustrate possible consumers.

The hierarchy stops at two kinds of plan because selecting the next opportunity and running an activity have different invariants. Reuse comes from references and policies. A nested resource does not need to inherit the surrounding plan.

## 2. Instructional authoring

```mermaid
classDiagram
direction TB
class InstructionalProgram {
  <<abstract>>
  goals
  evidenceCriteria
}
class Syllabus {
  courseRevision
  term
  pacingDefaults
}
class Course {
  id
  revision
  prerequisites
}
class LessonPlan {
  objective
  supportedModes
}
Curriculum "1" o-- "1..*" Course
InstructionalProgram <|-- Syllabus
Syllabus "*" --> "1" Course : delivers
Course --> "1..*" LessonPlan : available work
Course --> "*" Competency : targets
InstructionalProgram --> "*" Competency : evaluates
Syllabus --> "*" LessonPlan : via session slots
LessonPlan --> "*" Competency : practices
```

A course describes the available work. Two syllabi can deliver the same course at different rates. A practice program or a training program that delivers a course uses Syllabus with different content. A standalone goal-driven regimen can satisfy InstructionalProgram without requiring an academic course. None of these definitions contains the learner's progress.

## 3. Scheduling and exceptions

```mermaid
classDiagram
direction TB
class Series {
  id
  timezone
  rolloverTime
  expand(range)
}
class Occurrence {
  stableKey
  originalPosition
  effectiveDate
  state
}
class ScheduleChange {
  scope
  effectiveFrom
  operation
}
class SeriesPlanner {
  <<interface>>
  expand(calendar, range, exceptions)
  resolve(template, occurrence, cursors)
}
ProgramDefinition --> "0..1" ScheduleTemplate : default
ProgramRun "1" *-- "0..1" Series
Series --> "0..1" ScheduleTemplate : based on
Series *-- "*" RecurrenceRule
Series *-- "*" ScheduleChange
ProgramRun "1" *-- "*" Occurrence
Series --> "*" Occurrence : dates
Occurrence *-- "*" OccurrenceOverride
Appointment --> "*" Occurrence : brings together
SeriesPlanner ..> Series
SeriesPlanner ..> Occurrence
AgendaPlanner ..> SeriesPlanner
InstructPlanner ..> SeriesPlanner
```

A dated run uses a Series. An on-demand run issues opportunities by position without a calendar. An appointment can bring together distinct participants' occurrences. Moving a date preserves its key. A late start, a cancellation and a new attempt are different facts. Occurrences may be computed until they have facts of their own.

## 4. Selection and advancement

```mermaid
classDiagram
direction LR
class PlanSlot {
  <<abstract>>
  slotId
  availability
}
class SelectionRule {
  <<interface>>
  select(candidates, cursor, overrides)
}
class ProgressionPolicy {
  <<interface>>
  decide(facts, requirement, cursor)
}
PlanSlot <|-- SessionSlot
PlanSlot <|-- ActivitySlot
PlanSlot --> "1" SelectionRule
PlanSlot --> "1" ProgressionPolicy
SelectionRule <|.. Repeat
SelectionRule <|.. Next
SelectionRule <|.. Rotate
SelectionRule <|.. Pick
ProgressionPolicy <|.. Calendar
ProgressionPolicy <|.. HeldAndEnabled
ProgressionPolicy <|.. Attendance
ProgressionPolicy <|.. Completion
ProgressionPolicy <|.. Mastery
ProgressionPolicy <|.. InstructorDecision
ProgressionPolicy <|.. Adaptive
```

Selection proposes a value. Advancement decides whether to commit a change to the cursor. Agenda supplies HeldAndEnabled. Instruct can combine Next with Mastery for one slot and Rotate with Attendance for another. Fixed one-off slots use a single candidate with no successor. Preview can simulate decisions but cannot commit them.

## 5. Inside a session plan

```mermaid
classDiagram
direction TB
class ActivityDefinition {
  providerType
  schemaVersion
  config
  objective
}
class CueDefinition {
  id
  revision
  actorRole
  operation
  completionSignal
}
class Transition {
  condition
  destination
  fallback
  attemptLimit
}
SessionPlan "1" *-- "1..*" Section
Section "1" *-- "1..*" ActivitySlot
ActivitySlot --> "1..*" ActivityDefinition : candidates
ActivityDefinition *-- "*" CueBinding
CueBinding --> "1" CueDefinition : pins
CueCollection o-- "*" CueDefinition
CueBinding *-- "*" Transition
CueBinding --> "*" ResourceRef : binds
ActivityDefinition --> "*" ResourceRef
CueBinding --> "0..1" PresentationSpec
PresentationSpec *-- "*" LayerSpec
ResourceRef --> "1" ResourceRevision : resolves
```

Sections order activities. A slot chooses work. A binding places a reusable cue in context and supplies concrete materials and destinations. Transitions address stable IDs for repeat, branch, return or exit. A layer can show a score, a clip or the instructor. An uninstrumented activity can have no cues at all. The provider validates each resource selector, such as a page region, passage or clip interval.

## 6. From definition to execution

```mermaid
classDiagram
direction TB
class ProgramRun {
  id
  revision
  status
}
class Enrollment {
  participantId
  start
  accommodations
}
class Session {
  id
  mode
  state
  currentCue
}
ProgramRun --> "1" ProgramDefinition : pins
ProgramRun <|-- Enrollment
ProgramRun <|-- MeetingSeriesRun
ProgramRun <|-- EventRun
Enrollment --> "1" Syllabus : narrows program
Enrollment *-- "*" Assignment
ProgramRun *-- "*" Occurrence
Occurrence --> "0..1" ResolvedPlan : freezes
ResolvedPlan --> "1" SessionPlan : source
Session --> "1" ResolvedPlan : executes
Session --> "0..1" Occurrence : scheduled by
Session *-- "*" ActivityRun
ActivityRun --> "1" ActivityDefinition
ActivityRun *-- "*" Attempt
ActivityRun *-- "*" CueExecution
CueExecution --> "1" CueBinding
ActivityRun *-- "*" Checkpoint
```

The Enrollment link narrows the inherited program reference to a Syllabus. It does not store a second copy. An ad hoc Session can execute a ResolvedPlan directly. A scheduled occurrence can have multiple sessions against its frozen plan. A checkpoint protects the native activity during a detour.

## 7. Outcomes and accountability

```mermaid
classDiagram
direction TB
class ProgressCursor {
  slotId
  revision
  currentSelection
}
class Requirement {
  stableId
  acceptanceCriteria
  status
}
class Decision {
  result
  reason
  expectedRevision
}
ProgramRun *-- "*" ProgressCursor
ProgressCursor --> "1" PlanSlot
Enrollment *-- "*" Requirement
Assignment --> "1..*" Requirement
Requirement --> "*" Occurrence : may span
Attempt --> "*" EvidenceRef : produces
EvidenceRef --> "1" ProviderRecord
ProviderRecord <|-- ArtifactRevision
ProviderRecord <|-- RecordedOutcome
ProviderRecord <|-- Attestation
Assessment --> "1..*" EvidenceRef
Assessment --> "0..1" Assessment : supersedes
Assessment --> "0..1" Rubric
Requirement --> "*" EvidenceRef : accepts
Decision --> "1" ProgressCursor : commits against
Decision --> "0..1" Requirement
Decision ..> ProgressionPolicy
```

Two attempts on different days can satisfy the same requirement. Commit the first accepted advancement once per run, slot and requirement. A new rotation can reuse a resource with a new requirement. Regrading preserves past judgments. Provider records remain with their owner. An ephemeral observation becomes evidence only through an authorized provider write.

## 8. People, authority and participation

```mermaid
classDiagram
direction TB
Account --> "1" Person : identifies
Person --> "*" Relationship : responsible actor
Relationship --> "1" Person : participant
Relationship --> "*" Scope : responsibility
Account --> "*" RoleAssignment
RoleAssignment --> "1" Role
RoleAssignment --> "0..1" Scope
Role --> "*" Permission
Grant --> "1" Scope
Grant --> "1" Permission
Grant --> "1" Account : grantee
Grant --> "*" AccessCondition
Session *-- "*" ActorBinding
ActorBinding --> "1" Person
ActorBinding --> "*" Endpoint
ActorBinding --> "*" SessionRole
AccessDecision ..> ActorBinding
AccessDecision ..> Relationship
AccessDecision ..> RoleAssignment
AccessDecision ..> Grant
AccessDecision ..> Consent
```

Instructor, guardian and participant are contextual roles a person can hold simultaneously. A guardian can oversee without teaching. A relationship records responsibility. IAM verifies the account, scope, action, denials and current conditions at use time. The diagram shows account grants for people. Device and service credentials retain their existing IAM rules. Standing application observation grants no media, recording or command rights.

## 9. Live coordination and media

```mermaid
classDiagram
direction TB
class PresentationPort {
  <<interface>>
  acquire(target, slot, mode)
  present(handle, cue)
  observe(handle)
  release(handle)
}
class TargetHandle {
  owner
  slot
  generation
}
class ControlLease {
  director
  allowedActions
  generation
  expiresAt
}
class Command {
  id
  expectedRevision
  sequence
}
ShowrunnerService ..> PresentationPort
InstructionSessionService ..> PresentationPort
PresentationPort <|.. SharedPresentation
SharedPresentation --> TargetArbiter
TargetArbiter --> "*" TargetHandle
TargetHandle --> "1" Surface
Surface --> "1" Endpoint
SharedPresentation --> "*" CommandLane
CommandLane --> "*" Command
Command --> "1" TargetHandle
Command --> "0..1" ControlLease
Command --> "*" Receipt
InstructionSessionService --> Session
Session --> "*" ControlLease
Session --> "0..1" MediaCall
MediaCall *-- "*" MediaTrack
Session --> "*" ObservationStream
```

A lease authorizes a director. A handle limits where a command can take effect. Showrunner's show owns its handles while authorized operators share control. Instruct rechecks the director and target for each command. Delivery, confirmed display and instructional success are three separate outcomes. A call, screen share, activity and overlay can end independently.

## 10. Provider interfaces

```mermaid
classDiagram
direction LR
class Resources {
  <<interface>>
  search(filter, cursor)
  resolve(ref)
  validate(ref, context)
}
class DefinitionPort {
  <<interface>>
  validate(config, refs, mode)
  prepare(definition, host)
}
class RuntimePort {
  <<interface>>
  open(definition, bindings)
  snapshot(handle, viewer)
  dispatch(handle, command)
  close(handle, reason)
}
class ObservationPort {
  <<interface>>
  subscribe(handle, viewer, cursor)
}
class EvidencePort {
  <<interface>>
  resolve(ref, viewer)
  submitAssessment(target, decision)
}
class BrowserContribution {
  <<interface>>
  mount(model, callbacks)
  dispose()
}
InstalledComposition --> "*" ProviderDescriptor
ProviderDescriptor --> "*" CapabilityDeclaration
ProviderDescriptor --> "*" SchemaVersion
InstalledComposition ..> Resources
InstalledComposition ..> DefinitionPort
InstalledComposition ..> RuntimePort
InstalledComposition ..> ObservationPort
InstalledComposition ..> EvidencePort
InstalledComposition ..> BrowserContribution
Admin ..> BrowserContribution
InstructApp ..> BrowserContribution
ParticipantHost ..> BrowserContribution
```

Composition binds only the declared interfaces and injects narrow ports into consumers. Descriptor data specifies compatible versions, target requirements, operations, IAM actions and result schemas. Optional checkpoint, branch and restore support is negotiated at launch. There is no mandatory all-purpose provider superclass. Browser contributions can be resource pickers, editors, previews, native views, control panels or evidence viewers.

## 11. Domain realizations

```mermaid
classDiagram
direction LR
class RuntimePort {
  <<interface>>
}
class PresentationPort {
  <<interface>>
}
RuntimePort <|.. LearningRoomAdapter
RuntimePort <|.. PianoPracticeAdapter
RuntimePort <|.. WorkoutAdapter
RuntimePort <|.. ManualActivityAdapter
RuntimePort <|.. SharedWorkspaceAdapter
LearningRoomAdapter --> LearningRoom
LearningRoom --> PublishedLesson
PublishedLesson *-- "*" Beat
PianoPracticeAdapter --> ScorePlayer
PianoPracticeAdapter --> MidiSource
WorkoutAdapter --> WorkoutRunner
ManualActivityAdapter --> ManualPrompt
SharedWorkspaceAdapter --> WorkspaceBranch
SharedPresentation ..|> PresentationPort
SharedPresentation ..> ScreenGateway
SharedPresentation ..> PianoStageGateway
```

| Owner | Mapping into the shared model | Remains local |
|---|---|---|
| Agenda | Series supplies MeetingProgram, MeetingPlan and dated run projections | Household rotation, presenters, exceptions and held records |
| Showrunner | ShowPlan, scenes as activities, triggers as cue bindings | Manual scene changes, room defaults, rest and checklists |
| School and Learning | Syllabus and LessonPlan reference a published native lesson through an activity | Learning owns beats, polls and room state. School owns enrollment rules and credit |
| Piano | Practice slots select drills, score passages and backing tracks | MIDI attribution, timing, scoring and native playback |
| Fitness | Workout plans supply reusable session plans or a workout as one activity | Circuits, sets, repetitions, sensors and credit |
| Kitchen fixture | A manual activity binds a recipe, timer and demonstration | Human verification with optional artifact |
| Chess fixture | A workspace activity uses a prepared sequence on a temporary branch | Move legality, turn ownership and exact restoration |

These adapter boundaries are proposals. Kitchen and Chess are contract tests only. For example, a chess instructor can present a clip, run a demonstration on a branch and resume the original position. The shared model stores a checkpoint reference and an outcome. The provider alone interprets the moves.
