# Service identities and safe rollout Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move installed workloads and live transports onto verified household boundaries and rehearse recovery.

**Architecture:** Use plans 1 and 2 for workload identity. Implement task 1 before the room work in plan 3. Complete both tracks before publishing the baseline.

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

- A retired station key stops working immediately.
- A callback delivered twice has one effect.
- Revoked sessions lose queued and retained deliveries.
- Offline data cannot cross an account switch.
- Rollback preserves newer restrictions and revocations.

---

### Task 4.1 — Enroll workload and phone identities

**ClickUp** S1 S1b

**Files**

- Modify `__backend/src/3_applications/auth/ServiceCredentialRegistry.mjs`
- Modify `__backend/src/1_adapters/auth/YamlServiceCredentialStore.mjs`
- Modify `__backend/src/4_api/middleware/deviceResolver.mjs`
- Modify `__backend/src/4_api/v1/routers/device.mjs`
- Modify `__capabilities/iam/server/public.mjs`
- Modify `__backend/src/app.mjs`
- Test `tests/isolated/api/access/iamRollout1.test.mjs`

**Interfaces**

- Consumes `resolveScope and runAuthorized`
- Produces `verifyWorkload({credential,operation,target}) → {principalId,householdId,version,grants}`

- [ ] **1. Write the failing test** named `Enroll workload and phone identities` using the cases in step 3. Assert the observed results and side effects.

```js
expect([oldKey.ok,newKey.ok,foreignTarget.ok,deviceHeaderOnly.ok]).toEqual([false,true,false,false])
```

- [ ] **2. Confirm the failure** with `npm run test:file -- tests/isolated/api/access/iamRollout1.test.mjs`. Expect the missing contract or failed assertion above.
- [ ] **3. Implement the contract** through `__backend/src/3_applications/auth/ServiceCredentialRegistry.mjs` and the listed collaborators. Issue a one-use station claim, redeem it atomically and rotate the credential. Bind a phone to its verified owner. Test explicit target grants, revoked keys and token-free audit rows. Keep production bridges unchanged until each client is enrolled.
- [ ] **4. Verify** with `npm run test:file -- tests/isolated/api/access/iamRollout1.test.mjs`. Expect all cases to pass with no skipped checks.
- [ ] **5. Commit** the task in a clean worktree.

```bash
files=(__backend/src/3_applications/auth/ServiceCredentialRegistry.mjs __backend/src/1_adapters/auth/YamlServiceCredentialStore.mjs __backend/src/4_api/middleware/deviceResolver.mjs __backend/src/4_api/v1/routers/device.mjs __capabilities/iam/server/public.mjs __backend/src/app.mjs tests/isolated/api/access/iamRollout1.test.mjs)
git add -- "${files[@]}" && git commit -m "iam: enroll workload and phone identities" -- "${files[@]}"
```

### Task 4.2 — Constrain callbacks and device dispatch

**ClickUp** S3

**Files**

- Modify `__capabilities/device-dispatch/server/api/trigger.mjs`
- Modify `__capabilities/device-dispatch/server/application/TriggerDispatchService.mjs`
- Modify `__app_modules/wellness/fitness/server/application/services/FitnessWebhookService.mjs`
- Modify `__backend/src/4_api/v1/routers/admin/device-remote.mjs`
- Test `tests/isolated/api/access/iamRollout2.test.mjs`

**Interfaces**

- Consumes `verifyWorkload and runAuthorized`
- Produces `dispatchVerified({sender,target,eventId,operation}) → receipt`

- [ ] **1. Write the failing test** named `Constrain callbacks and device dispatch` using the cases in step 3. Assert the observed results and side effects.

```js
expect([duplicateEffects,foreignWrites,validEffects]).toEqual([0,0,1])
```

- [ ] **2. Confirm the failure** with `npm run test:file -- tests/isolated/api/access/iamRollout2.test.mjs`. Expect the missing contract or failed assertion above.
- [ ] **3. Implement the contract** through `__capabilities/device-dispatch/server/api/trigger.mjs` and the listed collaborators. Resolve registered integration owner before reading subject data. Bind provider event and reader target to one household. Exercise retry, replay, wrong station and disabled integration with fake provider and actuator.
- [ ] **4. Verify** with `npm run test:file -- tests/isolated/api/access/iamRollout2.test.mjs`. Expect all cases to pass with no skipped checks.
- [ ] **5. Commit** the task in a clean worktree.

```bash
files=(__capabilities/device-dispatch/server/api/trigger.mjs __capabilities/device-dispatch/server/application/TriggerDispatchService.mjs __app_modules/wellness/fitness/server/application/services/FitnessWebhookService.mjs __backend/src/4_api/v1/routers/admin/device-remote.mjs tests/isolated/api/access/iamRollout2.test.mjs)
git add -- "${files[@]}" && git commit -m "iam: constrain callbacks and device dispatch" -- "${files[@]}"
```

### Task 4.3 — Stop realtime delivery on revocation

**ClickUp** S4

**Files**

- Modify `__backend/src/5_composition/access/scopedSocketAccess.mjs`
- Modify `__backend/src/5_composition/access/householdMqttInputs.mjs`
- Modify `__backend/src/1_adapters/eventbus/WebSocketEventBus.mjs`
- Modify `__backend/src/5_composition/access/brokerInventory.mjs`
- Test `tests/isolated/api/access/iamRollout3.test.mjs`

**Interfaces**

- Consumes `authenticate, verifyWorkload, runAuthorized`
- Produces `canDeliver({principal,topic,resource,revision}) → Promise<boolean>`

- [ ] **1. Write the failing test** named `Stop realtime delivery on revocation` using the cases in step 3. Assert the observed results and side effects.

```js
expect([authorizedCount,queuedAfterRevoke,foreignRetained,reconnectAfterRevoke]).toEqual([1,0,0,0])
```

- [ ] **2. Confirm the failure** with `npm run test:file -- tests/isolated/api/access/iamRollout3.test.mjs`. Expect the missing contract or failed assertion above.
- [ ] **3. Implement the contract** through `__backend/src/5_composition/access/scopedSocketAccess.mjs` and the listed collaborators. Recheck origin and scope at connect, publish, subscribe, replay and final delivery. Test two broker namespaces with a local disposable broker. Invalidate pending deliveries before accepting a changed policy revision.
- [ ] **4. Verify** with `npm run test:file -- tests/isolated/api/access/iamRollout3.test.mjs`. Expect all cases to pass with no skipped checks.
- [ ] **5. Commit** the task in a clean worktree.

```bash
files=(__backend/src/5_composition/access/scopedSocketAccess.mjs __backend/src/5_composition/access/householdMqttInputs.mjs __backend/src/1_adapters/eventbus/WebSocketEventBus.mjs __backend/src/5_composition/access/brokerInventory.mjs tests/isolated/api/access/iamRollout3.test.mjs)
git add -- "${files[@]}" && git commit -m "iam: stop realtime delivery on revocation" -- "${files[@]}"
```

### Task 4.4 — Pin background work to its principal

**ClickUp** S5 S5a S5b S5c

**Files**

- Modify `__backend/src/0_system/scheduling/Scheduler.mjs`
- Modify `__capabilities/agent-runtime/server/application/framework/buildAgentRuntime.mjs`
- Modify `__backend/src/5_composition/access/workloadSurfaceInventory.mjs`
- Modify `tools/cli/identity-access.cli.mjs`
- Modify `__backend/src/4_api/v1/routers/operator.mjs`
- Test `tests/isolated/api/access/iamRollout4.test.mjs`

**Interfaces**

- Consumes `verifyWorkload and resolveScope`
- Produces `runDelegated({principalId,ownerId,operation,revision},effect) → receipt`

- [ ] **1. Write the failing test** named `Pin background work to its principal` using the cases in step 3. Assert the observed results and side effects.

```js
expect([wrongMemoryReads,revokedJobEffects,unauthorizedCliWrites]).toEqual([0,0,0])
```

- [ ] **2. Confirm the failure** with `npm run test:file -- tests/isolated/api/access/iamRollout4.test.mjs`. Expect the missing contract or failed assertion above.
- [ ] **3. Implement the contract** through `__backend/src/0_system/scheduling/Scheduler.mjs` and the listed collaborators. Resolve a revocable grant again on retry. Partition agent memory and job caches. Route privileged CLI writes through the server with the verified operator. Exercise an allowed effect and a rejected retry per caller kind.
- [ ] **4. Verify** with `npm run test:file -- tests/isolated/api/access/iamRollout4.test.mjs`. Expect all cases to pass with no skipped checks.
- [ ] **5. Commit** the task in a clean worktree.

```bash
files=(__backend/src/0_system/scheduling/Scheduler.mjs __capabilities/agent-runtime/server/application/framework/buildAgentRuntime.mjs __backend/src/5_composition/access/workloadSurfaceInventory.mjs tools/cli/identity-access.cli.mjs __backend/src/4_api/v1/routers/operator.mjs tests/isolated/api/access/iamRollout4.test.mjs)
git add -- "${files[@]}" && git commit -m "iam: pin background work to its principal" -- "${files[@]}"
```

### Task 4.5 — Partition offline state

**ClickUp** S6

**Files**

- Modify `_extensions/dayside-android/capabilities/media-service/payload/src/main/java/dev/daysidestation/dayside/cap/mediaservice/Offline.java`
- Modify `_extensions/dayside-android/capabilities/media-service/payload/src/main/java/dev/daysidestation/dayside/cap/mediaservice/OfflineContinue.java`
- Modify `__app_modules/media/feed/browser/offline/feedOfflineStore.js`
- Modify `__app_modules/media/feed/browser/offline/annotationOfflineStore.js`
- Test `tests/isolated/api/access/iamRollout5.test.mjs`

**Interfaces**

- Consumes `verified phone owner and current personalStore scope`
- Produces `offlineKey(homeId,personId,itemId) → collision-free storage key`

- [ ] **1. Write the failing test** named `Partition offline state` using the cases in step 3. Assert the observed results and side effects.

```js
expect([ownerReads,switchedReads,staleSyncWrites]).toEqual([1,0,0])
```

- [ ] **2. Confirm the failure** with `npm run test:file -- tests/isolated/api/access/iamRollout5.test.mjs`. Expect the missing contract or failed assertion above.
- [ ] **3. Implement the contract** through `_extensions/dayside-android/capabilities/media-service/payload/src/main/java/dev/daysidestation/dayside/cap/mediaservice/Offline.java` and the listed collaborators. Test browser storage with two accounts and identical item IDs. Pin Android downloads and resume metadata to the same verified tuple. Reject missing bindings, stale queued sync and account changes. Rehearse the Android branch on an isolated phone with two fixture identities before promotion.
- [ ] **4. Verify** with `npm run test:file -- tests/isolated/api/access/iamRollout5.test.mjs`. Expect all cases to pass with no skipped checks.
- [ ] **5. Commit** the task in a clean worktree.

```bash
files=(_extensions/dayside-android/capabilities/media-service/payload/src/main/java/dev/daysidestation/dayside/cap/mediaservice/Offline.java _extensions/dayside-android/capabilities/media-service/payload/src/main/java/dev/daysidestation/dayside/cap/mediaservice/OfflineContinue.java __app_modules/media/feed/browser/offline/feedOfflineStore.js __app_modules/media/feed/browser/offline/annotationOfflineStore.js tests/isolated/api/access/iamRollout5.test.mjs)
git add -- "${files[@]}" && git commit -m "iam: partition offline state" -- "${files[@]}"
```

### Task 4.6 — Publish an isolation-preserving baseline

**ClickUp** F6

**Files**

- Modify `__backend/src/5_composition/access/browserCutover.mjs`
- Modify `__backend/src/5_composition/access/liveBrowserPolicy.mjs`
- Modify `__backend/src/4_api/middleware/networkTrustResolver.mjs`
- Modify `__backend/src/4_api/middleware/permissionGate.mjs`
- Modify `__backend/src/3_applications/auth/AccessCutover.mjs`
- Modify `__backend/src/1_adapters/auth/YamlAccessCutoverStore.mjs`
- Modify `tools/cli/iam-rollout.mjs`
- Modify `__backend/src/app.mjs`
- Test `tests/isolated/api/access/iamRollout6.test.mjs`

**Interfaces**

- Consumes `all preceding boundaries and captureRelease`
- Produces `selectPolicy({enabled,operation,revision}) → verified snapshot or unavailable`

- [ ] **1. Write the failing test** named `Publish an isolation-preserving baseline` using the cases in step 3. Assert the observed results and side effects.

```js
expect([afterRevoke,unsupported,privatePeerAdmin,restarts]).toEqual(["deny","unavailable","deny",0])
```

- [ ] **2. Confirm the failure** with `npm run test:file -- tests/isolated/api/access/iamRollout6.test.mjs`. Expect the missing contract or failed assertion above.
- [ ] **3. Implement the contract** through `__backend/src/5_composition/access/browserCutover.mjs` and the listed collaborators. Move mandatory checks outside the switch before enabling secondary households. Publish a tested baseline and candidate by atomic revision. On selects candidate, off selects the compatible baseline. Revoke while on, switch off, test offline and socket delivery, switch on and repeat. Reject missing, malformed or incompatible snapshots. Remove private-peer administrator elevation after client migration.
- [ ] **4. Verify** with `npm run test:file -- tests/isolated/api/access/iamRollout6.test.mjs`. Expect all cases to pass with no skipped checks.
- [ ] **5. Commit** the task in a clean worktree.

```bash
files=(__backend/src/5_composition/access/browserCutover.mjs __backend/src/5_composition/access/liveBrowserPolicy.mjs __backend/src/4_api/middleware/networkTrustResolver.mjs __backend/src/4_api/middleware/permissionGate.mjs __backend/src/3_applications/auth/AccessCutover.mjs __backend/src/1_adapters/auth/YamlAccessCutoverStore.mjs tools/cli/iam-rollout.mjs __backend/src/app.mjs tests/isolated/api/access/iamRollout6.test.mjs)
git add -- "${files[@]}" && git commit -m "iam: publish an isolation-preserving baseline" -- "${files[@]}"
```

### Task 4.7 — Prove installed acceptance

**ClickUp** F6

**Files**

- Modify `__backend/src/5_composition/access/installedBrowserCutover.mjs`
- Modify `__backend/src/5_composition/access/operatorCutover.mjs`
- Modify `scripts/access/check-surface-coverage.mjs`
- Modify `__docs/runbooks/identity-access-rollout.md`
- Modify `tools/cli/identity-access.cli.mjs`
- Test `tests/isolated/api/access/iamRollout7.test.mjs`

**Interfaces**

- Consumes `captureRelease, selectPolicy and installed operator preview`
- Produces `rehearse({build,households,surfaces}) → redacted evidence per operation`

- [ ] **1. Write the failing test** named `Prove installed acceptance` using the cases in step 3. Assert the observed results and side effects.

```js
expect([previewWrites,unclassified,duplicateOperations,unauthorizedEffects,postRevokeDeliveries]).toEqual([0,0,0,0,0])
```

- [ ] **2. Confirm the failure** with `npm run test:file -- tests/isolated/api/access/iamRollout7.test.mjs`. Expect the missing contract or failed assertion above.
- [ ] **3. Implement the contract** through `__backend/src/5_composition/access/installedBrowserCutover.mjs` and the listed collaborators. Run the real router, browser and operator commands in a temporary two-household installation with fake devices. Include personal meal capture, shared TV, visiting child, idle piano and sole-owner recovery. Verify positive effects, denied operations and restart persistence. Require an inventory exit code of zero before per-group promotion. Record the release digest and rollback results in F6. Retire the bridge only after parity.
- [ ] **4. Verify** with `npm run test:file -- tests/isolated/api/access/iamRollout7.test.mjs`. Expect all cases to pass with no skipped checks.
- [ ] **5. Commit** the task in a clean worktree.

```bash
files=(__backend/src/5_composition/access/installedBrowserCutover.mjs __backend/src/5_composition/access/operatorCutover.mjs scripts/access/check-surface-coverage.mjs __docs/runbooks/identity-access-rollout.md tools/cli/identity-access.cli.mjs tests/isolated/api/access/iamRollout7.test.mjs)
git add -- "${files[@]}" && git commit -m "iam: prove installed acceptance" -- "${files[@]}"
```
