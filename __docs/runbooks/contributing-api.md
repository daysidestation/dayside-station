# Add an HTTP operation

[Governance guide](../reference/core/governance.md) · [API contract schema](../../__backend/src/5_composition/access/apiContract.schema.json) · [Installed verification](api-contract-playbook.md)

Follow one request from the router to its tests. Home Line lets a caller start a screen
share during a call. The mounted address is `POST /api/v1/homeline/calls/:callId/share`.
You can run the example with a simulated TV and a synthetic household. For pages,
jobs, sockets and commands, use the [other channel examples](../reference/api/README.md).

## Answer six questions before adding a route

| Decision | What to record |
| --- | --- |
| Who owns the effect? | Find the module that provides the behavior in the [owner registry](../../__contracts/api.manifest.yml). Check whether it already exposes the operation. Home Line owns starting a share even when another app opens the call. |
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
| Mutable collection | [`POST /api/v1/homeline/calls`](../../__app_modules/household/homeline/api.contract.yml) | Which resource is created, who owns it and what happens on duplicate submission? |
| Read-only collection | [`GET /api/v1/gaming/catalog`](../../__app_modules/games/party-games/api.contract.yml) | Which entries can this caller enumerate? Show empty and restricted results. |
| Singleton | [`GET /api/v1/supervision/status`](../../__app_modules/household/supervision/api.contract.yml) | Which household, user or device determines the one returned state? |
| Query | [`GET /api/v1/feed/search`](../../__app_modules/media/feed/api.contract.yml) | Specify search inputs, bounds, ordering and the treatment of unavailable results. |
| Command | [`POST /api/v1/homeline/calls/:callId/share`](../../__app_modules/household/homeline/api.contract.yml) | Check the target and grant before the effect. Specify conflict and retry behavior. |
| Stream | [`GET /api/v1/camera/:id/live/stream.m3u8`](../../__app_modules/household/camera/api.contract.yml) | Document the media type, access to related segments and disconnect behavior. |
| Webhook | [`POST /api/v1/homebot/webhook`](../../__app_modules/household/homebot/api.contract.yml) | Identify the sender, validate the request and test replay or duplicate delivery. |
| Proxy | [`GET /api/v1/proxy/plex`](../../__backend/api.contract.yml) | Bound destinations, methods and suffixes. Verify forwarded authority, errors and redaction. |
| Health check | [`GET /api/v1/arcade-game-sessions/health`](../../__app_modules/games/arcade/api.contract.yml) | Specify what is healthy, what a failure returns and what infrastructure details stay private. |

Use the owner's subject first in new addresses. Keep the client's navigation and
the server's permission decision separate from the address. A name change needs a
caller inventory, a compatibility plan, tests for old and new clients and a
verified retirement path. Existing proxy addresses illustrate forwarding behavior.

## Change the owner and its declaration together

1. Put the handler in the owner's router and call its application service. Compare
   [Home Line's router](../../__app_modules/household/homeline/server/api/homeline.mjs)
   with the `v1Routers.homeline` assembly in [app.mjs](../../__backend/src/app.mjs).
   The router sees `/calls/:callId/share`. The contract includes the entire mounted path.
2. Open the owner's [api.contract.yml](../../__app_modules/household/homeline/api.contract.yml).
   A version 1 file declares `owner` (the repository directory), `permissions` and
   `operations`. Add the operation to the existing list. For a new owner, also
   [register the file](../../__contracts/README.md) and review its activation and
   resolvers, including `reviewedServerOwners`, in [composition](../../__backend/src/5_composition/access/foundation.mjs).
   If the mount is conditional, set `installed: when-configured` and exercise both states.
3. Match the measured surface and dispatch binding. This excerpt identifies the
   operation. Use the complete entry in the owner file for its `http`, `documentation`,
   `publication`, `stability` and `sandbox` sections.

```yaml
- surfaceId: http.homeline
  channel: http
  operation: "POST /api/v1/homeline/calls/:callId/share"
  variant: ""
  operationId: homeline.share.start
  action: homeline.write
  access: protected
  registeredDispatch: {owner: homeline, kind: command, effectTarget: homeline.write}
```

Here `homeline.share.start` identifies one operation. Its `action` refers to the
household permission `homeline.write`, with `defaultRoles: []`. The permission uses
the `registered.dispatch` resolver. The command's effect target must match the
registered binding. The handler also requires a current call credential. The
[contract dispatch code](../../__backend/src/5_composition/access/contractDispatch.mjs)
and the call service protect different parts of the request. Keep both checks.

Account for implicit HEAD routes and aliases with their own IDs. For several
actions under one method and path, use a shared operation ID, distinct variants
and matching selectors. See the [NFC example](../reference/api/README.md#worked-example--one-post-with-separate-permissions)
for a write that also needs permission to read its result.

## Prove the behavior

Start with the [owner test](../../__app_modules/household/homeline/api.contract.test.mjs).
It mounts the router with [routerFixture](../../tests/_lib/api-contract/routerFixture.mjs),
reserves a synthetic call and uses its returned phone credential. Run from the root
after [installing dependencies](../../.github/CONTRIBUTING.md#development-setup).

```sh
npm run test:file -- __app_modules/household/homeline/api.contract.test.mjs
npm run governance -- --full
```

The [fixture](../../tests/_lib/api-contract/routerFixture.mjs) forces contract
enforcement and substitutes a call permission check. Its 401 and 403 results prove
the enforced path. The [server assembly](../../__backend/src/app.mjs) also handles
trusted local callers. For any prerequisite that must hold when enforcement is
disabled or warning only, keep a guard in the owner and test those modes too.

| Request in the fixture | Expected result |
| --- | --- |
| Signed out or signed in without the grant | 401 or 403 respectively, with no call to the service |
| Granted caller with the phone credential | 201 and a new share session matching the response schema |
| Missing credential or credential for the other end | 400 or 404 respectively |
| Another share already on stage | 409 with `SHARE_OPEN` |

For your operation, add the same kinds of assertions to its owner's
`api.contract.test.mjs` and run that file. Check the actual effect as well as the
response. Use [observeOutcome](../../tests/_lib/api-contract/observeOutcome.mjs)
on each required scenario and register the exact ID, test file, full test name,
assembly and expected observations in [mounted evidence](../../scripts/access/mounted-evidence.json).
Look up `homeline.share.start` for `positive: [201]`, `denied: [403]` and
`invalid-context: [401]`. Include [additional applicable scenarios](api-contract-playbook.md#operation-evidence-and-ci)
such as a conditional prerequisite or an unavailable upstream.

## Verify what the tests covered

For an example with both GET and HEAD, follow the [screen reports and pictures](../../tests/isolated/composition/backendContract.hardware.test.mjs).
The test submits each request to the mounted router. It checks that neither
reader runs for a signed-out or denied caller. It also checks the response when
the service is unavailable. Each method and path records its own four outcomes.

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
directory. Substitute your owner for Home Line.

```sh
npm run api:scaffold -- --owner __app_modules/household/homeline --inventory "$work/inventory.json" --dry-run
npm run api:contracts:check -- --inventory "$work/inventory.json"
```

An existing contract appears under `collisions`. Find the new route in `proposals`.
Merge the relevant entry by hand. Replace `access: unresolved` with a reviewed
decision, complete the tests, commit and recapture. For a new owner, the
[scaffold's write mode](api-contract-playbook.md#2-scaffold-the-owner) can create
the missing files. Its generated tests are placeholders.

## Know what each check catches

- **Commit and push.** Governance compares tracked declarations with the registry.
  Both modes expand variants and validate the native schema, IDs, permission references,
  access decisions and documentation. Both compare leading `/api/v1/admin`
  addresses with the destination. A new method, identity or address fails
  `audience-first`. Existing identities stay visible for compatibility review.
  On a committed change, repeat the push check with
  `npm run api:contracts:baseline -- --ref HEAD --base origin/main` against the
  pre-change destination. For `unreviewed-permission-change`, inspect grants and
  role changes before [updating the reviewed snapshot](api-contract-playbook.md#5-test-recapture-and-inspect-discovery).
- **Installed comparison.** Local warnings can exit successfully. For a new
  `missing-declaration`, compare the mounted method, path and selector with the
  proposed entry. For `uncaptured-declaration`, verify installation conditions
  and check whether the disposable fixture actually mounted your route.
- **Architecture CI.** The [API job](../../.github/workflows/architecture.yml) runs
  by default unless `DAYSIDE_IAM_CONTRACTS` is `0`. When enabled, it blocks new omissions, unresolved proposals and missing required evidence.
  Reproduce the contract comparison with
  `npm run api:contracts:ci -- --inventory "$work/inventory.json"`.
  Check the exact ID, including `~variant` where applicable, in the
  [coverage reports](../reference/api/README.md#inventory-and-verification).
  Confirm documentation coverage separately from the owner test.
- **Runtime.** With contracts enabled and enforced, an undeclared route returns
  403 before the handler runs. [Warning mode, disabled contracts and whole-prefix middleware](../reference/iam/api-contracts.md#routes-without-a-contract)
  behave differently. Verify the intended installation and caller before release.
