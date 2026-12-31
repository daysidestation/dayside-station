# Enforcement

`enforce` is the third [access mode](access-mode.md). In `off` and `warn` [nobody at home is refused](warning-mode.md#who-may-refuse) for who they are. In `enforce` the access rules answer, and a request they refuse is refused.

## What the mode names

The mode adds no switch. It reads the ones the installation already has:

| Switch | Where | `off` | `warn` | `enforce` |
| --- | --- | --- | --- | --- |
| Warnings | `warn` in `system/auth/iam-rollout.yml` | false | true | either |
| Pinned release | `iam.release_revision` in `system/config/auth.yml` | none | none | pinned |
| Scoped sessions | `iam.households.<id>.sessions` in `system/config/auth.yml` | none | none | every household |

Two more switches are outside the mode, and setting the mode never writes them:

- `enabled` in the switch record is the [live browser policy](browser-policy.md). Where it is true, Admin, Finance, Instruct, the sessions list and invitation creation refuse anyone but an administrator, in every mode.
- `live` in the switch record decides whether [live connections](live-updates.md#a-switch-of-their-own) follow the access rules under `enforce`.

`enforce` is entered and left only by the [activation procedure](../../runbooks/identity-access-rollout.md#controlled-activation-and-rollback): installed acceptance, a release pinned to the tested build, per-surface cutover, and the household's second-factor and NFC decisions. `mode enforce` and `POST /api/v1/admin/access/mode` set nothing; they report what activation still needs (`enforce.missing`). With a pinned release that is not verified for the running build, every request is answered 503.

Before activation, run in `warn` and read the [report](warning-mode.md#the-report) until every remaining kind is one that should be refused. [What warnings cannot tell you](warning-mode.md#what-warnings-cannot-tell-you) lists where the judge and the enforcing stack are known to differ, and [what is pending](pending.md) lists the open work. Look in the log store for `access.station.would_refuse` as well: pairing has [a check of its own](access-mode.md#writing-a-check-that-follows-the-mode), which the report leaves out.

## The installed rehearsal

The [installed rehearsal](../../../scripts/access/rehearse-installed.mjs) builds a disposable two-household installation with a built frontend, captures every mounted operation and runs the scenarios below against it. A passing run reports zero unclassified operations, zero pending enforcement bindings and zero opaque surfaces, with no duplicate operations, missing owners, missing projections or missing command targets. [API contracts](api-contracts.md#verification-at-merge) holds the counts of a dated passing run, and each run's `api-contract-coverage` artifact holds its own.

A binding identifies the control at dispatch. The scenarios below exercise representative paths. The inventory includes fixed refusals and deliberately public endpoints. Counts vary with installed integrations, jobs and frontend assets.

## Reproduce the checks

Use the [isolated Linux setup](../../runbooks/identity-access-rollout.md#reproduce-the-synthetic-preflight) with no local `.env`. From the repository root run the following command.

```sh
node scripts/access/rehearse-installed.mjs --verify-scenarios
```

Exit 0 requires coverage, every installed scenario, component checks, unchanged data during anonymous probes and restart persistence. Exit 1 means the harness could not finish. Exit 2 indicates incomplete verification or the default promotion check. The JSON reports `scenariosPassed` and `promotion` separately.

## What passed

| Scenario | Evidence in the disposable installation |
| --- | --- |
| Meal capture | An authenticated Telegram update and retries produced one meal in the secondary household, one sponsored AI invocation and one usage record. An invalid secret or unknown sender could not write. Only the external AI response was simulated. |
| Shared TV | A paired station could load its app. Anonymous, wrong-screen and admin probes failed. |
| Shared screen | A paired screen passed the access check for weather and received an activity lease for itself. Finance, health, Home Assistant state, the media list and a lease for another screen each returned 403. |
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

See [live browser policy](browser-policy.md) for the single-household switch, scoped baseline selection and per-surface rollback.
