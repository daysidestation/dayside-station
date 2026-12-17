# Enforcement verification

**Promotion blocked on December 16, 2026.** The two-household Linux rehearsal of revision `0fac5acb8d` found 2,496 mounted operations. Every captured operation had a classification. Of those, 811 still lacked a verified enforcement binding. The remaining count includes fixed refusals and public operations. It cannot be used as a count of successful end-to-end tests.

| Channel | Mounted | Pending binding |
| --- | ---: | ---: |
| HTTP | 2,311 | 774 |
| Browser pages | 112 | 0 |
| CLI | 48 | 36 |
| Scheduled jobs | 15 | 1 |
| WebSocket | 10 | 0 |

Three gaps remain outside the table. The scheduler was unavailable and the rehearsal lacked broker authority evidence for each of two households. See the [105 pending groups](pending.md) for counts by policy.

## What the tests establish

- The [Express tests](../../../tests/isolated/api/access/httpEnforcementVerification.test.mjs) use a synthetic account and handler. A granted command ran once. Revoking the session after admission prevented dispatch. Foreign household selectors in the path, query and body produced 403 without executing the command. A pending literal route returned 503 for GET and HEAD even when a broader route had a grant.
- The [installed rehearsal](../../../scripts/access/rehearse-installed.mjs) returned 503 for all 21 anonymous probes. The data snapshot showed zero changed entries. A blocked request tells us nothing about whether the intended user can complete the operation.
- The restart check passed. Scoped rollback returned 409 `cutover_not_ready`. Live on/off/on, meal capture, shared TV, visiting child credit, idle piano, sole-owner recovery, delivery after revocation and parity with the legacy bridge all remain unverified on this installation.

## How a handler earns a binding

1. Find the exact method and mounted path in the private inventory. Check explicit registrations before [router defaults](../../../__backend/src/5_composition/access/routerPolicies.mjs). A GET that triggers an effect needs command checks. Include aliases and implicit HEAD behavior.
2. Trace the verified caller and resource owner to dispatch. [Inherited HTTP checks](../../../__backend/src/5_composition/access/inheritedHttp.mjs) restrict generic account handlers to the primary household. Personal handlers need the matching subject admission. A station needs verified room admission. A family rule cannot supply missing evidence for a specialized caller.
3. For a mapped app, preview admission without consuming one-use proof. Recheck at dispatch. For a read, assert exactly which records and fields the caller receives. For a command, observe the backing store or downstream effect and verify it happens once.
4. Repeat with an unauthorized account, a foreign resource and revoked proof. Check for zero protected data and zero effects. A fallback refusal can establish a negative case only. Record the successful case against the same installed build.
5. Rerun the [coverage and installed checks](../../runbooks/identity-access-rollout.md#f6-installed-acceptance). Keep raw captures private. Reconcile changes in `pendingByPolicy` against the tested operations.

## Which switch works?

For the single-household browser bridge, `node tools/cli/iam-rollout.mjs off` changes one live setting. The next protected request uses the earlier permission rules. It leaves established sessions, in-flight work and broker delivery alone. Use `status` to confirm the setting and `on` to restore the policy.

Scoped deployments use [revision-checked rollback](../../runbooks/identity-access-rollout.md#controlled-activation-and-rollback) per household and surface. It closes the affected operation. The browser switch cannot disable scoped enforcement across the installation. The requested installation-wide live rollback remains unverified.
