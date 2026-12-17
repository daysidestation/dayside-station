# Authorization and delegation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make IAM, State Gates and content policy independent contributors to one enforceable decision.

**Architecture:** Build on plan 1. IAM evaluates permissions while authorization resolves registered operations and controls the effect. The composition root supplies evaluator ports.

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

- Conflicting groups deny at equal priority.
- Only explicit delegates can configure integrations.
- Expired approval cannot write.
- Missing required evaluator holds the effect.
- A support requester cannot approve their own access.

---

### Task 2.1 — Resolve grants by tier

**ClickUp** F3 P1

**Files**

- Modify `__backend/src/2_domains/access/services/AccessPolicy.mjs`
- Modify `__backend/src/2_domains/access/services/PolicyBindingResolver.mjs`
- Create `__capabilities/iam/server/domain/resolveGrants.mjs`
- Modify `__capabilities/iam/server/public.mjs`
- Modify `__backend/src/1_adapters/auth/YamlAccessPolicyStore.mjs`
- Test `tests/isolated/api/access/iamDecisions1.test.mjs`

**Interfaces**

- Consumes `verified actor, scope, current versioned policy`
- Produces `resolveGrants(ctx,action,resource,policy) → {effect,reason,revision,sources}`

- [ ] **1. Write the failing test** named `Resolve grants by tier` using the cases in step 3. Assert the observed results and side effects.

```js
expect([equalTier,individual,mandatory,noMatch]).toEqual(["deny","allow","deny","deny"])
```

- [ ] **2. Confirm the failure** with `npm run test:file -- tests/isolated/api/access/iamDecisions1.test.mjs`. Expect the missing contract or failed assertion above.
- [ ] **3. Implement the contract** through `__backend/src/2_domains/access/services/AccessPolicy.mjs` and the listed collaborators. Check system and household mandatory limits before individual, group and role tiers. Stop at first matching tier. Deny ties. Validate age, role, resource and authority separately. Preserve explicit denies on import as mandatory until deliberately reclassified.
- [ ] **4. Verify** with `npm run test:file -- tests/isolated/api/access/iamDecisions1.test.mjs`. Expect all cases to pass with no skipped checks.
- [ ] **5. Commit** the task in a clean worktree.

```bash
files=(__backend/src/2_domains/access/services/AccessPolicy.mjs __backend/src/2_domains/access/services/PolicyBindingResolver.mjs __capabilities/iam/server/domain/resolveGrants.mjs __capabilities/iam/server/public.mjs __backend/src/1_adapters/auth/YamlAccessPolicyStore.mjs tests/isolated/api/access/iamDecisions1.test.mjs)
git add -- "${files[@]}" && git commit -m "iam: resolve grants by tier" -- "${files[@]}"
```

### Task 2.2 — Constrain delegated administration

**ClickUp** B6

**Files**

- Create `__capabilities/household-identity/server/application/HouseholdDelegation.mjs`
- Modify `__capabilities/household-identity/server/public.mjs`
- Create `__capabilities/iam/server/application/Provisioning.mjs`
- Modify `__capabilities/iam/server/public.mjs`
- Modify `__backend/src/3_applications/auth/MembershipDirectory.mjs`
- Modify `__backend/src/2_domains/access/services/OwnerSuccession.mjs`
- Test `tests/isolated/api/access/iamDecisions2.test.mjs`

**Interfaces**

- Consumes `resolveGrants and registry revisions`
- Produces `provision(actor,householdId,service,mode,revision) → nextRevision; participationFor(personId,hostId,action,now) → grant or null`

- [ ] **1. Write the failing test** named `Constrain delegated administration` using the cases in step 3. Assert the observed results and side effects.

```js
expect([selfPromotion.ok,secondary.systemAccess,ownSetup.ok,hostRosterAdded]).toEqual([false,false,true,false])
```

- [ ] **2. Confirm the failure** with `npm run test:file -- tests/isolated/api/access/iamDecisions2.test.mjs`. Expect the missing contract or failed assertion above.
- [ ] **3. Implement the contract** through `__capabilities/household-identity/server/application/HouseholdDelegation.mjs` and the listed collaborators. Implement the approved launch-role table. Permit disabled, shared or own integration modes within the installation ceiling. Separate resource use, curation and configuration. A share names recipient, host, action, resource and expiry. Test ordinary primary members, one-person households, unsupported services and a removed participant.
- [ ] **4. Verify** with `npm run test:file -- tests/isolated/api/access/iamDecisions2.test.mjs`. Expect all cases to pass with no skipped checks.
- [ ] **5. Commit** the task in a clean worktree.

```bash
files=(__capabilities/household-identity/server/application/HouseholdDelegation.mjs __capabilities/household-identity/server/public.mjs __capabilities/iam/server/application/Provisioning.mjs __capabilities/iam/server/public.mjs __backend/src/3_applications/auth/MembershipDirectory.mjs __backend/src/2_domains/access/services/OwnerSuccession.mjs tests/isolated/api/access/iamDecisions2.test.mjs)
git add -- "${files[@]}" && git commit -m "iam: constrain delegated administration" -- "${files[@]}"
```

### Task 2.3 — Coordinate server decisions

**ClickUp** F5

**Files**

- Create `__capabilities/authorization/server/application/authorize.mjs`
- Create `__capabilities/authorization/server/public.mjs`
- Create `__capabilities/authorization/server/composition.mjs`
- Modify `__backend/src/3_applications/auth/AccessService.mjs`
- Modify `__backend/src/3_applications/auth/ActionCatalog.mjs`
- Modify `__backend/src/4_api/middleware/accessGuard.mjs`
- Modify `__backend/src/5_composition/access/foundation.mjs`
- Modify `tools/scripts/owner-entry-policy.mjs`
- Modify `__backend/src/app.mjs`
- Test `tests/isolated/api/access/iamDecisions3.test.mjs`

**Interfaces**

- Consumes `authenticate, resolveScope, resolveGrants and registered evaluator.check(input)`
- Produces `runAuthorized({actor,operation,resourceId,proof},effect) → {effect,reason,result?}; evaluator.check(input) → {effect,reason,validUntil?}`

- [ ] **1. Write the failing test** named `Coordinate server decisions` using the cases in step 3. Assert the observed results and side effects.

```js
expect([missing.effect,challenge.effect,denied.effect,writeCount]).toEqual(["unavailable","challenge","deny",0])
```

- [ ] **2. Confirm the failure** with `npm run test:file -- tests/isolated/api/access/iamDecisions3.test.mjs`. Expect the missing contract or failed assertion above.
- [ ] **3. Implement the contract** through `__capabilities/authorization/server/application/authorize.mjs` and the listed collaborators. Look up the registered resource loader, projection or effect target and required checks on the server. Explicit public operations require a registry entry. Never trust caller-provided check lists. Evaluate mandatory and IAM rules first. Denial outranks challenge. A required check that fails cannot grant access. Recheck freshness and revocation before invoking the effect once. Keep legacy AccessService contracts through an adapter.
- [ ] **4. Verify** with `npm run test:file -- tests/isolated/api/access/iamDecisions3.test.mjs`. Expect all cases to pass with no skipped checks.
- [ ] **5. Commit** the task in a clean worktree.

```bash
files=(__capabilities/authorization/server/application/authorize.mjs __capabilities/authorization/server/public.mjs __capabilities/authorization/server/composition.mjs __backend/src/3_applications/auth/AccessService.mjs __backend/src/3_applications/auth/ActionCatalog.mjs __backend/src/4_api/middleware/accessGuard.mjs __backend/src/5_composition/access/foundation.mjs tools/scripts/owner-entry-policy.mjs __backend/src/app.mjs tests/isolated/api/access/iamDecisions3.test.mjs)
git add -- "${files[@]}" && git commit -m "iam: coordinate server decisions" -- "${files[@]}"
```

### Task 2.4 — Issue temporary exceptions

**ClickUp** P2 K5 K6

**Files**

- Modify `__capabilities/state-gates/server/composition.mjs`
- Modify `__capabilities/state-gates/server/application/StateGatesContainer.mjs`
- Modify `__backend/src/5_composition/modules/stateGates.mjs`
- Modify `__app_modules/games/arcade/server/adapters/BiometricArcadeGameAuthorization.mjs`
- Create `__capabilities/state-gates/server/application/GateExceptions.mjs`
- Modify `__backend/src/app.mjs`
- Test `tests/isolated/api/access/iamDecisions4.test.mjs`

**Interfaces**

- Consumes `runAuthorized and evaluator.check(input)`
- Produces `issueException({dependentId,hostId,gateId,action,issuer,reason,expiresAt}) → exceptionId`

- [ ] **1. Write the failing test** named `Issue temporary exceptions` using the cases in step 3. Assert the observed results and side effects.

```js
expect([expiredWrites,wrongPlayerWrites,missingHostApprovalWrites,approvedWrites]).toEqual([0,0,0,1])
```

- [ ] **2. Confirm the failure** with `npm run test:file -- tests/isolated/api/access/iamDecisions4.test.mjs`. Expect the missing contract or failed assertion above.
- [ ] **3. Implement the contract** through `__capabilities/state-gates/server/composition.mjs` and the listed collaborators. Use fake time and reader. Bind one verified match to one pending operation. Require authority for each applicable home and host gate. Test replay, revocation and expiry at the boundary. Never substitute approver for player. Log issue, use, revoke and expire. Keep meal tracking operational with State Gates absent.
- [ ] **4. Verify** with `npm run test:file -- tests/isolated/api/access/iamDecisions4.test.mjs`. Expect all cases to pass with no skipped checks.
- [ ] **5. Commit** the task in a clean worktree.

```bash
files=(__capabilities/state-gates/server/composition.mjs __capabilities/state-gates/server/application/StateGatesContainer.mjs __backend/src/5_composition/modules/stateGates.mjs __app_modules/games/arcade/server/adapters/BiometricArcadeGameAuthorization.mjs __capabilities/state-gates/server/application/GateExceptions.mjs __backend/src/app.mjs tests/isolated/api/access/iamDecisions4.test.mjs)
git add -- "${files[@]}" && git commit -m "iam: issue temporary exceptions" -- "${files[@]}"
```

### Task 2.5 — Audit and bound support

**ClickUp** B6

**Files**

- Create `__capabilities/authorization/server/application/SupportSessions.mjs`
- Create `__capabilities/authorization/server/adapters/AccessAudit.mjs`
- Modify `__capabilities/authorization/server/public.mjs`
- Modify `__capabilities/authorization/server/application/authorize.mjs`
- Modify `__backend/src/4_api/v1/routers/operator.mjs`
- Test `tests/isolated/api/access/iamDecisions5.test.mjs`

**Interfaces**

- Consumes `requireRecentProof and runAuthorized`
- Produces `startSupport({requester,approver,subject,actions,reason,expiresAt}) → supportId; audit(event) → receipt`

- [ ] **1. Write the failing test** named `Audit and bound support` using the cases in step 3. Assert the observed results and side effects.

```js
expect([self.ok,expired.ok,event.realActor,event.effectiveActor]).toEqual([false,false,"operator","subject"]); expect(serialized).not.toContain(secret)
```

- [ ] **2. Confirm the failure** with `npm run test:file -- tests/isolated/api/access/iamDecisions5.test.mjs`. Expect the missing contract or failed assertion above.
- [ ] **3. Implement the contract** through `__capabilities/authorization/server/application/SupportSessions.mjs` and the listed collaborators. Require independent approval from the affected adult or authorized representative. Bind support to one household and explicit operations for at most 15 minutes. Record revisions, reason and both actors. Block privileged effects if audit persistence fails. Exclude private payloads, credentials and tokens. Provide a restricted stale-grant report.
- [ ] **4. Verify** with `npm run test:file -- tests/isolated/api/access/iamDecisions5.test.mjs`. Expect all cases to pass with no skipped checks.
- [ ] **5. Commit** the task in a clean worktree.

```bash
files=(__capabilities/authorization/server/application/SupportSessions.mjs __capabilities/authorization/server/adapters/AccessAudit.mjs __capabilities/authorization/server/public.mjs __capabilities/authorization/server/application/authorize.mjs __backend/src/4_api/v1/routers/operator.mjs tests/isolated/api/access/iamDecisions5.test.mjs)
git add -- "${files[@]}" && git commit -m "iam: audit and bound support" -- "${files[@]}"
```

### Task 2.6 — Preview and publish policy

**ClickUp** P4 B6

**Files**

- Create `__capabilities/iam/server/api/administration.mjs`
- Modify `__capabilities/iam/server/composition.mjs`
- Modify `frontend/src/Apps/AdminApp.jsx`
- Modify `frontend/src/modules/Admin/AdminNav.jsx`
- Create `frontend/src/modules/Admin/Household/AccessSettings.jsx`
- Modify `__backend/src/app.mjs`
- Test `tests/isolated/api/access/iamDecisions6.test.mjs`

**Interfaces**

- Consumes `resolveGrants, provision, audit and runAuthorized`
- Produces `preview(actor,candidate,revision) → {diff,digest}; activate(actor,digest,revision) → revision`

- [ ] **1. Write the failing test** named `Preview and publish policy` using the cases in step 3. Assert the observed results and side effects.

```js
expect([previewWrites,foreign.status,stale.status,commits]).toEqual([0,403,409,1])
```

- [ ] **2. Confirm the failure** with `npm run test:file -- tests/isolated/api/access/iamDecisions6.test.mjs`. Expect the missing contract or failed assertion above.
- [ ] **3. Implement the contract** through `__capabilities/iam/server/api/administration.mjs` and the listed collaborators. Mount household-scoped policy preview and activation through the public IAM entry. Render effective permissions, grant sources, personal exceptions, delegated services and audit history. Hide disabled capabilities. Recheck authorization and revision at commit. Test direct calls and UI navigation for primary and secondary admins.
- [ ] **4. Verify** with `npm run test:file -- tests/isolated/api/access/iamDecisions6.test.mjs`. Expect all cases to pass with no skipped checks.
- [ ] **5. Commit** the task in a clean worktree.

```bash
files=(__capabilities/iam/server/api/administration.mjs __capabilities/iam/server/composition.mjs frontend/src/Apps/AdminApp.jsx frontend/src/modules/Admin/AdminNav.jsx frontend/src/modules/Admin/Household/AccessSettings.jsx __backend/src/app.mjs tests/isolated/api/access/iamDecisions6.test.mjs)
git add -- "${files[@]}" && git commit -m "iam: preview and publish policy" -- "${files[@]}"
```
