# Health System Architecture

## Overview

The health system gives a household longitudinal awareness of weight, nutrition, fitness, and goals — and an AI coach that turns that awareness into timely reflection. It is the ambient layer of self-knowledge that makes habit change visible day to day, week to week, year to year.

This document is the entry point for the health reference set. It defines the shape of the system, the boundaries with adjacent systems, and the shared vocabulary the deeper docs build on:

- **Data pipeline** — how raw health events become normalized, longitudinal data. See `data-pipeline.md`.
- **Coaching system** — how aggregated data becomes user-facing reflection. See `coaching-system.md`.
- **Health app frontend** — how a user explores their data and acts on it. See `health-app-frontend.md`.

Glossary terms used across the four docs are defined exactly once, in this document, in the [Glossary](#glossary) section. The other docs link back rather than redefine.

---

## Scope and boundaries

### In scope

- **Weight** — daily measurements, trend lines, body composition where available.
- **Nutrition** — every food logged, daily macro and calorie totals, longitudinal patterns.
- **Fitness sessions** — workout activity records: start, duration, intensity, calories burned.
- **Goals** — explicit user targets (weight, calorie band, protein floor, weekly session count) and progress toward them.
- **Sleep and other passive vitals** — folded in where an integration provides them, treated as additional signals on the same timeline.
- **Coaching** — pattern detection, daily and weekly summaries, AI commentary, conversational follow-ups.
- **Reconciliation** — adjusting recorded data after the fact when a more accurate signal arrives.

### Out of scope

- **Real-time workout governance** — the heart-rate-driven lock-and-unlock flow that gates what plays during a fitness session lives in the fitness system. The health system consumes the *result* of a session (it happened, this long, this intensity) but does not participate in moment-to-moment session control. See the fitness reference for governance details.
- **Medical judgment** — a person can record medical readings such as blood pressure and lab values and see them over time. The system does not interpret them. There is no medication tracking or clinical decision support.
- **Multi-household pooling** — every record belongs to one user in one household. There is no aggregation across households.

---

## Capabilities at a glance

| User can… | Surface | Data behind it |
|---|---|---|
| See today's weight, calories, protein, and exercise at a glance | Today in the Health app | Food log, budget, weight history, workout ledger |
| Open a longer history of balance or weight | Today in the Health app | Budget timeline, weight timeline |
| Log food by typing, speaking, photo or barcode | Health app, Telegram bot | Food log, food catalog |
| Weigh food on the kitchen scale | Kitchen scale and scanner | Scale observations, food log |
| Undo, revise, or confirm an AI-parsed food entry | Health app, Telegram bot | Food log |
| Quick-add a frequent food without re-typing | Health app | Food catalog |
| See remaining calorie and protein budget for the day | Health app, Telegram bot, post-report coaching | Budget, goals |
| Receive a morning brief that frames the day ahead | Telegram bot | Daily summary, longitudinal aggregate, recent coaching |
| Receive a post-report summary after the last meal of the day | Telegram bot | Daily summary, recent coaching, recent food items |
| Receive a weekly digest comparing this week to long-term average | Telegram bot | Longitudinal aggregate |
| Receive a reaction after a fitness session ends | Telegram bot | Session record, daily summary |
| Edit, move, or delete a logged food item | Health app | Food log |
| See weight, balance and exercise over weeks, months, years | Charts on Today | Weight, budget and workout timelines |
| Set or revise calorie, weight and macro goals | Health settings | `goals.yml` |
| Record blood pressure and other readings | Medical tab | Medical readings |
| Ask a question about your own data | Coach dialog in the Health app | Food log, budget, history |

---

## Subsystems

The health system has three subsystems, each with its own deep-dive document.

**Data pipeline.** The data pipeline ingests health events from multiple sources — passive sensors, manual entries, third-party integrations — and produces a single normalized, longitudinal record per user. It owns the transformation from raw events into daily summaries and longitudinal aggregates that the rest of the system reads. The Today screen reads its food log and budget from the food ledger, and the coach reads the same budget. See `data-pipeline.md`.

**Coaching system.** The coaching system turns aggregated data into timely, user-facing reflection. It detects patterns across recent days, composes a deterministic status block of factual numbers, asks the LLM for commentary anchored on that block, and delivers the result through a messaging surface. It also responds to on-demand conversation, using the same data the deterministic flows rely on. See `coaching-system.md`.

**Health app frontend.** The health app is a dashboard of tiles. Today holds the day's food log, budget, week, weight and exercise. Past days can be opened and edited like today. See [Health](README.md) and `health-app-frontend.md`.

```
            ┌────────────────────────────────┐
            │  Sources                       │
            │  scale, food log, fitness      │
            │  sessions, integrations,       │
            │  manual entries                │
            └──────────────┬─────────────────┘
                           │ events
                           ▼
            ┌────────────────────────────────┐
            │  Data pipeline                 │
            │  ingest → normalize →          │
            │  daily aggregate →             │
            │  longitudinal aggregate        │
            └──────┬─────────────┬───────────┘
                   │             │
        snapshots  │             │ aggregates
                   ▼             ▼
        ┌──────────────────┐  ┌──────────────────┐
        │  Coaching system │  │  Health frontend │
        │  patterns →      │  │  food log →      │
        │  status block →  │  │  budget, charts  │
        │  LLM commentary  │  │                  │
        │  → delivery      │  │                  │
        └────────┬─────────┘  └────────┬─────────┘
                 │                     │
                 ▼                     ▼
            Telegram             Screen / TV
```

---

## Identity model

Every weight, meal, and session belongs to one person; configuration and shared dashboards belong to the household they're part of. The health system is **per-user**, **household-scoped**.

- A **user** is the unit of health data. Every weight reading, food log, session, goal, and coaching message is owned by exactly one user.
- A **household** groups users who share a physical environment. It is the unit of configuration (which integrations are enabled, which messaging platforms are used, which AI provider) and of shared dashboards.
- A user is identified by a stable username string. The username keys all per-user storage and routes all per-user API calls.
- A household is identified by a stable household ID. Cross-user features (a household-wide leaderboard, shared goals) reference users by username within a single household.

Personalization — goals, timezone, messaging conversation IDs, integrations enabled for that user — is attached to the user. Provider selection (which AI model, which messaging platform, which scale integration to trust) is attached to the household.

The system addresses individuals consistently: API endpoints take a username, datastores key on username, coaching messages are delivered to the user's configured conversation. There is no implicit "current user" — every read and write specifies whose data it concerns.

---

## Time scales

The health system operates at three time scales simultaneously. Every feature lives at one of them, and the deeper docs return to this distinction repeatedly.

### Real-time

Real-time data is *moment-to-moment*: a heart rate sample broadcast over the wire, the in-progress state of an active fitness session, the weight on the kitchen scale. Real-time signals are short-lived, frequently updated, and consumed by surfaces that show "what is happening right now."

The health system is largely *not* a real-time system. Real-time fitness governance lives in the fitness reference. The health system *receives* a fitness session as a completed record; it does not orchestrate the session itself. The one place real-time matters in health is the kitchen scale, whose live weight becomes a food entry. A parsed food counts at once and can be undone or edited afterward.

### Daily

Daily is the system's primary cadence. A **daily summary** is the canonical answer to "what did this user eat, weigh, and do today?" — calories, macros, weight and workouts, all rolled up to one record per user per date. The coach and the history views read these summaries. The Today screen reads the food log and budget directly, so an edit shows at once.

A daily summary is **deterministic given its inputs** — re-running aggregation on the same source data yields the same record. It is also **revisable**: a late food log, an after-the-fact correction, or a reconciliation pass updates the summary in place, and any view that re-reads it sees the new state.

### Longitudinal

Longitudinal is everything that spans more than a day: the weight trend over six weeks, the average daily protein over the last quarter, the streak of days within calorie budget, the chart that shows the last two years of session count by week. A **longitudinal aggregate** is a series of values keyed by time bucket (day, week, month) with statistical rollups (average, range, count, trend slope).

The coach reads longitudinal aggregates to place a week in a longer view ("this week's average is below your three-month average"). They are computed from the daily summaries. The charts on Today read the weight, budget and workout timelines instead.

---

## Data sources

The system ingests health data from four kinds of sources — passive sensors, active capture, manual entry, and derived passes. The pipeline normalizes all of them into the same daily-summary shape.

| Source | Type | Produces |
|---|---|---|
| Smart scale | Passive sensor (via integration) | Weight, body fat percentage, lean mass, water weight, multi-day trend |
| Fitness sessions | Active capture | Completed session record: start, duration, participants, intensity, calories burned, media context |
| Activity tracker | Passive sensor (via integration) | Steps, heart rate, workout activities, calories burned, sleep where supported |
| Food log via Telegram | Manual entry, AI-parsed | Structured food items with name, calories, macros, meal time, color category |
| Food log via web | Typed, spoken, photographed or scanned | Same as Telegram food log |
| Kitchen scale and scanner | Active capture | A weighed food entry; see [Nutrition](../nutrition/README.md) |
| Quick-add from food catalog | Manual entry, recurring item | Food item from a previously logged or seeded entry |
| Manual annotations | Manual entry | Notes, corrections, deletions on existing entries |
| Reconciliation passes | Derived | Adjusted nutrition values reflecting tracking-accuracy estimation, portion correction, phantom calories |
| Coaching history | Derived | Past coaching messages used as memory for future coaching |

An adapter for each source reads its native format and emits a normalized event. A user can have any subset of sources enabled; the pipeline tolerates missing sources and produces partial daily summaries from what it has.

---

## Cross-system relationships

### Fitness

Fitness is a **provider** to the health system. When a fitness session ends, the session record (start time, duration, participants, intensity, media) is written to the session datastore. The health pipeline reads completed sessions and folds them into the daily summary as workout entries. The fitness session itself — heart rate sensors, governance lock, video playback, real-time UI — is the fitness system's responsibility. The health system never sees a session in progress; it sees a session that has been completed and persisted.

The exercise tile and the coach's reaction to a workout both read the same persisted sessions.

### Nutribot (Telegram surface)

Nutribot is the messaging-platform surface for nutrition logging and coaching. It receives a text, voice or photo message, asks the LLM to parse it into structured food items, writes them to the food log at once, and replies with a receipt that offers Undo and Revise. It is also the channel through which the coaching system delivers morning briefs, post-report summaries, weekly digests, and exercise reactions.

Nutribot is a **delivery surface**, not a separate data store. Every food item it captures lands in the same food log the Health app reads. Every coaching message it delivers comes from the same coaching pipeline the dashboard quotes from. Two surfaces, one source of truth.

### Life

Life is the household's goal-and-purpose framework. The health system reads from life:

- **Goals** — active life plan goals are included, read-only, in the `/health/dashboard` answer. The calorie, weight and macro goals that drive the budget belong to Health, in `apps/health/goals.yml`, and are edited in Health settings.
- **Lifelog evidence** — health events (a workout completed, a weight logged, a goal milestone hit) are surfaced into the lifelog timeline so the broader life view includes health context.

The health system does not write back to life. It surfaces life data alongside its own.

### Telegram

Telegram is the **delivery channel** the coaching system uses. The coaching system asks a messaging gateway to send a formatted message to a user's configured conversation; the gateway's choice of platform is configured at the household level. The coaching system itself does not depend on Telegram-specific features — it produces a message and a target conversation, the gateway handles the rest.

### LLM provider

The LLM is a commentary and parsing layer; it never has authority to invent numbers, override facts, or overwrite established data. The coaching system, the food parser, and the on-demand health agent all consume an LLM. The provider, model, and mini-model are configured at the household level and selected per call. The LLM receives a deterministic snapshot of facts and returns prose or structured output. See `coaching-system.md` for the constraints in detail.

---

## Glossary

Definitions of terms used across all four health reference documents. When a deeper doc uses any of these terms, this is where they are defined.

**Adjusted nutrition.** A version of a daily nutrition summary refined by a reconciliation pass. Reflects tracking-accuracy estimation, portion correction, and phantom calories. Coexists with the raw logged nutrition; both are stored.

**Aggregate.** A rollup of underlying records over a time bucket. The two operative forms are **daily aggregate** (one record per user per date) and **longitudinal aggregate** (a series of values keyed by time bucket: day, week, month). Aggregates are deterministic given their inputs and recomputed when inputs change.

**Budget.** The day's calorie range and what is left of it, computed only by `BudgetService`. See [Health](README.md#the-budget-equation--one-server-side-home).

**Coaching message.** A user-facing piece of reflection delivered through a messaging surface. Composed of a deterministic status block plus optional LLM commentary. Persisted as part of the user's coaching history.

**Daily summary.** The canonical record of a user's day: calories, macros, weight, workouts, and any source-specific extras. Output of the data pipeline; an input of the coach and the history views.

**Delivery surface.** A channel through which the coaching system or food log reaches the user. Surfaces are interchangeable from the data layer's perspective — the food log is the same record whether it was created through Telegram or in the Health app.

**Exercise reaction.** A coaching message triggered by the completion of a fitness session, framing how the session affects the day's calorie budget and the week's session count.

**Food catalog.** A per-user collection of frequent or seeded food items, offered as suggestions when adding food. Derived from the user's food log over time.

**Food item.** A single structured entry in the food log: name, calories, macros (protein, carbs, fat) plus other tracked nutrients (fiber, sodium, sugar, cholesterol), meal time, color category, source, and identifying UUID.

**Food log.** The full set of a user's food items, keyed by date. Mutable: items can be added, edited, deleted, and annotated.

**Goal.** A user-declared target. Health owns the budget goals: target weight and date, weekly rate, logging floor, macros and watched nutrients. Broader goals live in the life plan.

**Household.** The unit of configuration and of shared dashboards. Groups users who share a physical environment. Identified by a household ID.

**Longitudinal aggregate.** A series of values keyed by time bucket — daily, weekly, monthly — with statistical rollups (average, range, count, trend slope). Derived from daily summaries. Used for charts and for long-view coaching context.

**Macro.** A macronutrient category: protein, carbs, fat. Tracked per food item and rolled up per daily summary.

**Messaging gateway.** The household-configured adapter that delivers coaching messages and other outbound notifications to the user's chosen messaging platform. The coaching system hands the gateway a message and a target conversation; the gateway handles platform-specific formatting and transport.

**Morning brief.** A coaching message delivered at the start of the day, framing yesterday's totals, the weekly average, and the day ahead.

**Pattern.** A detected trend or break in recent daily summaries (`missed_logging`, `energy_surplus`, `over_plan`, `protein_short`, `on_track`) that the coach can reference in commentary. At most one pattern is selected per snapshot.

**Post-report summary.** A coaching message delivered after the user's last food log of the day, summarizing the day's totals against goals and noting notable items.

**Quiet hours.** A configured time window (`post_meal.quiet_hours`) in which the coaching note after a meal is dropped, not held for later. The scheduled briefs and on-demand requests ignore it.

**Reconciliation.** The process of revising a previously computed daily summary in light of a more accurate signal arriving later — a scale reading that suggests yesterday's logged calories were under-counted, a corrected food item, a deleted entry. Produces an adjusted version while preserving the raw original.

**Session.** A completed fitness session record: start, end, duration, participants, intensity profile, calories burned, media context. Owned by the fitness system; consumed by the health system.

**Snapshot.** The compact, structured object the coaching system hands to the LLM. Contains the deterministic facts the LLM is allowed to comment on (today's totals, recent days, weight trend, recent coaching). The LLM may rephrase but may not invent or contradict the snapshot.

**Source freshness.** The age of the most recent data point from each source. Part of the `/health/dashboard` answer (`recency`).

**Status block.** The deterministic, factual layer of a coaching message. Numbers and goal-relative framing computed from the daily summary. The LLM may not rewrite the status block — its commentary is appended below.

**Tiered history.** A composite read of the longitudinal aggregate that mixes time grains — recent days at daily grain, the surrounding months at weekly grain, the prior years at monthly grain — into a single time series suitable for a chart that spans from days to years.

**User.** The unit of health data ownership. Identified by a stable username. Belongs to exactly one household.

**Weekly digest.** A coaching message delivered at the end of the week, comparing the week's averages to the long-term averages and to the previous week.

---

## Where it lives

### Backend

- `__app_modules/wellness/health/server/domain/health/` — health domain entities and pure aggregation logic.
- `__app_modules/wellness/health/server/domain/nutrition/` — nutrition domain entities, schemas, and food log services.
- `__app_modules/wellness/health/server/application/health/` — health aggregation use case, dashboard composition, food catalog, longitudinal aggregation, reconciliation.
- `__app_modules/wellness/health/server/application/coaching/` — coaching orchestration, message builder, pattern detection, snapshots, commentary service.
- `__app_modules/wellness/health/server/application/agents/health-coach/` — on-demand AI health coach.
- `__app_modules/wellness/nutribot/server/application/` — Telegram nutrition surface (container, handlers, jobs, use cases).
- `__app_modules/wellness/health/server/adapters/persistence/yaml/` — YAML datastores for health, nutrition, food catalog, coaching history.
- `__app_modules/wellness/health/server/adapters/health/` — adapters for external health data sources.

### API

- `/api/v1/health/*` — daily summaries, longitudinal aggregates, dashboard, weight, workouts, fitness, nutrition, coaching, status, food catalog.
- `/api/v1/health-dashboard/*` — the coach's stored dashboard documents, by date.

### Frontend

- `__app_modules/wellness/health/browser/`: app entry (`HealthApp.jsx`), today log, dashboard, history and medical views.

### Configuration and data

- `data/household/integrations.yml` — household-level provider selection (AI, messaging, finance, gallery).
- `data/users/{username}/apps/health/goals.yml` — the budget goals.
- `data/users/{username}/health/dashboard.yml` — the person's Health layout.
- `data/users/{username}/lifelog/` — daily summaries (`health.yml`), weight, workouts and `nutrition/`.
- `data/users/{username}/health_coaching.yml` — coaching history.
