# IAM decision observability

Each HTTP ingress gets a server-generated UUID in the `X-Request-Id` response header, including refused requests. The same ID travels through async authorization, effects and related trigger events. A client-supplied ID has no authority. The stable catalog `operationId` identifies the declared operation and is independent of any per-invocation proof or replay key.

The IAM logger emits two event names with the same set of fields.

| Event | Meaning |
| --- | --- |
| `iam.decision` | An authorization decision, or a refusal before evaluation |
| `iam.outcome` | The completed authorization/effect attempt |

Fields are `requestId`, `operationId`, `mode`, `effect`, `reason`, `policyRevision`, `catalogVersion`, `durationMs` and `outcome`. The catalog version is a SHA-256 digest of the compiled catalog. A changed permission label also changes this digest, although access stays the same. Legacy or unclassified operations may lack a stable operation ID, and pre-installation events may lack a digest. Duration is measured using a monotonic clock. Early HTTP refusals before dispatch use the elapsed time since ingress. An operation may produce multiple attempts with the same request ID, for example a renewed authorization before a write or an additional permission check. A successful decision can precede a stale or failed outcome.

Mode is live or simulation. Simulation records authorization without invoking an effect, consuming proof or writing an audit receipt. The restricted audit store under `auth/audit/` records actor information and the request ID where auditing is required. Access to that store is restricted to authorized operators. IAM events contain no private inputs, raw URLs, proof keys, response bodies or exception messages. Trigger log events carry the request ID alone, or null when outside a traced request.

## Inspect an observation window

Use the configured log store from [project context](../ai-context/project-context.md#reading-logs). For example, export an agreed observation window as JSONL using the log query (the URL placeholder comes from local environment configuration).

```bash
curl -fsS {env.log_store_url}/select/logsql/query \
  -d 'query=_msg:"iam.outcome" AND _time:15m' > /tmp/iam-window.jsonl
```

Run from the checkout root. For a file containing the logger's nested `data` object, use it directly. For log-store JSONL with flattened data fields, project the required fields before counting.

```bash
jq -c 'if (.data | type) == "object" then .
       else {event, data: {mode: ."data.mode", effect: ."data.effect",
                          reason: ."data.reason", durationMs: (try (."data.durationMs" | tonumber) catch null)}}
       end' /tmp/iam-window.jsonl | node scripts/access/iam-health.mjs
```

The report includes totals for unmapped operations, catalog drift, stale revisions, unavailable outcomes and required audit failures. Mode, decision effect and reason have bounded vocabularies. Latency buckets use elapsed milliseconds of completed attempts only. Stale revisions are reported separately. A nonzero exit indicates an unmapped operation, drift, unavailable outcome or audit failure in the supplied window. An empty window has zero counts and no alert.

To follow an individual request, query by the UUID returned in its response header, for example:

```bash
curl -fsS {env.log_store_url}/select/logsql/query \
  -d 'query=data.requestId:"<server UUID>" AND _time:15m'
```

## Diagnosis and recovery

| Alert or count | Investigation and recovery |
| --- | --- |
| unmapped | Check the operation inventory and the owner contract. Verify the mounted variant coverage and selector before installing a corrected catalog. |
| drift | Compare the observed mount and resource resolver with the compiled catalog. Restore the reviewed binding or correct the contract and recompile. |
| unavailable | Check the policy store and selected domain adapters, and compare the catalog digest with the installed revision. Restore the dependency and verify a fresh controlled attempt. |
| audit_failed | Verify the restricted audit store is reachable and writable, including the policy history where applicable. Restore the sink before making a fresh privileged write attempt. |
| stale | Check for policy or membership changes between evaluation and effect. Start a new operation against the current policy revision. |

Confirm recovery by running the same window query after the fix and checking the resulting counts and latency. A failed required audit blocks privileged mutations. A telemetry logger fault does not change access decisions. Use an isolated fixture to reproduce failures and keep restricted audit receipts in their designated store.

## Rehearse a trace

[The decision trace test](../../tests/isolated/api/access/decisionTrace.test.mjs) compares Admin, Explorer and dispatch for the same signed-in owner. A second person calls the same operation at the same time and gets a refusal. The test joins each decision and outcome by server request ID and catalog operation ID, checks for caller text in the log, and verifies that revocation survives a cold restart.

It also exercises two failures in a [disposable installation](../reference/iam/test-harness.md).

| Interruption | Expected evidence | After recovery |
| --- | --- | --- |
| The evaluator cannot read the policy after a successful request | HTTP 503, `store_unreadable` and the `unavailable` alert | A fresh request succeeds at the same revision and its events raise no alert |
| A policy change cannot write an audit receipt | `audit_failed` and unchanged policy bytes | A new preview and activation succeed |

The [NFC contract test](../../tests/isolated/composition/nfcContract.test.mjs) checks a Teacher assignment on one enrolled phone. Admin can show the grant while the person's session remains unverified. Explorer reports that device proof is still needed. The phone gets a 428 challenge and writes the mapping only after confirmation. Removal, a second phone and a retry after revocation all leave the mapping unchanged.

```bash
npm run test:file -- --maxWorkers=1 --no-file-parallelism tests/isolated/api/access/decisionTrace.test.mjs tests/isolated/composition/nfcContract.test.mjs
```

A live decision carries the operation ID of the route the request reached. A refusal before any route is matched has none.

In a simulation, `verified_resource` under the unmet conditions means that the role covers the service, and the request can still name something its handler refuses.

## Collect evidence for a candidate

Use a [clean Linux checkout with the frontend built](api-contract-playbook.md#1-capture-the-installed-surface).
The browser check uses the local Playwright Chromium build. Install it with
`npx playwright install chromium` if this checkout has never run browser tests.
Run from the repository root. Set the baseline to the commit you are comparing with.

```sh
API_CONTRACT_BASELINE_REF="$(git rev-parse origin/main)" \
  node scripts/access/api-iam-acceptance.mjs > /tmp/api-iam-acceptance.json
```

The command runs the installed capture, inventory, contract tests, nine scenarios,
warning comparison, named access tests and two browser journeys in sequence. It prints the current step
to standard error. The JSON report contains the installed build digest, counts,
verified checks and links to local documentation. It leaves out request details,
screenshots, browser state and test output.

The dispatch tests send an unclassified method and an unknown command variant
to mounted test handlers. They also exercise undeclared jobs, subscriptions and
CLI operations. The report requires these refusals even when inventory passes.

The Admin checks cover [one-phone assignments](../reference/iam/administration.md#assigning-a-role-to-one-phone),
rejection of deleted targets, group changes, content-limit review and revocation
of an agent's next call with the same credential. These checks cover the scoped
assignment editor and the Access role page separately.

The browser signs in to a temporary household with a password and an authenticator
code. It compares Effective access with Explorer's simulation, confirms that
simulation sent no request to the target, then sends one GET and matches the two
request IDs to separate outcomes in the log.

In the second visit the administrator creates a role, grants it and revokes it.
A member keeps the same session. Preview leaves the member's access unchanged,
and the first request after each publication follows the saved policy. A missing,
skipped or flaky browser test blocks the report. To repeat these visits, run

```sh
BASE_URL=https://default.test npm run test:browser -- --project=default \
  tests/isolated/e2e/apiIamAcceptance.runtime.test.mjs \
  tests/isolated/e2e/iamAdmin.runtime.test.mjs --workers=1
```

The fixture opens its own loopback server. Setting `BASE_URL` keeps Playwright
from starting the development server. No household credentials are needed.

`ready: true` means the disposable checks passed on one build. Review `unchecked`
and `other` with the [warning coverage inventory](../reference/iam/warning-coverage.md).
The [rollout requirements](identity-access-rollout.md) still apply, including the
observation period and checks on actual devices. This command cannot change modes.

On a nonzero exit, read `failures`, run the named step on its own to diagnose it,
then repeat the complete run. The report checks each installed scenario by name
before reporting a count. If the rehearsal changes, review the names in
`requiredScenarios` and the expected outcomes in `iamRollout7.test.mjs`.
If you rename a required test, update its title in
[`requiredChecks`](../../scripts/access/api-iam-acceptance.mjs) so the report can
still verify that the case ran.
