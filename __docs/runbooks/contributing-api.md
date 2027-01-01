# Add an HTTP operation

[Governance guide](../reference/core/governance.md) · [API contract schema](../../__backend/src/5_composition/access/apiContract.schema.json) · [Installed verification](api-contract-playbook.md)

Follow one request from the router to its tests. A household member can challenge
another member's result with `POST /api/v1/economy/reviews/:id`. Economy owns the
review decision even when the original score comes from Fitness. For pages,
jobs, sockets and commands, use the [other channel examples](../reference/api/README.md).

## Answer six questions before adding a route

| Decision | What to record |
| --- | --- |
| Who owns the effect? | Find the module that provides the behavior in the [owner registry](../../__contracts/api.manifest.yml). Check whether it already exposes the operation. Follow the action to its saved state. Use the providing capability when an app only displays or starts the action. |
| How will callers find it? | Lead with the provider's subject under `/api/v1/`. Keep caller roles in access policy. Record the method, mounted path, surface, stable operation ID and variant. Check clients and aliases before moving any existing route. |
| What can change? | List every read, write and external effect. Reuse a permission only if the authority and effects match. Record the resolver, target, scope, caller kinds, surfaces, proof and explicit default roles. Review inherited grants too. |
| Who can do it? | Choose protected, public or refused. For protected operations, verify the target against trusted state and check every prerequisite before disclosure or mutation. For public or refused HTTP operations set `action: null` and give a reason. |
| What crosses the wire? | Document parameters, request, success and error responses with schemas and synthetic examples. Match actual security schemes. Give the operation a title, summary, resource and group. Decide publication, stability and sandbox support separately. |
| What proves it? | List the installs where the route should exist. Specify who succeeds, who is refused and what must remain unchanged. Cover wrong targets, malformed input, conflicts and dependency failures where applicable. |

## Choose the operation and its owner

Trace the handler to the record it reads or changes. The record's owner provides
the API even when another app presents the screen. Call other owners through their
public interfaces. If a handler reaches directly into two owners' stores, separate
the effects and review each permission. A vendor, device or caller role alone
does not establish ownership.

Use this table for design review. The examples are existing mounted addresses.
These classes describe behavior and do not add a field to the contract schema.

| Class | Example in its owner contract | What to decide and test |
| --- | --- | --- |
| Mutable collection | [`POST /api/v1/media/my-displays`](../../__app_modules/media/media-library/api.contract.yml) | Which resource is created, who owns it and what happens on duplicate submission? |
| Read-only collection | [`GET /api/v1/economy/reviews`](../../__app_modules/money/economy/api.contract.yml) | Which entries can this caller enumerate? Show empty and restricted results. |
| Singleton | [`GET /api/v1/supervision/status`](../../__app_modules/household/supervision/api.contract.yml) | Which household, user or device determines the one returned state? |
| Query | [`GET /api/v1/feed/search`](../../__app_modules/media/feed/api.contract.yml) | Specify search inputs, bounds, ordering and the treatment of unavailable results. |
| Command | [`POST /api/v1/economy/reviews/:id`](../../__app_modules/money/economy/api.contract.yml) | Check the target and grant before the effect. Specify conflict and retry behavior. |
| Stream | [`GET /api/v1/camera/:id/live/stream.m3u8`](../../__app_modules/household/camera/api.contract.yml) | Document the media type, access to related segments and disconnect behavior. |
| Webhook | [`POST /api/v1/homebot/webhook`](../../__app_modules/household/homebot/api.contract.yml) | Identify the sender, validate the request and test replay or duplicate delivery. |
| Proxy | [`GET /api/v1/proxy/plex`](../../__backend/api.contract.yml) | Bound destinations, methods and suffixes. Verify forwarded authority, errors and redaction. |
| Health check | [`GET /api/v1/arcade-game-sessions/health`](../../__app_modules/games/arcade/api.contract.yml) | Specify what is healthy, what a failure returns and what infrastructure details stay private. |

Use the owner's subject first in new addresses. Keep the client's navigation and
the server's permission decision separate from the address. A name change needs a
caller inventory, a compatibility plan, tests for old and new clients and a
verified retirement path. The proxy and health-check rows show existing behavior
and need naming review. For new code, put media forwarding under the capability
responsible for the content. Name the resource being checked so that service
availability cannot be confused with personal health data.

## Resolve ownership before choosing a path

The registry describes the current installation. An existing path may be kept
for compatibility. When adding functionality, first identify the durable record
or external effect and trace it through the router, service, port and adapter.
A thin application keeps its presentation. For example, Home Line starts a share
from its screen, while Calling owns the call state.

| Effect | Responsible area | Boundary to check |
| --- | --- | --- |
| Register, power or control hardware, change TV volume, manage screen sessions, set kiosk cooldowns or read battery and signal levels | Devices | Device Dispatch owns tag and trigger handling and sending to a screen. Bluetooth Controls owns controller pairing. |
| Change roles, household membership privileges or administrator authority | IAM | Profile fields belong to household identity. |
| Set connection details or credentials, restart the station, reset a demo or operate a virtual demo device | Backend | The capability that uses a connection owns its own actions. |
| List jobs or trigger a scheduled run | Backend scheduler | The job's output determines the job owner. Harvested source records and current snapshots belong to Lifelog. Review a second application write separately. |
| Relay media or send notifications | Content Catalog for media, Notifications for delivery across platforms | Keep the provider behind its adapter. |
| Read weekly measures or per-app AI usage costs | Measures for weekly records, AI Gateway for metered AI usage | Trace the source of each value. |

Check the [owner registry](../../__contracts/api.manifest.yml) before importing a module.
Devices, AI Gateway, Feedback, Cost Ledger, Weather and Scanning are design destinations
where a separate implementation may still be pending. Coordinate with the existing
owner before extracting one. Naming a destination grants no authority. Choose a
documentation area by where a visitor would look first. Reserve platform for
operations with no visitor-facing subject.

## Change the owner and its declaration together

1. Put the handler in the owner's router and call its application service. Compare
   [Economy's router](../../__app_modules/money/economy/server/api/economy.mjs)
   with the `v1Routers.economy` assembly in [app.mjs](../../__backend/src/app.mjs).
   The router sees `/reviews/:id`. The contract includes the entire mounted path.
2. Open the owner's [api.contract.yml](../../__app_modules/money/economy/api.contract.yml).
   A version 1 file declares `owner` (the repository directory), `permissions` and
   `operations`. Add the operation to the existing list. For a new owner, also
   [register the file](../../__contracts/README.md) and review its activation and
   resolvers, including `reviewedServerOwners`, in [composition](../../__backend/src/5_composition/access/foundation.mjs).
   If the mount is conditional, set `installed: when-configured` and exercise both states.
3. Match the measured surface and dispatch binding. This excerpt identifies the
   operation. Use the complete entry in the owner file for its `http`, `documentation`,
   `publication`, `stability` and `sandbox` sections.

```yaml
- surfaceId: http.economy
  channel: http
  operation: "POST /api/v1/economy/reviews/:id"
  variant: ""
  operationId: economy.reviews.by-id.post
  action: economy.reviews.write
  access: protected
  registeredDispatch: {owner: economy, kind: command, effectTarget: economy.reviews.write}
```

Here `economy.reviews.by-id.post` identifies one operation. Its `action` refers to
the household permission `economy.reviews.write` with `defaultRoles: []`. A browser
account must present a session. The permission uses the `registered.dispatch`
resolver. The effect target must match the [registered binding](../../__backend/src/5_composition/access/contractDispatch.mjs).
The handler checks membership and passes the authenticated reviewer to the service.
A member cannot challenge their own result. The owner contract separately withholds
publication pending review. Running the route does not release it for general use.

Account for implicit HEAD routes and aliases with their own IDs. For several
actions under one method and path, use a shared operation ID, distinct variants
and matching selectors. See the [NFC example](../reference/api/README.md#worked-example--one-post-with-separate-permissions)
for a write that also needs permission to read its result.

## Prove the behavior

Start with the [Economy contract test](../../__app_modules/money/economy/api.contract.test.mjs).
Its fixture mounts the router with enforced access rules and simulated household members.
It lists Fitness reviews to obtain a real review ID and submits
`{"context":"fitness","action":"challenge"}`. Run from the repository root
after [installing dependencies](../../.github/CONTRIBUTING.md#development-setup).

```sh
npm run test:file -- __app_modules/money/economy/api.contract.test.mjs
npm run governance -- --full
```

| Request in the fixture | Expected result |
| --- | --- |
| Signed out | 401 |
| Learner challenges their own result | 403 |
| Peer uses the wrong activity context | 409 |
| Signed peer challenges the Fitness result | 200 with `{"state":"disputed"}` |
| Review service absent | 503 |

For your operation, add the same kinds of assertions to its owner's
`api.contract.test.mjs` and run that file. Check the actual effect as well as the
response. Use [observeOutcome](../../tests/_lib/api-contract/observeOutcome.mjs)
on each required scenario and register the exact ID, test file, full test name,
assembly and expected observations in [mounted evidence](../../scripts/access/mounted-evidence.json).
Look up `economy.reviews.by-id.post` for `positive: [200]`, `denied: [403]` and
`invalid-context: [401]`, plus `unavailable: [503]`. Include [additional applicable scenarios](api-contract-playbook.md#operation-evidence-and-ci)
such as a conditional prerequisite or an unavailable upstream.

## Trace a command through its reference

For a non-HTTP example, follow `cli.device.hold`. The
[CLI implementation](../../tools/cli/commands/device.mjs) parses the arguments.
The [tools contract](../../tools/api.contract.yml) names the operation, action,
dispatch owner, effect target and delegated authority. The
[Admin dispatch reference](../../__capabilities/iam/server/application/dispatchReference.mjs)
describes the accepted arguments, successful result and refusals. Add each
command there so Admin can explain how to use it. A rendered reference gives
the reader no grant.

Test the command with a fake device and exercise the actual installed command
selector with synthetic operator identities. The operator test covers signed-out
access, the matching grant, a refusal and an unavailable grant. Verify its
individual observations against the evidence registry. Run the reference test
to catch a missing mapping even when the command and contract already agree.

```sh
npm run test:file -- tests/unit/cli/commands/device.test.mjs tests/isolated/api/access/scopedCli.test.mjs scripts/access/reference-links.test.mjs
```

## Verify what the tests covered

For an example with both GET and HEAD, follow the [screen reports and pictures](../../tests/isolated/composition/backendContract.hardware.test.mjs).
The test submits each request to the mounted router. It checks that neither
reader runs for a signed-out or denied caller. It also checks the response when
the service is unavailable. Each method and path records its own four outcomes.

The [registry](../../scripts/access/mounted-evidence.json) can list additional
test files under `testFiles`. Each name refers to a nonempty JSON array under
`scripts/access/mounted-evidence/`. For example, [account selectors](../../scripts/access/mounted-evidence/account-selectors.json)
lists fixed cases for School, Fitness, Piano and Chess. Keep each case in one
place. Both current and historical checks read the named files from the same
revision as the index.

A 403 can also come from an earlier middleware or a missing participant.
For a shared fixture such as [Fitness](../../__app_modules/wellness/fitness/api.contract.test.mjs),
the [account refusal helper](../../tests/_lib/api-contract/observeAccountRefusals.mjs)
checks the selected operation and the authorization decision for the same request.
When a room guard stops the request before selection, test that guard separately.
Do not count its response as proof for each route behind it.

To list gaps for a committed revision, fetch the full history, then run the
[scenario report](../../scripts/access/operation-evidence-report.mjs) from that checkout.

```sh
node scripts/access/operation-evidence-report.mjs --ref "$(git rev-parse HEAD)" > /tmp/mounted-scenarios.json
```

`allocated` counts scenarios with a named test. `historicalResiduals` lists gaps
carried forward from the original inventory. Resolve entries in `unallocated`
by exercising the real route and registering the assertion. Without a result
artifact every outcome is unobserved. To count verified results, add
`--artifact "$work/api-evidence.json"` using the trusted Architecture artifact
from that same commit. Check its native completion and exit status as well.
To include the governance report, add `--full --base "$(git rev-parse HEAD^)"`
or use the full SHA from before your change for a multi-commit comparison.

## Reconcile a new route with its contract

On Linux, follow the [disposable capture steps](api-contract-playbook.md#1-capture-the-installed-surface)
at the committed revision you want to check. Use the resulting private `$work`
directory. Substitute your owner for Economy.

```sh
npm run api:scaffold -- --owner __app_modules/money/economy --inventory "$work/inventory.json" --dry-run
npm run api:contracts:check -- --inventory "$work/inventory.json"
```

An existing contract appears under `collisions`. Find the new route in `proposals`.
Merge the relevant entry by hand. Replace `access: unresolved` with a reviewed
decision, complete the tests, commit and recapture. For a new owner, the
[scaffold's write mode](api-contract-playbook.md#2-scaffold-the-owner) can create
the missing files. Its generated tests are placeholders.

## Know what each check catches

For a committed change, save the destination's full SHA in `base_revision`.
Use `base_revision=$(git rev-parse origin/main)` while that ref still points
to the pre-change commit. After a push, use the original push event's
`before` SHA. Comparing the candidate to itself hides changes.

- **Commit and push.** Governance compares tracked declarations with the registry.
  Both modes expand variants and validate the native schema, IDs, permission references,
  access decisions and documentation. Both compare leading `/api/v1/admin` and `/api/v1/dev`
  addresses with the destination. A new method, identity or address fails
  `audience-first`. Existing identities stay visible for compatibility review.
  Review vendor and hardware names, synonyms, duplicated effects and whether
  the declared owner really controls the record. A schema cannot determine these.
  Repeat the push check with
  `npm run api:contracts:baseline -- --ref HEAD --base "${base_revision:?Set the pre-change SHA}"`.
  For `unreviewed-permission-change`, inspect grants and
  role changes before [updating the reviewed snapshot](api-contract-playbook.md#5-test-recapture-and-inspect-discovery).
- **Installed comparison.** Local warnings can exit successfully. For a new
  `missing-declaration`, compare the mounted method, path and selector with the
  proposed entry. For `uncaptured-declaration`, verify installation conditions
  and check whether the disposable fixture actually mounted your route.
- **Architecture CI.** The [API job](../../.github/workflows/architecture.yml) runs
  by default unless `DAYSIDE_IAM_CONTRACTS` is `0`. When enabled, it blocks new omissions, unresolved proposals and missing required evidence.
  Reproduce the installed comparison with the same destination. Omitting
  `API_CONTRACT_BASELINE_REF` skips the historical role comparison.

  ```sh
  API_CONTRACT_BASELINE_REF="${base_revision:?Set the pre-change SHA}" \
    npm run api:contracts:ci -- --inventory "$work/inventory.json"
  ```

  To replay [operation evidence](api-contract-playbook.md#operation-evidence-and-ci),
  use that same SHA for every comparison and collect the reports in `$work`.
  Check the exact ID, including `~variant` where applicable, in the
  [coverage reports](../reference/api/README.md#inventory-and-verification).
  Confirm documentation coverage separately from the owner test.
- **Runtime.** With contracts enabled and enforced, an undeclared route returns
  403 before the handler runs. [Warning mode, disabled contracts and whole-prefix middleware](../reference/iam/api-contracts.md#routes-without-a-contract)
  behave differently. Verify the intended installation and caller before release.
