# Household identity and authentication Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Establish one home household per person and authenticate every caller without implicit credential borrowing.

**Architecture:** Expand household-identity and move authentication into IAM behind reviewed public entries. Keep the current provider adapters in infrastructure and route legacy imports through compatibility exports during migration.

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

- Overlapping aliases cannot merge people.
- An unknown household never selects the primary.
- A missing personal token stops the provider request.
- Replaying an invitation cannot create another account.
- Recovery of a sole owner invalidates the old proof.

---

### Task 1.1 — Inventory the release

**ClickUp** F0

**Files**

- Modify `__backend/src/5_composition/access/inventory.mjs`
- Modify `__backend/src/5_composition/access/surfaceCatalog.mjs`
- Modify `tools/cli/identity-access.cli.mjs`
- Create `__backend/src/5_composition/access/releaseInventory.mjs`
- Test `tests/isolated/api/access/iamIdentity1.test.mjs`

**Interfaces**

- Consumes `installed inventory.report({since,until}) and mounted declarations`
- Produces `captureRelease({build,mounted,registrations,opaque}) → {build,missing,duplicates,opaque,ready}`

- [ ] **1. Write the failing test** named `Inventory the release` using the cases in step 3. Assert the observed results and side effects.

```js
expect([report.ready,report.duplicates.length,report.opaque.length]).toEqual([false,1,1])
```

- [ ] **2. Confirm the failure** with `npm run test:file -- tests/isolated/api/access/iamIdentity1.test.mjs`. Expect the missing contract or failed assertion above.
- [ ] **3. Implement the contract** through `__backend/src/5_composition/access/inventory.mjs` and the listed collaborators. Capture a duplicate operation and an unreadable reader independently. Compare installed HTTP, SPA, CLI, jobs, WS and MQTT to the catalog. Persist only redacted selectors and the build digest. Unknown or missing owners block release.
- [ ] **4. Verify** with `npm run test:file -- tests/isolated/api/access/iamIdentity1.test.mjs`. Expect all cases to pass with no skipped checks.
- [ ] **5. Commit** the task in a clean worktree.

```bash
files=(__backend/src/5_composition/access/inventory.mjs __backend/src/5_composition/access/surfaceCatalog.mjs tools/cli/identity-access.cli.mjs __backend/src/5_composition/access/releaseInventory.mjs tests/isolated/api/access/iamIdentity1.test.mjs)
git add -- "${files[@]}" && git commit -m "iam: inventory the release" -- "${files[@]}"
```

### Task 1.2 — Register homes and import people

**ClickUp** F1

**Files**

- Modify `__capabilities/household-identity/server/public.mjs`
- Create `__capabilities/household-identity/server/application/HomeRegistry.mjs`
- Create `__capabilities/household-identity/server/adapters/YamlHomeRegistry.mjs`
- Modify `__backend/src/3_applications/auth/LegacyIdentityImport.mjs`
- Modify `__backend/src/5_composition/access/memberships.mjs`
- Modify `__backend/src/1_adapters/auth/DataServiceAuthAccountRepository.mjs`
- Test `tests/isolated/api/access/iamIdentity2.test.mjs`

**Interfaces**

- Consumes `legacy profile, roster, account/login then legacy auth/login`
- Produces `previewHomes(source) → {digest,homes,conflicts}; commitHomes(digest) → {revision}; homeOf(personId) → householdId`

- [ ] **1. Write the failing test** named `Register homes and import people` using the cases in step 3. Assert the observed results and side effects.

```js
expect([preview.conflicts.length,writes]).toEqual([1,0]); expect(new Set(imported.personIds).size).toBe(2)
```

- [ ] **2. Confirm the failure** with `npm run test:file -- tests/isolated/api/access/iamIdentity2.test.mjs`. Expect the missing contract or failed assertion above.
- [ ] **3. Implement the contract** through `__capabilities/household-identity/server/public.mjs` and the listed collaborators. Require one primary and one home per immutable person. Hold an ambiguous link even when aliases match. After operator relinking, import two distinct people on revision check. Reject stale snapshots and duplicate primary records. Allow a secondary household with one person and no devices.
- [ ] **4. Verify** with `npm run test:file -- tests/isolated/api/access/iamIdentity2.test.mjs`. Expect all cases to pass with no skipped checks.
- [ ] **5. Commit** the task in a clean worktree.

```bash
files=(__capabilities/household-identity/server/public.mjs __capabilities/household-identity/server/application/HomeRegistry.mjs __capabilities/household-identity/server/adapters/YamlHomeRegistry.mjs __backend/src/3_applications/auth/LegacyIdentityImport.mjs __backend/src/5_composition/access/memberships.mjs __backend/src/1_adapters/auth/DataServiceAuthAccountRepository.mjs tests/isolated/api/access/iamIdentity2.test.mjs)
git add -- "${files[@]}" && git commit -m "iam: register homes and import people" -- "${files[@]}"
```

### Task 1.3 — Bind requests and storage

**ClickUp** F2

**Files**

- Modify `__backend/src/4_api/middleware/householdResolver.mjs`
- Modify `__backend/src/2_domains/access/services/HouseholdResolution.mjs`
- Modify `__backend/src/1_adapters/auth/ScopedPersonData.mjs`
- Modify `__backend/src/5_composition/access/scopedAuth.mjs`
- Test `tests/isolated/api/access/iamIdentity3.test.mjs`

**Interfaces**

- Consumes `homeOf(personId), verified session and configured origin bindings`
- Produces `resolveScope({origin,actorId,resource}) → {homeId,actingId,ownerId,personId}`

- [ ] **1. Write the failing test** named `Bind requests and storage` using the cases in step 3. Assert the observed results and side effects.

```js
expect([unknown.status,foreign.status,privateReads]).toEqual([404,404,0])
```

- [ ] **2. Confirm the failure** with `npm run test:file -- tests/isolated/api/access/iamIdentity3.test.mjs`. Expect the missing contract or failed assertion above.
- [ ] **3. Implement the contract** through `__backend/src/4_api/middleware/householdResolver.mjs` and the listed collaborators. Resolve household before repositories are selected. Require explicit trusted context for services. Test identical filenames in two homes with distinct sentinels. Reject unknown origins and client-supplied ownership. Include owner ID in storage and cache keys.
- [ ] **4. Verify** with `npm run test:file -- tests/isolated/api/access/iamIdentity3.test.mjs`. Expect all cases to pass with no skipped checks.
- [ ] **5. Commit** the task in a clean worktree.

```bash
files=(__backend/src/4_api/middleware/householdResolver.mjs __backend/src/2_domains/access/services/HouseholdResolution.mjs __backend/src/1_adapters/auth/ScopedPersonData.mjs __backend/src/5_composition/access/scopedAuth.mjs tests/isolated/api/access/iamIdentity3.test.mjs)
git add -- "${files[@]}" && git commit -m "iam: bind requests and storage" -- "${files[@]}"
```

### Task 1.4 — Select credentials explicitly

**ClickUp** S2a

**Files**

- Modify `__backend/src/0_system/config/ConfigService.mjs`
- Modify `__backend/src/1_adapters/google/GoogleGmailClientFactory.mjs`
- Modify `__app_modules/wellness/nutribot/server/adapters/TelegramNutribotIdentity.mjs`
- Create `__capabilities/iam/server/application/CredentialScope.mjs`
- Create `__capabilities/iam/server/public.mjs`
- Modify `tools/scripts/owner-entry-policy.mjs`
- Test `tests/isolated/api/access/iamIdentity4.test.mjs`

**Interfaces**

- Consumes `resolveScope and getSystemAuth, getHouseholdAuth, getUserAuth`
- Produces `credentialFor({scope,ownerId,service,key}) → credential or unavailable`

- [ ] **1. Write the failing test** named `Select credentials explicitly` using the cases in step 3. Assert the observed results and side effects.

```js
expect([missing.code,googleCalls,headLookups]).toEqual(["credential_unavailable",0,0])
```

- [ ] **2. Confirm the failure** with `npm run test:file -- tests/isolated/api/access/iamIdentity4.test.mjs`. Expect the missing contract or failed assertion above.
- [ ] **3. Implement the contract** through `__backend/src/0_system/config/ConfigService.mjs` and the listed collaborators. Require explicit IDs for household and user operations. Remove Gmail refresh-token fallback and implicit bot head. Allow installation credentials only for entitled operations, never as personal proof. Keep a positive sponsored AI test with no membership in the primary roster.
- [ ] **4. Verify** with `npm run test:file -- tests/isolated/api/access/iamIdentity4.test.mjs`. Expect all cases to pass with no skipped checks.
- [ ] **5. Commit** the task in a clean worktree.

```bash
files=(__backend/src/0_system/config/ConfigService.mjs __backend/src/1_adapters/google/GoogleGmailClientFactory.mjs __app_modules/wellness/nutribot/server/adapters/TelegramNutribotIdentity.mjs __capabilities/iam/server/application/CredentialScope.mjs __capabilities/iam/server/public.mjs tools/scripts/owner-entry-policy.mjs tests/isolated/api/access/iamIdentity4.test.mjs)
git add -- "${files[@]}" && git commit -m "iam: select credentials explicitly" -- "${files[@]}"
```

### Task 1.5 — Enroll and revoke sessions

**ClickUp** F4 B5

**Files**

- Create `__capabilities/iam/server/application/AccountSessions.mjs`
- Create `__capabilities/iam/server/composition.mjs`
- Modify `__capabilities/iam/server/public.mjs`
- Modify `__backend/src/3_applications/auth/AuthService.mjs`
- Modify `__backend/src/3_applications/auth/AccountEnrollments.mjs`
- Modify `__backend/src/1_adapters/auth/DataServiceAuthSessionStore.mjs`
- Modify `__backend/src/4_api/middleware/tokenResolver.mjs`
- Modify `__backend/src/4_api/v1/routers/scopedSessions.mjs`
- Modify `__backend/src/5_composition/access/scopedAuth.mjs`
- Test `tests/isolated/api/access/iamIdentity5.test.mjs`

**Interfaces**

- Consumes `homeOf and current membership, credential and session revisions`
- Produces `authenticate(request) → verified actor or null; redeem(invite,subject) → accountId; revoke(scope,sid) → boolean`

- [ ] **1. Write the failing test** named `Enroll and revoke sessions` using the cases in step 3. Assert the observed results and side effects.

```js
expect([accountsCreated,replayed.ok,afterRevoke]).toEqual([1,false,null])
```

- [ ] **2. Confirm the failure** with `npm run test:file -- tests/isolated/api/access/iamIdentity5.test.mjs`. Expect the missing contract or failed assertion above.
- [ ] **3. Implement the contract** through `__capabilities/iam/server/application/AccountSessions.mjs` and the listed collaborators. Bind single-use enrollment to intended recipient and household, including a verified Telegram-only recipient. Race two redemptions. Revalidate signed-in sessions against current ownership and revisions. Preserve provable owner sessions. Test household-scoped list, revoke and owner succession with no last-owner deletion.
- [ ] **4. Verify** with `npm run test:file -- tests/isolated/api/access/iamIdentity5.test.mjs`. Expect all cases to pass with no skipped checks.
- [ ] **5. Commit** the task in a clean worktree.

```bash
files=(__capabilities/iam/server/application/AccountSessions.mjs __capabilities/iam/server/composition.mjs __capabilities/iam/server/public.mjs __backend/src/3_applications/auth/AuthService.mjs __backend/src/3_applications/auth/AccountEnrollments.mjs __backend/src/1_adapters/auth/DataServiceAuthSessionStore.mjs __backend/src/4_api/middleware/tokenResolver.mjs __backend/src/4_api/v1/routers/scopedSessions.mjs __backend/src/5_composition/access/scopedAuth.mjs tests/isolated/api/access/iamIdentity5.test.mjs)
git add -- "${files[@]}" && git commit -m "iam: enroll and revoke sessions" -- "${files[@]}"
```

### Task 1.6 — Protect administration and recovery

**ClickUp** M1 M2 M3

**Files**

- Modify `__backend/src/3_applications/auth/AccountFactors.mjs`
- Modify `__backend/src/3_applications/auth/LocalOperatorAuthority.mjs`
- Modify `__backend/src/5_composition/access/strongSignIn.mjs`
- Modify `__backend/src/5_composition/access/localOperatorListener.mjs`
- Modify `__backend/src/4_api/v1/routers/operator.mjs`
- Modify `__backend/src/4_api/v1/routers/authFactorSessions.mjs`
- Modify `__capabilities/iam/server/public.mjs`
- Modify `tools/cli/identity-access.cli.mjs`
- Test `tests/isolated/api/access/iamIdentity6.test.mjs`

**Interfaces**

- Consumes `authenticate and revocation from task 5`
- Produces `requireRecentProof(actor,action,now) → allow or challenge; recoverOwner({claim,proof,now}) → repair grant`

- [ ] **1. Write the failing test** named `Protect administration and recovery` using the cases in step 3. Assert the observed results and side effects.

```js
expect([oldProof.valid,repair.canReadRecords,alerts.length]).toEqual([false,false,1])
```

- [ ] **2. Confirm the failure** with `npm run test:file -- tests/isolated/api/access/iamIdentity6.test.mjs`. Expect the missing contract or failed assertion above.
- [ ] **3. Implement the contract** through `__backend/src/3_applications/auth/AccountFactors.mjs` and the listed collaborators. Bootstrap the first owner with local proof and verified adult enrollment. Rate-limit failed attempts. Require MFA for privileged administration and fresh proof within five minutes for grants, support and exports. Test offline single-use recovery with an independent second factor on a restarted fixture, ten-minute repair-only access, revocation and notification.
- [ ] **4. Verify** with `npm run test:file -- tests/isolated/api/access/iamIdentity6.test.mjs`. Expect all cases to pass with no skipped checks.
- [ ] **5. Commit** the task in a clean worktree.

```bash
files=(__backend/src/3_applications/auth/AccountFactors.mjs __backend/src/3_applications/auth/LocalOperatorAuthority.mjs __backend/src/5_composition/access/strongSignIn.mjs __backend/src/5_composition/access/localOperatorListener.mjs __backend/src/4_api/v1/routers/operator.mjs __backend/src/4_api/v1/routers/authFactorSessions.mjs __capabilities/iam/server/public.mjs tools/cli/identity-access.cli.mjs tests/isolated/api/access/iamIdentity6.test.mjs)
git add -- "${files[@]}" && git commit -m "iam: protect administration and recovery" -- "${files[@]}"
```
