# API contracts and rollout

[Identity and access management](README.md) · [Permission matrix](permission-matrix.md) · [Policy administration](administration.md)

## Deployment settings

For a new installation or public demo, leave the backend setting unset. The Architecture workflow checks contracts by default. Set the GitHub Actions repository variable to `0` to pause that job. The repository variable has no effect on the running station.

| Where to set `DAYSIDE_IAM_CONTRACTS` | Unset | `0` | `1` |
| --- | --- | --- | --- |
| Backend process environment, read at startup | Skip new contract installation unless NFC activation has persisted | Same as unset | Install the IAM catalog and Zoom meeting contracts in scoped composition and evaluate NFC migration eligibility |
| GitHub Actions repository variable | Build, capture a disposable installation and compare against the reviewed baseline | Skip the Architecture workflow’s `api-contracts` job | Same as unset |

Restart the backend after an environment change. Existing authentication, ACLs, household policy, device eligibility and proof checks remain active. This setting does not change the [browser policy switch](browser-policy.md), deploy the frontend or disable decision telemetry.

### Routes without a contract

With `DAYSIDE_IAM_CONTRACTS=1` and enforcement on, the server refuses a route that no contract declares: 403, nothing runs, and the decision log records `unknown_operation`. At startup it logs `access.contracts.undeclared_routes` with the first 50. In [warning mode](warning-mode.md) the same requests run and are reported as `no_rule_for_route`. With contracts off, or in a household that is not enforced, such a route keeps the check its router has.

Handlers mounted with `app.use()` for a whole path are checked by their router and by the contract check in CI, not by this refusal.

### NFC activation and rollback

The [startup selector](../../../__backend/src/5_composition/access/foundation.mjs) checks system data in this order.

1. A valid `auth/nfc-contract-active` record keeps **both** IAM and NFC contracts installed even with the flag off. An invalid active record stops startup. Preserve this record during rollback.
2. Before activation, the disabled setting skips the review receipt and installs neither contract. With the flag enabled and no receipt, IAM and [Zoom meeting permissions](devices.md#zoom-on-a-room-screen) are selected independently of NFC. The catalog route is `GET /api/v1/admin/access/catalog` and requires authorized access.

   Until that review is filed, the other device operations (meeting approvals, triggers, phone and household tags, card enrolment and tablet escape) are mounted without an installed contract. The installed access catalog and API Explorer omit them. Actions can show owner declarations before installation. Enforcement with contracts on refuses them with 403.
3. With the flag enabled, a review at `auth/nfc-contract-review` must match the primary household and its served phone fleet. Verify each phone's enrollment, owner, inbox credential, admin eligibility, proof requirements and before/after decisions for submit, map, remove and read. A failed review blocks activation. Successful installation persists the active record.

Before activation, return to `0` and restart to withdraw the catalog. After activation, keep the enforced checks in place and investigate mismatches using the [rollout runbook](../../runbooks/identity-access-rollout.md) and [decision logs](../../runbooks/iam-observability.md). Removing the activation record could restore older permissions. A successful empty-fleet rehearsal cannot establish eligibility for real phones.

### Public demo

The [browser entry point](../../../frontend/src/main.jsx) uses client-side routing. Serve the built `frontend/dist` assets and send browser navigation requests for application paths to `index.html`. Route API and WebSocket traffic to a backend and preserve its errors. An S3 404 on a direct application URL happens before IAM evaluation.

| Browser path | Dependency |
| --- | --- |
| `/admin` | Admin session through `AuthGate` |
| `/library` | `PhoneServiceAuth` |
| `/screen/museum` | Screen configuration from `/api/v1/screens/museum` and WebSocket connectivity |

Use a separate synthetic household with limited credentials. Keep production identities, secrets and harness powers out of public UAT.

## Routes that check their own proof

Some routes are declared `public` because the caller cannot hold a permission yet, or proves itself another way. Their handlers must refuse a caller without that proof.

| Routes | Proof |
| --- | --- |
| `/api/v1/auth/*` | Password, session, invitation or enrollment claim. Members see and end only their own devices. Administrators manage everyone's |
| `/api/v1/supervision/*` used by a supervised screen | The screen's supervision cookie, a native app's or phone reply's token, or a parent's password typed at the screen |
| `/api/v1/school/calc/*` | The calculator relay's token |

A signed-in parent needs `supervision.parent.read` or `supervision.parent.write` for diagnostics, health, stop, release and request decisions. A supervision route added later needs one of these too, until it is listed in the [route policy](../../../__backend/src/5_composition/access/routerPolicies.mjs).

## Whose page sends a change

Any POST, PUT, PATCH or DELETE under `/api/v1` accepts `X-Dayside-Person`, the URI-encoded `sub` of the person the page
was opened for. When another person's session comes with the request, the answer is 409 with `code: other_person`, before
any handler or permission check. The header grants nothing and is not proof. With nobody signed in the
answer is 401 with `code: signed_out`, unless the header names the head of household, for whom such requests are taken,
or the path is under `/api/v1/auth`. Without the header nothing changes. The phone app's pages send it ([ownership](../devices/ownership.md)). The compiled document describes it
once, in `info.description`, and not at each operation.

## Weekly rewards

GET and HEAD on `/api/v1/earnings/rewards` and `/api/v1/economy/events`
use registered dispatch. Every read checks household, operation, actor,
subject, current grant and proof. Context can only narrow this scope.

Before enforcement (Off and Warn), a paired screen reads its assigned areas
through its station cookie: roster Silver, standings and selected goal
progress. A signed-in administrator may read household rewards and a verified
learner may read their own. Nobody at home is refused
([warning mode](warning-mode.md)), and a valid station key proves a screen is at
home whichever way it came in: what its grants do not cover, the Bank included,
is answered with ordinary household access. Requests from outside with no valid
key and no sign-in are refused.
See [weekly rewards](../economy/rewards.md#result-sign-off).

In Enforce the registered rules apply.

- The household projection requires `earnings.roster.rewards.read` with a
  verified account session. The self path requires `earnings.history` and a
  selected learner matching the account's household membership and storage
  key. It provides personal progress without private Gold or settlement.
- A paired display needs a current shared-screen credential and matching
  operation. Only approved identities and Silver are available by default.
  Contextual standings require explicit approval on every matched row.
  Selecting a face cannot open a ledger. The personal School bank read checks
  `economy.history` separately.
- Reject mismatched subjects or context with 403. On denial clear the mounted
  view and cursor. Reconnecting with a prior cursor repeats the permission
  check. The notification topic carries no private data.
- Draw and settlement previews use `admin.economy.read`, including the
  read-only proposed draw POST. Publishing rules or a weekly rate requires
  `admin.economy.write`. See [examples and rollback](../economy/rewards.md#shared-response).

## Verification at merge

The Architecture workflow runs `api-contracts` on every push and every pull request. The four operations that change a household's membership mount only before scoped sign-in, so CI captures that router separately and checks both sets together. An undeclared route fails the job with `missing-declaration`.

The [first passing job](https://github.com/daysidestation/dayside-station/actions/runs/51891878233/job/160436667862), at `f41d2d65f6` in December 2026, produced the following counts. They are a dated measurement. For current ones, open the latest run's `api-contract-coverage` artifact. Both commands exited 0. The contract report contained no diagnostics and the [702-request comparison](warning-mode.md#what-warnings-cannot-tell-you) found no unlisted differences.

| Measure | Count |
| --- | ---: |
| Mounted operations | 3,598 |
| Declared operations | 3,598 |
| HTTP | 3,324 |
| Browser entries (137 in `frontend`, 3 in `__capabilities/iam`) | 140 |
| CLI commands | 64 |
| Scheduled jobs | 60 |
| Live topics | 10 |
| Protected / public / refused | 3,040 / 96 / 462 |
| Reviewed permissions, covering 3,045 operations | 452 |
| Owners with a contract file | 55 |
| Contract tests passed / failed, totaled by owner | 335 / 0 |

| Diagnostic | New errors | Total including known gaps |
| --- | ---: | ---: |
| Missing declaration | 0 | 0 |
| Pending enforcement | 0 | 0 |
| Unverified source | 0 | 0 |
| Unmapped | 0 | 0 |
| Opaque | 0 | 0 |
| Unmounted | 0 | 0 |

The files in [the reviewed baseline](../../../scripts/access/api-contract-baseline/) contain no gap allowances. The `api-contract-coverage` artifact contains the contract report and the [differential report](warning-mode.md#what-warnings-cannot-tell-you). A clean comparison still requires separate [installed scenario evidence](enforcement.md) before household rollout.

## Adding or changing an operation

Keep one reviewed declaration per owner in `api.contract.yml`. The [schema](../../../__backend/src/5_composition/access/apiContract.schema.json) and [compiler](../../../__backend/src/5_composition/access/contractCatalog.mjs) provide the shared structure and validation. Start with [IAM](../../../__capabilities/iam/api.contract.yml) for a read or [device dispatch](../../../__capabilities/device-dispatch/api.contract.yml) for multiple commands on one route. The full server registry also includes the reviewed [proxy contracts](../../../__backend/api.contract.yml) when contracts are enabled.

Use `operationGroups` for HTTP operations with identical declaration fields. Each group supplies `defaults` (all operation fields other than `operation` and `operationId`), a literal `methods` array, and a `paths` array of `{path, id}` entries. The compiler expands each method for each explicit path, assigning `<id>.<lowercase-method>` as the operation ID. Keep `operations` for individual declarations. Both forms use the same validation and duplicate checks. A trailing Express `{/*splat}` additionally requires `http.optionalPath` with a distinct OpenAPI `operationId`, a description and responses for the empty path. Its documentation uses the same mounted permission selector.

1. Inventory every entry point, including HTTP aliases, HEAD, command variants, CLI, scheduled work, WebSocket and MQTT dispatch. Identify the owner and the exact effect or returned fields. Classify intentionally public and refused surfaces explicitly.
2. Generate a proposal. Review stable operation and action IDs, service, effects, resource type, scope, resolver, sensitivity, default roles, proof requirements and OpenAPI 3.2 inputs, outputs and examples. Reuse a permission only when its authority and effect match. Give a new permission a [label](../../runbooks/api-contract-playbook.md#labels), the plain name people see in Admin. Scaffolding cannot decide grants.
3. Register the owner, resolvers and adapters in [composition](../../../__backend/src/5_composition/access/foundation.mjs). Resolve the caller and target from trusted state. Use [contract dispatch](../../../__backend/src/5_composition/access/contractDispatch.mjs) and the shared AccessService. Keep the existing policy writer. Remove redundant checks only when the shared path covers the same restriction. Retain independent credential, eligibility and proof checks.
4. Test an allowed effect or exact data projection, a denied caller, a foreign target, revocation, unknown selectors and retries. Assert that refused requests disclose no protected data and perform no effect. Register the tests with the [checker](../../../scripts/access/check-api-contracts.mjs). Verify [decision and outcome correlation](../../runbooks/iam-observability.md) using `X-Request-Id`. Exclude tokens, raw payloads and tag IDs from logs.
5. Recapture the installation and review permission and role deltas, especially authority removal and new pure reads. Retire resolved allowances in the [baseline](../../../scripts/access/api-contract-baseline/). Never expand an allowance to silence a new gap. Verify the same operation through every transport and record the remaining rollout blockers.

Scoped learning preparation resolves the signed-in person's current membership before the assignment service checks draft ownership and revision. Learning media has opaque URLs for audience playback, for released assets and for legacy assets listed by ID. Every other asset is private. A private draft asset additionally requires the signed-in account's `learning.read` grant for the `learning-asset` resource and an assigned-draft or publisher check in the learning service.

The four GET and HEAD image and voice selectors declare protected access with `registeredDispatch.conditionalPolicy: learning-asset-visibility`. The compiler accepts open/session proof for this specific policy only when the inherited dispatcher attests the actual mounted `learningAssetBinding` handler and its original data projection. The guard asks the Learning use case for visibility, which is private unless a released or listed legacy record names the asset, revalidates the current household and account membership for private media, and returns 404 on visibility refusal. The OpenAPI security alternatives include anonymous access for a released or legacy asset. The `x-dayside-iam` variant and permission operation record carry the conditional policy ID. Other protected operations still require authenticated security and cannot use open proof.

### Indexing magazine contents

The [agent runtime](../../../__capabilities/agent-runtime/api.contract.yml)
registers the magazine indexer when the installation has an AI gateway
and Komga access. The three POST operations under
`/api/v1/agents/paged-media-toc/` use separate permissions.

| Operation | Permission |
| --- | --- |
| `run` | `agents.paged-media-toc.run.write` |
| `run-stream` | `agents.paged-media-toc.run-stream.write` |
| `run-background` | `agents.paged-media-toc.run-background.write` |

Indexing changes a shared library and uses personal agent memory. The access
check requires a signed-in administrator with the matching grant on their own
person ID. Supply that ID in `context.userId`. Only an optional `threadId` may
accompany it in `context`. Each thread belongs to one household, agent and
person. No role receives these grants by default. Household permission
patterns do not include personal grants.

In Warn the judge records the result without changing what the route allows.
A script name cannot stand in for the session or select a memory owner.
The two-household installation refuses credentials with no household ID.
The inventory also captures the single-household registration alongside
the profile editor. It mounts the real router with an inert Komga client
on loopback and opens no listener. No library or model is contacted.

### Browser entry declarations

The [browser owner manifest](../../../frontend/api.contract.yml) lists the SPA shells, registered screen apps and most nested Admin pages. Entry metadata records the rendered component, enclosing SetupCheck boundary, AuthGate scoped-only and legacy-boundary settings, resource type, scope and proof. Unknown gate props, unresolved spreads and unexpected component overrides leave the route unclassified. The Vite build emits the actual route and renderer inventory for installed reconciliation. Changes to the route, renderer or production availability require a matching reviewed declaration. The Admin permission explicitly permits the browser owner to reference its existing action.

The [IAM manifest](../../../__capabilities/iam/api.contract.yml) owns three pages under the Admin gate at `/admin/*`. The push check examines the source routes. The installed check reads the Vite inventory. Both check the page identity, renderer, parent and action against the same review.

| Address | Operation | Renderer | Action |
| --- | --- | --- | --- |
| `/admin/household/access/:section` | `iam.access.section` | `LegacyAccessRoute>AccessSettings` | `admin.enter` |
| `/admin/household/nfc` | `iam.household.nfc.page` | `NfcTags` | `admin.enter` |
| `/admin/developer/api-explorer` | `explorer.page` | `LegacyAccessRoute>ApiExplorer` | `explorer.view` |

The legacy shell registers Explorer under `admin.enter` before contract activation. Its compiled operation requires `explorer.view`. Without scoped sign-in, `LegacyAccessRoute` redirects to Access. The inventory records both the wrapper and its child so that swapping two pages fails review. A server without frontend assets can omit these pages. With IAM contracts enabled, a mounted IAM page with the wrong renderer or parent stops contract installation at startup. Rebuild the frontend after a renderer change before running installed checks.

The [Actions entry](access-model.md#actions-in-admin) at `/admin/access/actions` uses `browser.admin.access.actions` and `admin.enter`. The former Roles, Permissions, APIs and Views addresses keep their own IDs and checks. Both `/admin/access/roles/new` and `/admin/access/new-role` open the same editor.

An SPA entry describes navigation and its access boundary. Direct application URLs and shared screen shells do not confer permission to fetch data or perform an effect. API handlers and screen interactions authorize their own actions and targets. The entry declarations retain the installed administrator guard registration and finance entry grant editor registrations. The generic contract effect dispatcher refuses SPA selectors. The root redirect, setup-only shell, public invitation and Home Line entry have individually declared access policies. Development wrappers and the production catch-all are refused entries.

### Reproduce the inventory

Use a clean Linux checkout with dependencies installed, a built frontend and no local `.env`. Follow the [isolated setup](../../runbooks/identity-access-rollout.md#reproduce-the-synthetic-preflight). Run from the repository root. Keep captures private and run one rehearsal at a time.

```sh
node scripts/access/rehearse-installed.mjs --capture-only /tmp/api-contract-capture.json
npm run api:inventory -- --capture /tmp/api-contract-capture.json --out /tmp/api-inventory.json
npm run api:scaffold -- --owner __capabilities/iam --inventory /tmp/api-inventory.json --dry-run
npm run api:contracts:check -- --inventory /tmp/api-inventory.json
API_CONTRACT_BASELINE_REF="$(git rev-parse origin/main)" npm run api:contracts:ci -- --inventory /tmp/api-inventory.json
```

Substitute the actual inventory owner for the example. The scaffold defaults to a dry run. Use `--write` instead of `--dry-run` to create missing files and inspect reported collisions. Local checks report drift as warnings. CI blocks new omissions, invalid examples and failed tests. A missing body example is a separate `missing-example` advisory. For a body selector, the sample must select the exact variant. CI compares against the full base commit SHA and writes `/tmp/api-contract-coverage.json`. Use the pre-change base when reviewing an already merged change. The checker validates generated OpenAPI against the vendored OpenAPI 3.2 schema and compiles each payload schema using JSON Schema 2020-12. Schema validators and document-local reference resolution are reused across examples during that check, with fresh validation state for each document.

Scoped middleware capture identifies reviewed request preparation, admission and error handlers. Provider passthrough and development webhook forwarding mount an entire prefix and can receive every Node request-listener HTTP method (CONNECT uses a separate event). The inventory enumerates those methods against the Express optional suffix pattern, including when a forwarder is disabled or an upstream is unconfigured. Station room-seat creation is recorded at its concrete POST paths when the station origin is configured. These observations preserve existing runtime dispatch and carry `unboundTerminal: true`. The compiler and coverage checker report them until their terminal effect boundaries are integrated. Unreviewed scoped middleware produces an opaque inventory issue.

### Explorer simulation

Explorer can list a protected phone operation when the viewer holds its household permission, even if no phone is enrolled.
Without a target the explanation is conditional, and naming an unknown or unenrolled phone returns 404.

**Looking at** in Actions reads the saved policy and grants no authority. An Explorer link selects only a matching variant visible to the current viewer. **Load example** fills a draft locally. Sensitive examples use redacted values and may need editing before use. Simulation, authorized role assumption and sending a request are separate operations.

`POST /api/v1/admin/api-explorer/explain` evaluates a visible operation without sending the request. Supply `operationId`, `variant` and `params`. Omit `roleId` to use the current browser session or send a role ID string to simulate that role. The signed-in viewer's permissions still determine which operations and targets the Explorer can reveal.

The decision and each entry in `additionalPermissions.decisions` can include a separate `resource` with only `type` and `id`. The server reports the checked registered router or the fixed Admin app when it can safely name that target, even for a hypothetical denial. The ID uses the contract identifier grammar with a limit of 122 characters. Public operations, private identifiers, unresolved targets and unavailable decisions omit the field. A hidden or foreign target remains withheld.

For example, `{"type":"router","id":"automotive"}` identifies the service that the permission covers. A record named in the request preview can still require verification at dispatch. In that case the decision is conditional and includes `verified_resource` in `unmetConditions`.

### Explorer role assumption

With IAM contracts installed, the Explorer accepts a separately authorized `POST /api/v1/admin/api-explorer/assumption` containing `roleId`, `subjectId` (account ID), the exact `resource`, `reason` and `expiresAt` (epoch milliseconds). Grant `explorer.assume` explicitly to the authorized operator. Issuance requires recent strong proof and a current verified browser session, and the selected target and actions must be within the operator's current access. The response contains an `opaqueHandle` held in server memory. The handle expires no later than the session evidence or recent-proof boundary.

Send `X-Explorer-Assumption` on a reviewed operation to use that role within its exact target and household. The installed account adapters currently support `GET` and `HEAD /api/v1/admin/api-explorer/catalog`, where the returned permissions use the scoped role. Other paths refuse the header until their effect handlers have been reviewed for a scoped context. Device credentials, device eligibility, production harness restrictions and existing support-session limits remain independently enforced. Another account must independently approve the exact selection through a trusted server approval adapter. The current installation has no such adapter for Explorer assumptions, so cross-account issuance is refused.

Use the same issuing browser session to revoke a handle with `DELETE /api/v1/admin/api-explorer/assumption` and the header. A changed policy revision, membership, environment, expired evidence, logout or loss of delegation prevents further use. Issuance, use, refusal, expiration and revocation use the restricted audit sink. Expiration and revocation withdraw access immediately and retry a failed end audit before removing the expired or revoked handle record. A refusal before authentication records an unknown real actor. Simulation cannot issue a handle. No client should persist the handle beyond its current session.
