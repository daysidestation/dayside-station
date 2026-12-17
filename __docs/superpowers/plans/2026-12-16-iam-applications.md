# Application boundaries Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Enforce real resource ownership on personal, shared and hosted workflows.

**Architecture:** Use the first two plans behind public entry points. Each task adds a working path to the isolated installation. Keep production on its verified paths until plan 4.

**Tech Stack:** Node.js ESM, Vitest, Express, React and Android Java where applicable.

**Spec:** [Household IAM](../specs/2026-12-16-household-iam-design.md) · [Execution order and ticket map](2026-12-16-iam-index.md)

## Global Constraints

- One installation hosts exactly one primary household and zero or more independent secondary households.
- The primary household sponsors system services and supplies named installation administrators.
- Its family roster stays meaningful even if it sponsors a hundred independent users.
- A one-person household needs no devices.
- Wi-Fi and billing confer no membership or data access.
- Ordinary shared screens must work without interactive adult sign-in.
- Preserve existing sign-ins where ownership is provable.
- Preserve a one-change rollback without a process restart.

Use Dayside names for new interfaces. Enforce ownership on the server under both policy versions. Use synthetic data for tests and redact evidence. Keep provider secrets out of logs and fixtures.

## Review Focus

- A browser deep link cannot bypass a denial.
- A shared bot cannot select another person by alias.
- A second user on one browser sees no prior cache.
- A visiting player earns personal credit without joining a roster.
- A revoked media share stops subsequent range requests.

---

### Task 3.1 — Protect browser entry and APIs

**ClickUp** B1 B2b

**Files**

- Modify `frontend/src/main.jsx`
- Modify `frontend/src/modules/Auth/AuthGate.jsx`
- Modify `__backend/src/4_api/middleware/liveBrowserAccess.mjs`
- Modify `__backend/src/4_api/middleware/sensitiveBrowserAccess.mjs`
- Modify `__app_modules/money/finance/server/api/finance.mjs`
- Modify `__app_modules/household/auto/server/api/automotive.mjs`
- Modify `__backend/src/3_applications/auth/ActionCatalog.mjs`
- Modify `__backend/src/5_composition/access/browserSurfaceInventory.mjs`
- Test `tests/isolated/api/access/iamApplications1.test.mjs`

**Interfaces**

- Consumes `runAuthorized, authenticate and captureRelease`
- Produces `browserAccess(actor,scope) → {apps,stepUpApps,revision}`

- [ ] **1. Write the failing test** named `Protect browser entry and APIs` using the cases in step 3. Assert the observed results and side effects.

```js
expect([mounted,foreignReads,revokedWrites]).toEqual([false,0,0])
```

- [ ] **2. Confirm the failure** with `npm run test:file -- tests/isolated/api/access/iamApplications1.test.mjs`. Expect the missing contract or failed assertion above.
- [ ] **3. Implement the contract** through `frontend/src/main.jsx` and the listed collaborators. Classify each shipped path including aliases, setup, invitation, development and catch-all paths. Test direct entry and API separately. Require fresh proof where registered. Exercise permitted finance reads and restricted edits with actor-specific data. Restrict setup to unclaimed installations.
- [ ] **4. Verify** with `npm run test:file -- tests/isolated/api/access/iamApplications1.test.mjs`. Expect all cases to pass with no skipped checks.
- [ ] **5. Commit** the task in a clean worktree.

```bash
files=(frontend/src/main.jsx frontend/src/modules/Auth/AuthGate.jsx __backend/src/4_api/middleware/liveBrowserAccess.mjs __backend/src/4_api/middleware/sensitiveBrowserAccess.mjs __app_modules/money/finance/server/api/finance.mjs __app_modules/household/auto/server/api/automotive.mjs __backend/src/3_applications/auth/ActionCatalog.mjs __backend/src/5_composition/access/browserSurfaceInventory.mjs tests/isolated/api/access/iamApplications1.test.mjs)
git add -- "${files[@]}" && git commit -m "iam: protect browser entry and apis" -- "${files[@]}"
```

### Task 3.2 — Partition personal applications

**ClickUp** B2a

**Files**

- Modify `__app_modules/wellness/health/server/api/routers/health.mjs`
- Modify `__app_modules/wellness/health/server/api/routers/nutrition.mjs`
- Modify `__app_modules/personal/life/server/api/life.mjs`
- Modify `__app_modules/personal/journalist/server/api/journalist.mjs`
- Modify `__app_modules/personal/triage/server/api/triageRouter.mjs`
- Modify `__app_modules/media/feed/server/api/feed.mjs`
- Modify `__backend/src/1_adapters/auth/ScopedPersonData.mjs`
- Test `tests/isolated/api/access/iamApplications2.test.mjs`

**Interfaces**

- Consumes `resolveScope, homeOf and runAuthorized`
- Produces `personalStore({homeId,personId},operation) → scoped repository`

- [ ] **1. Write the failing test** named `Partition personal applications` using the cases in step 3. Assert the observed results and side effects.

```js
expect([foreignRows,unapprovedGuardianRows,priorCacheRows]).toEqual([0,0,0])
```

- [ ] **2. Confirm the failure** with `npm run test:file -- tests/isolated/api/access/iamApplications2.test.mjs`. Expect the missing contract or failed assertion above.
- [ ] **3. Implement the contract** through `__app_modules/wellness/health/server/api/routers/health.mjs` and the listed collaborators. Use two equal aliases with distinct records. Bind writes and delegated reads to server-resolved subjects. Repeat per listed router including attachments, exports, background requests and account changes. Require explicit guardian history grants. Confirm owner-only reads and cache eviction.
- [ ] **4. Verify** with `npm run test:file -- tests/isolated/api/access/iamApplications2.test.mjs`. Expect all cases to pass with no skipped checks.
- [ ] **5. Commit** the task in a clean worktree.

```bash
files=(__app_modules/wellness/health/server/api/routers/health.mjs __app_modules/wellness/health/server/api/routers/nutrition.mjs __app_modules/personal/life/server/api/life.mjs __app_modules/personal/journalist/server/api/journalist.mjs __app_modules/personal/triage/server/api/triageRouter.mjs __app_modules/media/feed/server/api/feed.mjs __backend/src/1_adapters/auth/ScopedPersonData.mjs tests/isolated/api/access/iamApplications2.test.mjs)
git add -- "${files[@]}" && git commit -m "iam: partition personal applications" -- "${files[@]}"
```

### Task 3.3 — Route sponsored Telegram meals

**ClickUp** S2 S2a

**Files**

- Modify `__backend/src/1_adapters/telegram/createBotWebhookHandler.mjs`
- Modify `__backend/src/1_adapters/messaging/TelegramIdentityAdapter.mjs`
- Modify `__app_modules/wellness/nutribot/server/composition/nutribotApi.mjs`
- Modify `__app_modules/wellness/nutribot/server/adapters/TelegramNutribotIdentity.mjs`
- Test `tests/isolated/api/access/iamApplications3.test.mjs`

**Interfaces**

- Consumes `credentialFor, provision and personalStore`
- Produces `resolveConversation({botId,senderId,conversationId}) → {homeId,personId} or refusal`

- [ ] **1. Write the failing test** named `Route sponsored Telegram meals` using the cases in step 3. Assert the observed results and side effects.

```js
expect([mealOwner,sponsorRows,unlinkedProviderCalls,replayWrites]).toEqual(["friend",0,0,0])
```

- [ ] **2. Confirm the failure** with `npm run test:file -- tests/isolated/api/access/iamApplications3.test.mjs`. Expect the missing contract or failed assertion above.
- [ ] **3. Implement the contract** through `__backend/src/1_adapters/telegram/createBotWebhookHandler.mjs` and the listed collaborators. Authenticate transport, bot, sender and conversation independently. Use a one-person secondary with only Telegram and an entitled fake AI provider. Test duplicate messages, changed bot, wrong chat and disabled sponsorship. Record usage separately from meal content.
- [ ] **4. Verify** with `npm run test:file -- tests/isolated/api/access/iamApplications3.test.mjs`. Expect all cases to pass with no skipped checks.
- [ ] **5. Commit** the task in a clean worktree.

```bash
files=(__backend/src/1_adapters/telegram/createBotWebhookHandler.mjs __backend/src/1_adapters/messaging/TelegramIdentityAdapter.mjs __app_modules/wellness/nutribot/server/composition/nutribotApi.mjs __app_modules/wellness/nutribot/server/adapters/TelegramNutribotIdentity.mjs tests/isolated/api/access/iamApplications3.test.mjs)
git add -- "${files[@]}" && git commit -m "iam: route sponsored telegram meals" -- "${files[@]}"
```

### Task 3.4 — Separate rooms and private controls

**ClickUp** B2c B3

**Files**

- Modify `__backend/src/4_api/middleware/screenIdentityResolver.mjs`
- Modify `__app_modules/household/home/server/api/home-dashboard.mjs`
- Modify `__app_modules/household/home/server/api/homeAutomation.mjs`
- Modify `__app_modules/household/camera/server/api/camera.mjs`
- Modify `__capabilities/screen-host/server/application/ScreensQueryService.mjs`
- Modify `__app_modules/learning/piano/server/api/piano.mjs`
- Test `tests/isolated/api/access/iamApplications4.test.mjs`

**Interfaces**

- Consumes `runAuthorized and enrolled station identity from plan 4 task 1`
- Produces `roomView({stationId,householdId,appId}) → allowed projection`

- [ ] **1. Write the failing test** named `Separate rooms and private controls` using the cases in step 3. Assert the observed results and side effects.

```js
expect([unpaired.privateRows,embeddedAdminReads,foreignActuations]).toEqual([0,0,0])
```

- [ ] **2. Confirm the failure** with `npm run test:file -- tests/isolated/api/access/iamApplications4.test.mjs`. Expect the missing contract or failed assertion above.
- [ ] **3. Implement the contract** through `__backend/src/4_api/middleware/screenIdentityResolver.mjs` and the listed collaborators. Test every screen-app registration with a real embedded request and an unauthorized sibling. Limit unidentified screens to public pairing. Refuse raw camera and home control without grants. Preserve piano settings, quiet hours and idle refresh for the enrolled station without administrative credentials.
- [ ] **4. Verify** with `npm run test:file -- tests/isolated/api/access/iamApplications4.test.mjs`. Expect all cases to pass with no skipped checks.
- [ ] **5. Commit** the task in a clean worktree.

```bash
files=(__backend/src/4_api/middleware/screenIdentityResolver.mjs __app_modules/household/home/server/api/home-dashboard.mjs __app_modules/household/home/server/api/homeAutomation.mjs __app_modules/household/camera/server/api/camera.mjs __capabilities/screen-host/server/application/ScreensQueryService.mjs __app_modules/learning/piano/server/api/piano.mjs tests/isolated/api/access/iamApplications4.test.mjs)
git add -- "${files[@]}" && git commit -m "iam: separate rooms and private controls" -- "${files[@]}"
```

### Task 3.5 — Keep shared activities and personal credit separate

**ClickUp** K1 K2 K3 K4

**Files**

- Modify `__capabilities/household-identity/server/application/PeopleDirectory.mjs`
- Create `__capabilities/household-identity/server/application/ActivitySeats.mjs`
- Modify `__capabilities/household-identity/server/public.mjs`
- Modify `__app_modules/learning/piano/server/api/piano.mjs`
- Modify `__app_modules/learning/school/server/api/school.mjs`
- Modify `__app_modules/wellness/fitness/server/api/fitness.mjs`
- Test `tests/isolated/api/access/iamApplications5.test.mjs`

**Interfaces**

- Consumes `participationFor and roomView`
- Produces `recordActivity({hostId,activityId,seatId,participantId,eventId}) → {groupReceipt,personalReceipt?}`

- [ ] **1. Write the failing test** named `Keep shared activities and personal credit separate` using the cases in step 3. Assert the observed results and side effects.

```js
expect([hostMembersAdded,groupEvents,visitorCredits,guestCredits]).toEqual([0,1,1,0])
```

- [ ] **2. Confirm the failure** with `npm run test:file -- tests/isolated/api/access/iamApplications5.test.mjs`. Expect the missing contract or failed assertion above.
- [ ] **3. Implement the contract** through `__capabilities/household-identity/server/application/PeopleDirectory.mjs` and the listed collaborators. Use idempotent linked records. Simulate interrupted second write and retry. A card attributes ordinary participation only. Verify guest exercises and piano play, separate HR display from eligible rewards, preserve previous history on revocation and reject reuse of an old seat.
- [ ] **4. Verify** with `npm run test:file -- tests/isolated/api/access/iamApplications5.test.mjs`. Expect all cases to pass with no skipped checks.
- [ ] **5. Commit** the task in a clean worktree.

```bash
files=(__capabilities/household-identity/server/application/PeopleDirectory.mjs __capabilities/household-identity/server/application/ActivitySeats.mjs __capabilities/household-identity/server/public.mjs __app_modules/learning/piano/server/api/piano.mjs __app_modules/learning/school/server/api/school.mjs __app_modules/wellness/fitness/server/api/fitness.mjs tests/isolated/api/access/iamApplications5.test.mjs)
git add -- "${files[@]}" && git commit -m "iam: keep shared activities and personal credit separate" -- "${files[@]}"
```

### Task 3.6 — Authorize shared media delivery

**ClickUp** B2d B4 P3

**Files**

- Modify `__app_modules/media/media/server/api/media.mjs`
- Modify `__backend/src/4_api/v1/routers/proxy.mjs`
- Create `__app_modules/media/media/server/application/PlaybackAudiencePolicy.mjs`
- Modify `__backend/src/app.mjs`
- Test `tests/isolated/api/access/iamApplications6.test.mjs`

**Interfaces**

- Consumes `runAuthorized, participationFor and evaluator.check(input)`
- Produces `authorizePlayback({actor,itemId,audience,operation}) → scoped delivery grant or refusal`

- [ ] **1. Write the failing test** named `Authorize shared media delivery` using the cases in step 3. Assert the observed results and side effects.

```js
expect([sharedPlay.ok,libraryAdmin.ok,otherHistory.length,revokedBytes]).toEqual([true,false,0,0])
```

- [ ] **2. Confirm the failure** with `npm run test:file -- tests/isolated/api/access/iamApplications6.test.mjs`. Expect the missing contract or failed assertion above.
- [ ] **3. Implement the contract** through `__app_modules/media/media/server/api/media.mjs` and the listed collaborators. Bind grants to current audience, owner, item and expiry. Recheck cast, resume, queue changes, proxy byte ranges, audio and subtitle requests. Test content checks independently of State Gates and keep watchlists and progress under their respective owners.
- [ ] **4. Verify** with `npm run test:file -- tests/isolated/api/access/iamApplications6.test.mjs`. Expect all cases to pass with no skipped checks.
- [ ] **5. Commit** the task in a clean worktree.

```bash
files=(__app_modules/media/media/server/api/media.mjs __backend/src/4_api/v1/routers/proxy.mjs __app_modules/media/media/server/application/PlaybackAudiencePolicy.mjs __backend/src/app.mjs tests/isolated/api/access/iamApplications6.test.mjs)
git add -- "${files[@]}" && git commit -m "iam: authorize shared media delivery" -- "${files[@]}"
```
