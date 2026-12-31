# How IAM enforces API contracts

[Identity and access management](README.md) · [Permission matrix](permission-matrix.md) · [Policy administration](administration.md)

Use this page to decide which checks apply on an installed station and how to roll them out. For a new or changed operation, start with the [API contributor reference](../api/README.md) and its [exit checklist](../api/README.md#exit-checklist).

A declaration describes the intended access rule. Installation determines whether the station uses it. IAM evaluates the actual caller, proof, policy and target at request time. Publication controls what a reader can see in the public reference. Publishing an operation grants no access.

## Deployment settings

For a new installation, leave the backend setting unset until you have reviewed the rollout conditions below. The Architecture workflow checks contracts by default. Set the GitHub Actions repository variable to `0` to pause that job. The repository variable has no effect on the running station.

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

The static API reference can show examples without a running station. A browser sandbox uses synthetic state isolated to its tab. Its simulated roles cannot authorize requests on an installed station. Keep execution disabled for unsupported operations and for missing or incompatible workers. See [publication and sandbox support](../api/README.md#publication-and-sandbox-support).

For a separate **server-backed demonstration**, use a disposable household and limited credentials. Keep production identities, secrets and harness powers out of public UAT.

The [browser entry point](../../../frontend/src/main.jsx) uses client-side routing. Serve the built `frontend/dist` assets and send browser navigation requests for application paths to `index.html`. Route API and WebSocket traffic to a backend and preserve its errors. An S3 404 on a direct application URL happens before IAM evaluation.

| Browser path | Dependency |
| --- | --- |
| `/admin` | Admin session through `AuthGate` |
| `/library` | `PhoneServiceAuth` |
| `/screen/museum` | Screen configuration from `/api/v1/screens/museum` and WebSocket connectivity |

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

Check the [evidence for the exact revision](../api/README.md#inventory-and-verification) before changing enforcement. In the permission matrix, inspect the default role selections, exclusions, proof and target for each required permission. Compare the [warning decisions with enforcement](warning-mode.md#what-warnings-cannot-tell-you) and investigate any mismatch.

A successful run can still contain historical missing scenarios or reviewed exceptions. Check [installed scenario evidence](enforcement.md) and [outstanding rollout work](pending.md) before moving a household from `warn` to `enforce`.

## Adding or changing an operation

Follow the [contract authoring steps](../api/README.md#from-handler-to-checked-action). Check the [activation conditions](#deployment-settings) and any route-specific restrictions before rollout. The full server registry also includes the reviewed [proxy contracts](../../../__backend/api.contract.yml) when contracts are enabled.

### Learning asset visibility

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

Open [Actions → Pages](/admin/access/actions?mode=pages) to see which gate, renderer and permission apply to a page. The [browser manifest](../../../frontend/api.contract.yml) and [IAM manifest](../../../__capabilities/iam/api.contract.yml) own the declarations. Follow the [browser entry checks](../api/README.md#browser-entry-checks) when changing navigation.

The legacy shell registers Explorer under `admin.enter` before contract activation. Its compiled operation requires `explorer.view`. Without scoped sign-in, `LegacyAccessRoute` redirects to Access. The inventory records both the wrapper and its child so that swapping two pages fails review. A server without frontend assets can omit these pages. With IAM contracts enabled, a mounted IAM page with the wrong renderer or parent stops contract installation at startup. Rebuild the frontend after a renderer change before running installed checks.

The [Actions entry](access-model.md#actions-in-admin) at `/admin/access/actions` uses `browser.admin.access.actions` and `admin.enter`. The former Roles, Permissions, APIs and Views addresses keep their own IDs and checks. Both `/admin/access/roles/new` and `/admin/access/new-role` open the same editor.

An SPA entry describes navigation and its access boundary. Direct application URLs and shared screen shells do not confer permission to fetch data or perform an effect. API handlers and screen interactions authorize their own actions and targets. The entry declarations retain the installed administrator guard registration and finance entry grant editor registrations. The generic contract effect dispatcher refuses SPA selectors. The root redirect, setup-only shell, public invitation and Home Line entry have individually declared access policies. Development wrappers and the production catch-all are refused entries.

### Reproduce the inventory

See [inventory and verification](../api/README.md#inventory-and-verification) for the reports and the [contract playbook](../../runbooks/api-contract-playbook.md#1-capture-the-installed-surface) for the disposable capture procedure.

### Explorer simulation

A [documentation handoff](../../../frontend/src/modules/Admin/Explorer/docsHandoff.mjs) passes only the exact operation ID, including its variant, in the `operation` query parameter. Sign in on the station. Explorer checks the visible catalog and requires confirmation and a separate Send action for a linked request. It warns when revisions differ or cannot be verified. A link back requires matching trusted revisions and a published ID.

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
