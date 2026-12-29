# Dayside Instruct · Implementation model

[Platform design](2026-12-28-dayside-instruct-design.md) · Proposed first implementation

A syllabus uses **Program**. A lesson uses **SessionPlan**. An enrollment carries a **ProgramRun**. These are shared data shapes and policies. Native apps keep their own vocabulary, storage and business rules. No domain subclass tree is required.

## Class diagram

```text
DEFINITIONS                                 EXECUTION

Program <------------- pins revision ------ ProgramRun
  | ordered plan references                   | cursors by slot
  | schedule defaults                         | schedule + exceptions
  v                                           v
SessionPlan -------- resolved for --------> Occurrence
  | activities[]                              | frozen snapshot at launch
  | optional section labels                   v
  v                                         Session
Activity                                      | native activity instances
  | slotId, provider, config                  v
  | selection + progression                   ActivityRun
  | cues[]                                    | student attempts
  v                                           v
Cue                                         Attempt
  operation, args, waitFor                    | provider reports
  optional display hints                      v
                                            Outcome
                                              | status, evidenceRef?
                                              v
ProgressCursor <-- commit once -- CursorDecision <-- policy + facts

One-off: SessionPlan -> resolve -> Session, with no ProgramRun or calendar.
Recurring: ProgramRun -> many Occurrences -> zero or more Sessions each.
Each Session can execute many Activities. An ActivityRun can span many cues.
```

Each Session owns its ActivityRuns. Each run executes the selected activity. Frozen plans are snapshots of resolved values and pinned references. A cursor is a small value in a run. An attempt can be a native attempt ID. A cue can be a single inline command. None of these names requires its own table, repository, service or base class.

## Definitions and records

```text
Program         { id, revision, plans[], scheduleDefaults? }
SessionPlan     { id, revision, activities[] }
Activity        { slotId, provider, config, selection?, progression?, cues? }
Cue             { operation, args?, waitFor?, display? }

ProgramRun      { id, programRef, schedule?, overrides, cursors }
Occurrence      { key, runId, position, effectiveDate?, overrides?, frozenPlan? }
Session         { id, occurrenceKey?, planSnapshotRef, actors, mode, state }
ActivityRun     { sessionId, slotId, nativeHandle, cueIndex?, state }
Attempt         { id, sessionId, slotId, actorId, stepKey? }
Outcome         { attemptId, status, evidenceRef?, measurements? }
ProgressCursor  { slotId, position, stepKey, revision }
CursorDecision  { runId, slotId, stepKey, expectedRevision, action, reason }
```

A run may also have a cursor for selecting a plan. Stable slot IDs define continuity across revisions. Keep endpoint bindings, actor permissions and private notes outside reusable definitions. Store only approved outcome fields. Raw MIDI, health readings, submissions, grades and rubrics remain with their owners.

## Policies and interfaces

```text
Agenda ----------> shared date and selection functions <------ Instruct
                        |                                       |
                select(rule, source, cursor)             decide(policy, facts)
                        |                                       |
                     candidate                          hold / advance /
                                                        branch / review

Instruct ----> ActivityProvider ----> School / Learning, Piano, Fitness
     |         validate, open, dispatch, close
     |         optional observation and native resume
     |
     +-------> PresentationPort <---- Showrunner
     |         acquire, present, observe, release
     |               |
     |               +--> TargetHandle (where, generation)
     |               +--> existing screen, stage and playback services
     |
     +-------> live coordination and existing calling services
               ControlLease (who, allowed actions, expiry)
               media and telemetry have separate lifetimes

IAM checks the caller, action, resource and conditions at every boundary.
```

Selection and progression are functions. Policies can be named configuration values. One provider can delegate several activity types to existing native runners. New providers enter through installed composition. The core never switches on the discipline.

## Walkthrough

A teacher publishes a weekly Program with one SessionPlan. Its warm-up rotates on attendance. Its piece advances on mastery. Each learner has a separate ProgramRun.

1. A preview proposes a scale and Piece A. No progress changes.
2. On launch, the occurrence freezes those selections. A teacher demonstration and two student attempts share one ActivityRun.
3. Piano reports a result for each student attempt. The demonstration produces no student credit. The warm-up advances when attendance is verified. Piece A stays current.
4. The following week repeats Piece A with the same step key. A late passing result from either week advances the piece once. Already launched sessions keep their original selections.
5. If the teacher shows a clip, the presentation handle targets the permitted surface. The provider keeps the current activity open. Returning from the clip resumes the same work.

## How existing domains fit

| Owner | Uses | Keeps |
|---|---|---|
| Agenda | Schedule math, selection, preview | Series files, people, held occurrences, substitutions and undo |
| Showrunner | Presentation commands, acknowledgments, target arbitration | Show files, manual scenes, triggers and return to rest |
| School and Learning | Syllabus and assignment projections, outcome references | Native planners, lesson beats, polls, grading, attestations and history |
| Piano | Activities, cues, optional observation | Score preparation, MIDI attribution, drills and evaluation |
| Fitness | Activities, cues, optional observation | Workouts, sets, timers, telemetry and credit |
| Instruct | Programs, runs, session coordination, decisions | Relationships, parent oversight, course authoring and instructional follow-up |

## What stays out of the core

The [earlier conceptual model](https://github.com/daysidestation/dayside-station/blob/96ba3fb5aa/docs/superpowers/specs/2026-12-28-dayside-instruct-class-model.md) records the broader vocabulary. Its eleven diagrams are reference material. Introduce additional types only when concrete behavior requires them.

- Use native assessment references and a stable step key. Defer a shared rubric, attestation and requirement graph.
- Use inline cues and display options. Defer independent cue versioning, binding objects and a general layer hierarchy.
- Use native pause and resume. Defer generic branching workspaces, hypothetical program subclasses and Kitchen or Chess implementations.
