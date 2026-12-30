# Life Domain Architecture

Server paths on this page are relative to `__app_modules/personal/life/server/` unless a full path is given. [Review](review.md) and [Inbox triage](triage.md) have their own pages.

---

## Overview

The Life domain implements the JOP (Joy on Purpose) life planning framework. It provides structured goal tracking, belief testing, value alignment monitoring, and ceremonial review cadences.

The domain spans all DDD layers and integrates with the existing Lifelog aggregation pipeline for evidence-based tracking.

---

## Layer Map

### domain/

Pure business logic — no I/O, no external dependencies.

| Directory | Key Files | Purpose |
|-----------|-----------|---------|
| `entities/` | LifePlan, Goal, Belief, Value, Quality, Purpose | Core domain models with state machines |
| `services/` | GoalStateService, BeliefEvaluator, BeliefCascadeProcessor, CadenceService, DependencyResolver, ValueDriftCalculator, CeremonyDueResolver, LifeEventSignalDetector, BeliefSignalDetector, RuleMatchingService, ProgressCalculator, LifeEventProcessor, BiasCalibrationService, ShadowDetectionService, NightmareProximityService, PastProcessingService | Domain logic services |
| `value-objects/` | GoalState, BeliefState | Frozen enum-style state definitions |
| `review/` | reviewCandidates, reviewRules, reviewSelection | Rules of the [Review](review.md) |

**State Machines:**
- Goals: 9 states (`dream`, `considered`, `ready`, `committed`, `paused`, `achieved`, `failed`, `abandoned`, `invalidated`); the domain owns allowed transitions and the goal presenter exposes them to the browser.
- Beliefs: 9 states (hypothesized → testing → confirmed/uncertain/refuted → questioning → revised/abandoned/dormant)

#### CeremonyDueResolver (`services/CeremonyDueResolver.mjs`)

`CeremonyDueResolver` defines ceremony timing and cadence levels. Its `ceremonyEnabled(plan, type)` function resolves the canonical setting, an older saved toggle, then the ceremony default. `listDue({ plan, cadencePosition, cadenceConfig, today, hasRecord })` applies that policy, skips types with no period or an existing completion record, and uses `CadenceService.isCeremonyDue` to check the date.

The same policy serves three workflows.
- **AlignmentService** (dashboard) — calls `listDue()` with no time-of-day gate, to surface a `ceremony_due` priority as soon as the period opens.
- **CeremonyToolFactory** (coach) — uses the shared timing and enablement rules for `check_ceremony_status`.
- **CeremonyScheduler** (notification sender) — applies the shared timing and enablement rules, household delivery hours and notification copy.

#### Which domain services run

Not every service in the table above is used by the running app:

- **In use:** GoalStateService, BeliefEvaluator, CadenceService, ValueDriftCalculator (via DriftService), CeremonyDueResolver, ProgressCalculator (via `Goal.getProgress()`), LifeEventSignalDetector (via `LifeEventSuggester`, see "Life event signals" below).
- **Built but unused:** `LifeplanContainer` can make `DependencyResolver` and `BeliefCascadeProcessor`, but no route calls them.
- **Tested but never called:** `RuleMatchingService`, `LifeEventProcessor`, `BiasCalibrationService`, `ShadowDetectionService`, `NightmareProximityService`, `PastProcessingService`, `BeliefSignalDetector`.

Two facts matter before connecting one of them. `LifeEventProcessor` reads event `status` / `actual_date` and top-level `plan.dependencies` matched by `awaits_event` (event id), as `DependencyResolver` does. `NightmareProximityService` computes `AntiGoal.proximity`, which the suppressed `anti_goal_warning` priority needs (see AlignmentService below).

Rule effectiveness is derived, never stored: `Rule.effectivenessOf(rule)` serves the retro, the `cycle_retro` ceremony and the plan presenter.

Value drift comes straight from the Lifelog aggregator, through `DriftService`.

### adapters/persistence/

| File | Purpose |
|------|---------|
| YamlLifePlanStore | Read/write lifeplan YAML |
| YamlLifeplanMetricsStore | Snapshot history for drift/rollup |
| YamlCeremonyRecordStore | Track completed ceremonies |
| YamlReviewStore | Saved reviews |

### application/

| File | Purpose |
|------|---------|
| LifeplanContainer | DI container with lazy-loaded getters |
| LifePlanOperations, LifeApiOperations | What the routes call |
| `review/` | ReviewService and its candidate reader and ranker |
| PlanAuthoringService | Plan genesis (creates the first empty `lifeplan.yml`) and section authoring (append/update goals, values, beliefs, purpose, life events). Backs the `POST /plan`, `POST /plan/goals\|values\|beliefs` routes and the coach write-tools (`addLifeEvent` backs `add_life_event`) |
| LifeEventSuggester | Life-event suggestions from recent calendar items for the coach; keyword judge + Jev (shadow/decide/off). Writes nothing |
| DriftService | Value drift computation + persistence |
| AlignmentService | Priority alignment + dashboard model from plan + metrics (see below) |
| CeremonyService | Ceremony content assembly + completion |
| CeremonyScheduler | Checks due ceremonies per user, sends notification intents |
| FeedbackService | Observation recording |
| RetroService | Retrospective generation |
| MetricsService | Monthly rollup computation. Nothing calls it |
| BriefingService | AI-written daily briefing. Nothing calls it |

#### AlignmentService (`__app_modules/personal/life/server/application/services/AlignmentService.mjs`)

`computeAlignment(username)` returns `{ priorities, dashboard, briefingContext, _meta }`.

**Stage and completeness.** `#computeStage(plan)` derives a coarse `stage` — `'scaffolding'` or `'active'` — from `completeness: { hasPurpose, valueCount, goalCount, beliefCount }`. A plan graduates to `'active'` once it has a purpose statement, ≥2 values, and ≥1 active goal; otherwise it's `'scaffolding'`. Both `stage` and `completeness` are returned on `dashboard`, and drive the frontend's setup checklist (`Dashboard.jsx`).

**Priority types.** `#computePriorities` emits five:
- `dormant_belief` and `goal_deadline`.
- `drift_alert` — only for the `'drifting'`/`'reconsidering'` snapshot statuses; `'insufficient_data'` never fires one.
- `plan_gap` — one-at-a-time nudge toward the next setup step for a sparse plan: "Name your purpose" → "Add a couple of core values" → "Set your first goal", each gated on the previous being satisfied.
- `ceremony_due` — one item per ceremony the injected `CeremonyDueResolver.listDue()` reports due today that has no completion record yet; title comes from `CeremonyDueResolver.CEREMONY_TITLES`.

`anti_goal_warning` is **deliberately suppressed**. `AntiGoal.proximity` is a static field that is never computed (it would need `NightmareProximityService` running on a schedule), so a priority based on it would raise a "critical" alarm with no way to clear. Re-enable it only once proximity is computed live.

### Notifications

The shared notification service (`__backend/src/5_composition/modules/notifications.mjs`) routes NotificationIntents (title/body/category/urgency/metadata) to channel adapters by category preference:

| Channel | Adapter | Delivery |
|---------|---------|----------|
| app | AppNotificationAdapter | WebSocketEventBus broadcast on the `notification` topic. Life subscribes through the shared WebSocket client and shows Mantine toasts. A toast addressed through `metadata.username` belongs to the selected member and is dismissed when that member changes or Life closes. Household broadcasts retain their normal lifetime. Actions accept relative and `http(s)` URLs. Other schemes render without an action. |
| telegram | TelegramNotificationAdapter | Chat id resolved from profile `identities.telegram.user_id`; sends via the SystemBotLoader telegram adapter. Ceremony intents attach inline "Begin" buttons whose callback deep-links into the ceremony flow — this requires `system.public_url` to be configured; when it is unset the adapter sends a text-only message with no button |
| push | CompositePushChannel | Our Android app when one of the person's devices is connected and answers, otherwise Home Assistant `notify.<service>` (service name from profile `identities.homeassistant.notify_service`) |

Default routing: `ceremony` → telegram+push+app, `drift_alert` → telegram+app, others app-only.

There is no email delivery: `EmailNotificationAdapter` exists but nothing constructs it.

### application/agents/lifeplan-guide/ — the coach agent

`LifeplanGuideAgent` (`__app_modules/personal/life/server/application/agents/lifeplan-guide/LifeplanGuideAgent.mjs`) is a `BaseAgent` subclass registered with the agent orchestrator by `registerLifeplanGuide` in `agent-registration.mjs`. It powers the "Coach" nav tab (`views/coach/CoachChat.jsx`) and a scheduled daily assignment.

**Tool factories** — `registerTools()` adds six, each scoped to one concern:

| Factory | File | Responsibility |
|---------|------|-----------------|
| PlanToolFactory | `tools/PlanToolFactory.mjs` | Read/write the plan: `get_plan`, `transition_goal`, `add_evidence`, `record_feedback`, `create_goal`, `add_value`, `add_belief`, `set_purpose`, `suggest_life_events` (read-only), `add_life_event` |
| LifelogToolFactory | `tools/LifelogToolFactory.mjs` | Lifelog aggregation + drift reads |
| CeremonyToolFactory | `tools/CeremonyToolFactory.mjs` | Ceremony status/content, backed by the same `CeremonyDueResolver` as the dashboard |
| NotificationToolFactory | `tools/NotificationToolFactory.mjs` | Sends action-message notifications (used by `CadenceCheck`) |
| CoachingToolFactory | `tools/CoachingToolFactory.mjs` | Working-memory read/update/feedback for the coaching relationship |
| TriageToolFactory | `tools/TriageToolFactory.mjs` | `start_inbox_triage`: opens an [inbox triage](triage.md) session |

**Identity contract — tools cannot fabricate a user.** Every tool's JSON schema declares a `userId` parameter (so the model can reference it in reasoning), but the model's supplied value is never trusted: `AgentExecutionPolicy` wraps every tool in `userIdInjector → callLimiter → transcriptRecorder` (`__capabilities/agent-runtime/server/application/framework/AgentExecutionPolicy.mjs`), and `userIdInjector` (`__capabilities/agent-runtime/server/application/framework/decorators/UserIdInjector.mjs`) overwrites whatever `userId` the model passed with the real `context.userId` from the run. `BaseAgent.buildPromptSections` also adds an `"## Active User"` section naming the resolved user when `context.userId` is present, so the model's own reasoning is grounded in the same identity the tools enforce.

**Confirm-gated writer tools.** `create_goal`, `add_value`, `add_belief`, `set_purpose`, `transition_goal`, `add_evidence`, and `add_life_event` all carry a shared description prefix — "Writes to the user's plan. Only call after the user has explicitly confirmed in conversation." — instructing the model to confirm before calling. `record_feedback` is explicitly exempt ("Executes immediately (no confirmation needed)").

**Scheduled assignment.** `CadenceCheck` (`assignments/CadenceCheck.mjs`) runs on cron `'0 7 * * *'` (07:00). It gathers ceremony status, drift, and plan data via its own tool calls, skips the run entirely if nothing is overdue/due/drifting, otherwise has the model compose a single notification (message + action buttons) and sends it via the notification tool, also caching the result in agent memory (`pending_nudge`, 24h TTL) for frontend polling.

### Startup

| File | Purpose |
|------|---------|
| `composition.mjs` | `bootstrapLifeplan` wires all services, creates the router, returns { router, container, ceremonyScheduler, services } |
| `agent-registration.mjs` | Registers the coach agent |
| `maintenance.mjs` | Registers the two scheduled tasks below |

### Scheduled tasks

`lifeplan:ceremony-check` runs **hourly** on the agents Scheduler (Docker/prod, or `ENABLE_CRON=true` in dev). It iterates `YamlLifePlanStore.listUsernames()` and calls `CeremonyScheduler.checkAndNotify(username)`. Running hourly (rather than once at 07:00) lets each ceremony fire at its own configured delivery hour (see Per-ceremony delivery below). Ceremonies with UI flows (unit_intention, unit_capture, cycle_retro, phase_review) default to enabled; season/era require explicit `ceremonies.<type>.enabled: true` in the plan. Completed ceremonies dedupe per period via ceremony records, which are keyed by `periodId`.

`lifeplan:drift-refresh` runs **nightly** at 02:00. It iterates users and calls `DriftService` to recompute and persist the latest value-drift snapshot from lifelog data, so `drift_alert` notifications and the Now view reflect current allocation without waiting for a cycle-boundary ceremony.

### api/

All under `/api/v1/life`. `api/life.mjs` mounts the files in `api/life/`.

| Route | File | Purpose |
|-------|------|---------|
| `GET /plan` | plan.mjs | Full plan (returns `{}` when the user has no plan yet) |
| `POST /plan` | plan.mjs | **Genesis** — create the first empty `lifeplan.yml` for the user (201). Idempotent-ish: does not clobber an existing plan |
| `POST /plan/goals\|values\|beliefs` | plan.mjs | Append a new goal/value/belief; returns the created entity (201) |
| `POST /plan/purpose` | plan.mjs | Set or replace the purpose statement; **planless-safe** — creates the plan first via `planAuthoringService.setPurpose` if none exists, same as the goal/value/belief authoring routes. Returns the purpose (201) |
| `POST /plan/values/reorder` | plan.mjs | Save a new order of values |
| `GET /plan/retro`, `/plan/feedback` | plan.mjs | Retrospective content; read or add an observation |
| `/plan/...` | plan.mjs | Section updates, goal transitions, belief evidence, ceremony endpoints |
| `GET /plan/ceremony/:type` | plan.mjs | Ceremony content; `404 { code: NO_PLAN }` when no plan exists, `400` for an unknown ceremony type |
| `GET /plan/cadence` | plan.mjs | Cadence config, resolved position, and effective ceremony settings |
| `PATCH /plan/ceremonies/:type` | plan.mjs | Set one ceremony's `enabled` boolean for the selected member while preserving its other settings |
| `/now` | now.mjs | Alignment data, drift snapshots, `POST /now/drift/refresh` |
| `/log` | log.mjs | Lifelog aggregation (day, range, scope, category) and `GET /log/:username/:date/location` |
| `/reviews` | reviews.mjs | Weekly, monthly and yearly [Review](review.md) |
| `/schedule` | schedule.mjs | Ceremony schedule export (rrule formats) |
| `GET /user` | (in life.mjs) | Resolved identity for the requesting client (`{ username, displayName }`) |
| `GET /users` | (in life.mjs) | Household roster for the user switcher (`{ users: [{ username, displayName }] }`) |
| `/health` | (in life.mjs) | System health check |

**User identity:** every life route resolves the user via `life/identity.mjs`: `?username=` query param, else the configured default (head of household from `configService.getHeadOfHousehold()`). Usernames are validated against `UserService.getProfile()` — unknown users get 404. Log routes validate their `:username` path param the same way.

Plan → Ceremonies uses the effective `ceremonies` map returned by the cadence read. The settings page, Now and the notification scheduler use the same enablement policy. An explicit entry under `ceremonies.<type>.enabled` takes precedence. A boolean saved by an older settings page under `cadence.ceremonies.<type>.enabled` supplies the choice if the canonical field is absent. New toggles write the canonical field. The view keeps the switches in place while the accepted changes are read back. Retry after an accepted change only reloads the cadence resource.

`GET /users` backs the household **user switcher** in the Life header (lets a shared display switch whose plan is shown). The switcher only renders when the roster has more than one member. The roster is drawn from `households.<hid>.users` in `system.yml`, which **must be configured as a YAML array**; when it is a bare string the roster resolves empty and the switcher stays hidden. `GET /user` (singular) drives `useLifeUser`/`LifeUserContext`, which also keys CoachChat agent memory to the real user.

---

## Key Concepts

### Cadence System

Time is structured into nested levels:
- **Unit** (default: day) — smallest tracking period
- **Cycle** (default: week) — ceremony and review rhythm
- **Phase** (default: month) — medium-term planning
- **Season** (default: quarter) — strategic alignment
- **Era** (default: year) — vision-level planning

CadenceService resolves any date to its position in all levels.

**Household-local calendar-day resolution.** Period boundaries are computed on calendar days in the household's local timezone, not on UTC instants — so "today", the cycle start, etc. do not slip a day for users west of UTC late in the evening. Each resolved period carries a stable `periodId` (e.g. `2026-U557`, `2026-C79`).

**Monday-default epoch.** The default cadence anchors cycles (weeks) to Monday, using the epoch **2024-12-30** (itself a Monday). Consequently `current.cycle.startDate` is always the most recent Monday on or before today.

**Per-ceremony delivery hours.** Each ceremony's local delivery hour comes from `plan.ceremonies.<type>.at` (0–23). Defaults when unset: **unit_intention 07**, **unit_capture 20**, all others **17**. The hourly `lifeplan:ceremony-check` task fires each ceremony when the local hour matches.

### Life event signals

The coach can offer life events it finds in the recent calendar. Nothing is written without the user's confirmation in conversation.

- `domain/services/LifeEventSignalDetector.mjs`: whole-word keyword policy, phrases only (no bare `exam`, `hospital`, `birth`, no anniversaries), first match wins with education checked before job_change. Emits `{ date, type (LifeEventType), subtype (signal kind), name, source: 'calendar', confidence, detector: 'keyword' }`, at most one per calendar item. Kinds: relocation→location, job_change→career, health_event→health, family_event→family, education→education, financial→financial. Travel is not a life event.
- `application/services/LifeEventSuggester.mjs`: reads `aggregateRange` over the last N days (default 14, max 60), skips names already in `plan.life_events`, and asks the decision gateway one `choice` per item (kind or `none`, 20 items per call; summary, calendar, all-day and location only, never the description).
- Mode: the system-level agents config (`system/config/agents.yml`, `getAppConfig('agents')`) key `lifeplan_guide.life_event_signals.mode` = `shadow` (default; keyword answers at once, the model runs detached and is only logged) | `decide` (model answers at `min_confidence`, default 0.6; chunks evaluated in parallel) | `off`. No gateway or any model failure means keyword answers. Config is read at startup.
- Coach tools: `suggest_life_events` (read-only) and `add_life_event` (confirm-gated, `PlanAuthoringService.addLifeEvent`; `type` must be a `LifeEventType`, `status` is `anticipated` or `occurred`, `date` lands on `expected_date` or `actual_date` accordingly, `date` must be a real YYYY-MM-DD, and the suggestion is kept in `signals[]` as `{ source, date, summary, detector, confidence }`; the suggester skips items whose name, or signal date + summary, is already recorded, so a renamed event is not offered again). The written event is what `LifeEventProcessor` reads (`status`, `actual_date`, id for `awaits_event`).
- Logs: `lifeplan.life-event.shadow` (per item; `summary` only on disagreement), `.shadow-summary`, `.model-failed`, `.suggested`, `.confirmed`.
- Source limit: the lifelog calendar extractor exposes past events only, so suggestions are events that already occurred.

### Belief Evidence Model

Beliefs follow an if/then hypothesis pattern. Evidence is collected over time with:
- **Confidence** — Bayesian-style, adjusted for sample size and bias
- **Bias Calibration** — Detects confirmation and recency bias
- **Dormancy** — Untested beliefs decay after 60+ days
- **Cascade** — Refuting a foundational belief triggers review of dependent beliefs, values, qualities, and purpose

### Value Drift Detection

Uses Spearman rank correlation between declared value priorities and actual time allocation from lifelog data. Drift is computed per cycle and persisted as snapshots.

### Ceremony Types

| Type | Cadence | Purpose |
|------|---------|---------|
| unit_intention | unit | Set daily intentions |
| unit_capture | unit | End-of-day observations; echoes back the same day's morning `unit_intention` entries so the capture reflects against what was set |
| cycle_retro | cycle | Weekly retrospective |
| phase_review | phase | Monthly deep review |
| season_alignment | season | Quarterly value alignment |
| era_vision | era | Annual vision setting |

---

## Data Files

All stored under `data/users/{username}/`:

| File | Purpose |
|------|---------|
| `lifeplan.yml` | Full life plan (goals, beliefs, values, qualities, purpose, cadence) |
| `lifeplan-metrics.yml` | Drift snapshots and monthly rollups |
| `ceremony-records.yml` | Completed ceremony history |
| `life/reviews/` | Saved reviews |

---

## Frontend

### Design-system layer (`__app_modules/personal/life/browser/`)

Life builds on the shared `@/lib/ui` components. Its own shared pieces:

| Path | Exports | Purpose |
|------|---------|---------|
| `components/` | `LifePage`, `ErrorState`; `components/index.js` also re-exports `SectionCard`, `EmptyState` and `LoadingState` from `@/lib/ui` | Page chrome and the loading, error and empty placeholders used across views |
| `theme/semantics.js` | `goalStateColor`, `beliefConfidenceColor`, `driftStatusColor`, `ruleEffectivenessColor`, `priorityTypeMeta` | Single source of truth mapping domain states (goal state, belief confidence, drift status, priority type) to Mantine colors/metadata, so color meaning stays consistent across widgets |
| `lib/format.js` | `formatDate`, `formatDateRange`, `formatPeriodLabel`, `humanize` | Shared date/period/label formatting |
| `widgets/` | `BeliefConfidenceChip`, `CadenceIndicator`, `DriftGauge`, `GoalProgressBar`, `ValueAllocationChart` | Small reusable presentational widgets composed into views |

**Theme:** the app uses the shared design system; its own styles are in `__app_modules/personal/life/browser/LifeApp.scss`.

### Hooks (`__app_modules/personal/life/browser/hooks/`)

| Hook | Purpose |
|------|---------|
| useLifePlan | Full plan fetch + section updates. Also exports `planIsEmpty` and, co-located in the same file, `useGoals`, `useGoalDetail`, `useBeliefs`, and `useCeremonyConfig` |
| useGoals | Goal list + state transitions (in `useLifePlan.js`) |
| useGoalDetail | Single goal detail (in `useLifePlan.js`) |
| useBeliefs | Belief list + evidence injection (in `useLifePlan.js`) |
| useCeremonyConfig | Cadence configuration (in `useLifePlan.js`) |
| useAlignment | Fetches the `AlignmentService.computeAlignment` payload (`priorities`/`dashboard`/`briefingContext`) backing `Dashboard.jsx` and `PriorityList.jsx` |
| useDrift | Value-drift snapshot fetching |
| useLifelog | Lifelog data fetching (username defaults from LifeUserContext) |
| useCeremony | Ceremony flow step management |
| useReviews, useReviewDue | Review sessions, and whether one is due |
| useTriage | Inbox triage session |
| LifePlanSubmissionContext | One shared submission state for plan changes |
| useLifeUser | Fetches `/life/user` and `/life/users`; `LifeApp` provides the resolved user via `LifeUserContext` and passes `lifeUser.username` into `CoachChat` as `userId`, which is how the coach agent's memory ends up keyed to the real user |
| useAppNotifications | Subscribes to the shared WS client's `notification` topic and renders the Mantine toast fallback channel |

### Views

| Directory | Components |
|-----------|------------|
| `views/plan/` | PurposeView, QualitiesView, ValuesView, BeliefsView, GoalsView, GoalDetail, CeremonyConfig, PlanCreateSheet. ValuesView renders the presenter’s canonical `alignment` field through `driftStatusColor` and formats both string and `{ belief }` justification references by their belief ID; BeliefsView renders canonical `if` / `then` fields and confidence adjusted by the domain for sample size and acknowledged bias. GoalDetail renders only the transitions returned by the presenter; terminal goals have no transition control, invalidated goals remain in the Completed group, and Goal cards receive progress derived by `Goal.getProgress()`. |
| `views/now/` | Dashboard, PriorityList, ReviewDueCard, TriageSummaryCard, and `triage/` (the triage session) |
| `views/review/` | ReviewHome, ReviewFlow, SealedReview and their parts |
| `views/coach/` | CoachChat — chat UI for the lifeplan-guide agent, gated on a resolved `lifeUser` so agent memory keys to the right person |
| `views/log/` | LogBrowser, LogTimeline, LogDayDetail, LogWeekView, LogMonthView, LogSeasonView, LogYearView, LogDecadeView, LogCategoryView, DayLocation, and `views/log/shared/` |
| `views/ceremony/` | CeremonyFlow, UnitIntention, UnitCapture, CycleRetro, PhaseReview |

The Day Log's initial date uses the browser's local calendar day. A date saved
in the current router visit remains authoritative while switching scopes, so
Back/Forward navigation does not reset the selected day.

`Dashboard.jsx` owns both the stage-driven setup checklist (reading `dashboard.stage`/`dashboard.completeness` from `useAlignment`) and the priority feed. `PriorityList.jsx` renders `AlignmentService`'s priorities per-user/per-day, is dismissable, and tap-through to the relevant view.

### App Entry Point

`__app_modules/personal/life/browser/LifeApp.jsx` uses the shared `AppChrome` with five tabs: **Now**, **Log**, **Plan**, **Coach** and **Review**. The Plan tab has its own row of six links (Purpose, Goals, Beliefs, Values, Qualities, Ceremonies). The header carries the household member switcher (only when there is more than one household member). Ceremony flows are route-only: `ceremony/:type` renders `CeremonyFlow`, there is no ceremony tab.

---

## Testing

| Location | Type | Coverage |
|----------|------|----------|
| `tests/isolated/domain/lifeplan/` | Unit | Entities, services, state machines |
| `tests/isolated/lifeplan/services/` | Unit | Application services |
| `tests/isolated/lifeplan/signals/` | Unit | BeliefSignalDetector |
| `tests/isolated/agents/lifeplan-guide/` | Unit | Coach agent and its tools |
| `__app_modules/personal/life/server/domain/services/*.test.mjs` | Unit (colocated) | LifeEventSignalDetector |
| `__app_modules/personal/life/server/application/services/*.test.mjs` | Unit (colocated) | LifeEventSuggester |
| `tests/isolated/lifeplan/lifecycle/` | Simulation | Longitudinal lifecycle scenarios |
| `tests/isolated/api/routers/` | Unit | API router endpoints |
| `tests/integrated/lifeplan/` | Integration | Aggregator, metrics persistence, ceremony delivery |
