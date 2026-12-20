# Enforcement verification

The [December 20 contract check](api-contracts.md#verification-at-merge) found outstanding work. The earlier results below apply only to their original build.

## Historical rehearsal

On December 16, 2026 the [installed rehearsal](../../../scripts/access/rehearse-installed.mjs) captured **2,506 operations** across a disposable two-household installation with a built frontend. The coverage check passed with zero unclassified operations, zero pending enforcement bindings and zero opaque surfaces. There were no duplicate operations, missing owners, missing projections or missing command targets. The [original backlog](pending.md) records the earlier 811 gaps.

A binding identifies the control at dispatch. The eight scenarios below exercise representative paths. The inventory includes fixed refusals and deliberately public endpoints. Counts vary with installed integrations, jobs and frontend assets.

## Reproduce the checks

Use the [isolated Linux setup](../../runbooks/identity-access-rollout.md#reproduce-the-synthetic-preflight) with no local `.env`. From the repository root run the following command.

```sh
node scripts/access/rehearse-installed.mjs --verify-scenarios
```

Exit 0 requires coverage, all eight installed scenarios, component checks, unchanged data during anonymous probes and restart persistence. Exit 1 means the harness could not finish. Exit 2 indicates incomplete verification or the default promotion check. The JSON reports `scenariosPassed` and `promotion` separately.

## What passed

| Scenario | Evidence in the disposable installation |
| --- | --- |
| Meal capture | An authenticated Telegram update and retries produced one meal in the secondary household, one sponsored AI invocation and one usage record. An invalid secret or unknown sender could not write. Only the external AI response was simulated. |
| Shared TV | A paired station could load its app. Anonymous, wrong-screen and admin probes failed. |
| Visiting child | The signed activity produced one linked host and personal receipt. A changed reading and a different event ID failed. A retry earned no extra credit. |
| Idle piano | A paired station fetched display configuration twice without an adult login. Both requests used private, uncached responses. |
| Sole-owner repair | A real TOTP enrollment and offline recovery invalidated the old session. Reused offline proof, a second repair claim and the old password failed. Repair issued no login cookie. A new password worked. |
| Live rollback | On the same process and owner session, calendar reads returned 200, 503, 200 as the switch changed on/off/on. Session reads stayed at 200. Anonymous and foreign-household reads stayed at 401. |
| Delivery after revocation | The installed WebSocket bus delivered one synthetic sensor event, then delivered zero live and zero retained events after logout. A revoked station also lost access over the same connection. |
| Browser policy comparison | Each server handled 24 concurrent session requests. The eight owner requests returned one current session each. The 16 anonymous or invalid-cookie requests returned 401. |

## What remains installation-specific

The initial unpinned two-household boot refuses public requests. Its per-surface rollback correctly returns 409 while still in observation. After successful coverage the harness publishes a temporary policy snapshot pinned to the tested build. Its baseline omits `calendar.read` so a switch change has an observable effect. It never publishes that snapshot to production.

The server runs on loopback with outbound connections disabled. The [broker fixture](../../../scripts/access/preflight/broker.mjs) probes subscription isolation on a temporary broker. The [WebSocket publisher](../../../scripts/access/preflight/publisher.mjs) supplies synthetic sensor frames. No physical devices, external provider credentials or production broker ACLs are verified here.

Production promotion still requires the [installed evidence checks](../../runbooks/identity-access-rollout.md#check-an-installed-build), including the observation window, source digest, household decisions and a compatible baseline.

## How a handler earns a binding

1. Find the exact method and mounted path in the private inventory. Check explicit registrations before [router defaults](../../../__backend/src/5_composition/access/routerPolicies.mjs). A GET that triggers an effect needs command checks. Include aliases and implicit HEAD behavior.
2. Trace the verified caller and resource owner to dispatch. [Inherited HTTP checks](../../../__backend/src/5_composition/access/inheritedHttp.mjs) restrict generic account handlers to the primary household. Personal handlers need the matching subject admission. A station needs verified room admission. A family rule cannot supply missing evidence for a specialized caller.
3. For a mapped app, preview admission without consuming one-use proof. Recheck at dispatch. For a read, assert exactly which records and fields the caller receives. For a command, observe the backing store or downstream effect and verify it happens once.
4. Repeat with an unauthorized account, a foreign resource and revoked proof. Check for zero protected data and zero effects. A fallback refusal can establish a negative case only. Record the successful case against the same installed build.
5. Rerun the [coverage and installed checks](../../runbooks/identity-access-rollout.md#f6-installed-acceptance). Keep raw captures private. Reconcile changes in `pendingByPolicy` against the tested operations.

See [live policy and rollback](browser-policy.md) for the single-household switch, scoped baseline selection and per-surface rollback.
