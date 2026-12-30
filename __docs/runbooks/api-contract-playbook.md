# API contract contributor playbook

See the [API contributor reference](../reference/api/README.md) for permission design, tested examples and the exit checklist.

Follow this workflow when adding, changing or retiring an HTTP operation or non-HTTP dispatch. The owner-local manifest drives permission and API discovery. See the [contributor map](../reference/core/project-layout.md), [manifest schema](../../__backend/src/5_composition/access/apiContract.schema.json) and [permission matrix](../reference/iam/permission-matrix.md).

## 1. Capture the installed surface

Work in a clean Linux checkout with dependencies installed and the frontend built. Keep installed configuration, credentials, household data, device connections and `.env` outside this checkout. Use the native build dependencies listed in the [Architecture workflow](../../.github/workflows/architecture.yml).

```sh
npm ci --legacy-peer-deps --no-audit --no-fund
npm ci --prefix __backend --legacy-peer-deps --no-audit --no-fund
npm ci --prefix frontend --legacy-peer-deps --no-audit --no-fund
node tools/scripts/setup-owner-dependencies.mjs
npm run build --prefix frontend
```

Capture against the outbound-fenced disposable installation prepared by the existing rehearsal harness. It uses loopback ports 23113–23116. Run one installed capture at a time.

Use a private folder for these files. Other work on the same machine may use the default `/tmp/api-inventory.json`, so always pass `--inventory`.

```sh
work=$(mktemp -d)
node scripts/access/rehearse-installed.mjs --capture-only "$work/capture.json"
npm run api:inventory -- --capture "$work/capture.json" --out "$work/inventory.json"
node scripts/access/reconcile-inventory.mjs --capture "$work/capture.json" --out "$work/api-reconciliation.json"
```

The harness starts the server four times: contracts disabled, starter, reviewed NFC, and once more with [every optional feature set up](../../scripts/access/preflight/configured.mjs) in the synthetic household, because many routes exist only when a feature is configured. It then adds the few routers that only a one-household server mounts, which it assembles without starting a server. The saved capture is this union, so a row alone does not prove that your kind of installation has the operation. `assemblies` names the servers that mounted each one: `disabled`, `starter`, `reviewed`, `configured` or `single`. The harness removes the installation afterward. When you add a feature that needs a setting before its routes appear, set it up in that file too. A capture takes about two minutes.

Inspect the inventory's `rows`, `issues`, `coverage`, `ownerIndex` and `counts`. `counts.distinct` gives separate totals for operations, variants, owners and mounts, and for operations only a one-household server has. Each row identifies a surface, channel, literal operation, variant, action, source and owner. Use the registered owner root rather than deriving directory names from route labels. Review duplicate, opaque, unmounted and unmapped observations.

### Reconcile the five assemblies

Run the comparison at the capture revision with history through `ea7b0546fe`. The Architecture workflow includes `api-reconciliation.json` in the contract coverage artifact. Keep the original capture private. The report lists only operation metadata, owner totals, changes and differences. It excludes household data, request examples and grants.

Each row pairs its Admin ID (including `~variant`) with surface, channel, literal operation and selector. Inspect `assemblies` for the revision and UTC capture time and each row’s assembly entry for actual installation, Admin status, binding and publication IDs. A conditional declaration can be absent or mounted. An unchecked route keeps its declared access. The disabled server publishes no compiled operations. Starter leaves phone dispatch pending review. The single-household supplement runs without an Admin server. Admin lists declarations even when a feature is absent. HTTP publication uses the compiler’s unfiltered OpenAPI document including optional path IDs. WebSocket, job, CLI and protected view publication uses the permission catalog’s primary operation lists. Public and refused views use the dispatch catalog lookup. Each checked row records its publication source. Viewer-specific visibility requires a separate Explorer check.

Review `changes` against the 56-owner audit and `differences` for open discrepancies. Missing history leaves the saved owner totals available but blocks completion. A missing assembly, invalid declaration, opaque survey or unmatched record also exits nonzero. Resolve the affected owner’s entries and recapture. An empty startup log cannot establish coverage.

## 2. Scaffold the owner

Use the owner ID or registered owner directory. For example, the NFC dispatch capability owns its canonical native contract. Run the same commands with `--owner __backend` for a backend-owned route.

```sh
npm run api:scaffold -- --owner __capabilities/device-dispatch --inventory "$work/inventory.json" --dry-run
npm run api:scaffold -- --owner __capabilities/device-dispatch --inventory "$work/inventory.json" --write
```

The scaffold and checker require populated installed inventory and default to `/tmp/api-inventory.json`. When the owner already has a manifest, write mode writes nothing and lists both files under `collisions`. `proposals` then holds every operation of that owner, so search it for the new path or variant.

Dry-run reports the proposed files, their sources, collisions and skipped operations. Write mode creates only absent `api.contract.yml` and `api.contract.test.mjs` files, grouped by registered owner directory. It preserves existing files byte for byte. Merge proposals manually into existing declarations and integration tests. Generated operations have stable proposed IDs and `access: unresolved`, with the permission, resolver, scope, effects and default-role decisions left for review. The generated tests are TODOs. Stubs cannot pass CI or execute unguarded through contract dispatch.

With contracts enforced, the server refuses a route that no contract declares with 403 and logs `access.contracts.undeclared_routes` at startup. With contracts off, such a route runs under whatever check its router has, or none. The contract check catches it in both cases.

An incomplete native selector registry can block the reviewed installation at compilation. In this case use the last valid isolated capture to scaffold the owner and complete the handler, selector and declarations together before recapturing.

## 3. Decide and document the mapping

Keep one owner-local manifest with `version: 1`, `owner`, `permissions` and `operations`. Follow each operation through the following decisions.

1. Assign a stable `operationId`. Record the actual mounted `surfaceId`, `channel`, literal method/path or non-HTTP selector, and `variant`. Aliases use distinct HTTP operation IDs. Multiple commands behind one method/path share one OpenAPI operation ID and each has a distinct selector and action. Declare implicit HEAD mounts and their real effects. HEAD responses have no content body.
2. Map the operation to its IAM permission ID (`action`). Reuse an existing action when its semantics and authority match. Declare a stable `serviceId` and the action's complete semantic `effects`. A POST can be a pure read and a GET can execute a command. List every effect an action can perform. When multiple owners use the same action, maintain one canonical permission with reviewed `sharedWith` and `permissionRef`.
3. Verify `resourceType`, `scope` (`person`, `household` or `system`) and the resolver against the actual dispatch target. Use a composition-registered resolver for native contract dispatch. Existing checked handlers may use `resolver: registered.dispatch` when the captured mounted and registered binding match exactly, including the data `projectionId` or command `effectTarget`. Runtime identity, resource, proof, authority and relationship come from verified context. Request parameters select a target for verification.
4. Set `defaultRoles` explicitly. Use `[]` for sensitive permissions and permissions outside household scope. Check the [permission matrix](../reference/iam/permission-matrix.md) for membership, inheritance and pattern eligibility. A separate policy grant to a role stays with that role. A read selection requires every effect to be `read`. Verify authority, membership, target, credentials and proof independently of any grant.
5. Classify access as `protected`, `public`, `refused` or `unresolved`. A protected operation references its permission. Deliberately public HTTP operations have no permission grant, an explicit reason and no required security scheme. A refused declaration records the intended refusal. Document actual supported security schemes, request and response shapes, status-specific refusals and synthetic examples. Unresolved decisions must be reviewed before registration. Add `installed: when-configured` to an operation whose route is mounted only after a feature is set up. A server without the feature then starts and logs `access.contracts.not_installed`. The contract check still requires the full capture to contain it, and reports `uncaptured-declaration` when it does not. Keep household data and live credentials out of examples, capture files and logs.

The [NFC manifest](../../__capabilities/device-dispatch/api.contract.yml) shows the structure. The household read permission requires administrator authority alongside its reviewed defaults.

```yaml
version: 1
owner: __capabilities/device-dispatch
permissions:
  - id: nfc.household.read
    label: See the household tags
    serviceId: nfc
    resourceType: household
    scope: household
    resolver: nfc.household
    effects: [read]
    callerKinds: [account]
    surfaces: [browser]
    proof: [session]
    authority: admin
    defaultRoles: [admin, owner]
    sensitive: false
operations:
  - surfaceId: http.household
    channel: http
    operation: POST /api/v1/admin/household/nfc
    variant: read
    action: nfc.household.read
    operationId: nfc.household
    access: protected
    selector: {in: body, name: op, value: read}
    http:
      security: [{session: []}]
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              required: [op]
              properties:
                op: {type: string, enum: [read]}
      responses:
        '200': {description: NFC list or detail}
        '401': {description: Session required}
        '403': {description: Access refused}
```

Use the complete owner manifest for the shared HTTP schema and examples across read, map and remove.

### Labels

Every permission has a `label`, the name Actions shows alongside its ID. It is required, 3 to 60 characters, and a manifest without one is refused with the permission named.

- Read the operations that use the permission, including those that list it under `additionalActions`, then write a verb and its object: "See the household tags", "Map a tag on a phone". Use sentence case and no full stop, and aim for under 40 characters.
- Promise what the operations do, no more and no less. If a read permission also changes something, say so: "See and start a piano speaker repair".
- Write "your own" only when the code limits the permission to the signed-in person. If a parent or a shared screen can use it for somebody else, write "a person's".
- Avoid code words, IDs and the names of people or rooms. Start test tools with "Test tools:" and operator commands with "Command line:".
- Make each label unique. Permissions that differ in scope need labels that show the difference: "Map a tag on a phone" and "Map a household tag".

A label is only a name. It takes no part in an access decision and isn't in the reviewed baseline, so changing one needs no baseline update. It is part of the [catalog version](iam-observability.md).

### Access cases

| Case | Example | Review |
| --- | --- | --- |
| Restricted roles | `nfc.household.map` | Independent adult administrator authority, verified household and current browser session. Map and remove additionally authorize `nfc.household.read` before mutation and disclosure. |
| Device proof and no default | `otp.cards.enroll` | Verified enrolled device and owner, explicit grants and a fresh single-use biometric proof. Provisioning is restricted from ordinary role selection and Explorer execution. |
| Mandatory limit | `tablet.escape.request` | Verified tablet and owner, parent code or verified phone approval, state-gate rules. A broad allow cannot override mandatory limits. |
| Public | `/call` in the frontend manifest | Deliberate public browser entry with an explicit reason. The calling API and signalling have independent checks. |
| Conditional proof | `POST /api/v1/device/station/redeem` | Secure station ingress and the original embedded claim check. `security: [{}]` describes proof in the body, only for checked conditional policy exceptions. |
| Refused | A mounted fixed refusal in the backend contract | Verify the intentional response without an executable action. |
| Unresolved | A generated proposal | Complete the unknown decisions before installing the contract. |

For phone NFC administration, retain the enrolled phone, NFC-admin eligibility, verified owner, device and owner grants, lock-state and configured signing requirements. The browser route uses household authority. Shared execution infrastructure evaluates proof and mandatory restrictions for each transport.

For WebSocket, jobs or CLI dispatch, use the actual channel and selector from capture. The [backend manifest](../../__backend/api.contract.yml) describes WebSocket session, subscription, queue command and delivery bindings independently. For example, `publish media:command` on `browser-socket` uses the checked `media.queue` effect. Delivery uses a real projection for the verified current recipient and subscription. The delegated job `fitness:recap-sweep` uses `job.run` with an exact `job.fitness.recap-sweep` effect and registered scheduler authority. [Local operator commands and delegated jobs](../reference/iam/workloads.md) require independently verified workload authority, source, scope and credential. They use their own selector and shared authorization infrastructure.

## 4. Add, change and retire NFC variants

The browser NFC router at `__backend/src/4_api/v1/routers/admin/nfc.mjs` registers its selector map with `registerHttpSelectors`. The checked `householdAdapter` and `nfc.household` resolver are in `__backend/src/5_composition/access/deviceDispatch.mjs`. The canonical declaration is in `__capabilities/device-dispatch/api.contract.yml`.

For a new variant, implement the bounded action and register its selector. Add its permission and another operation entry at the same method and URL. Keep `operationId: nfc.household` and distinct `variant`, `action` and body selector. All variants share identical HTTP fields. Extend the shared `op` enum and include a body example for each selector. Record secondary permissions using `additionalActions` and enforce them in the adapter. Protect new variants in both enabled and disabled modes when their required check exists only in compiled dispatch.

Actions lists the **Main permission** separately from **Also needs**. A reviewed condition can limit when an extra permission applies. The only accepted annotation is `additionalActionConditions: {nfc.tags.read: tag_lookup}` on the unvarianted `nfc.taps` operation in the device-dispatch manifest. Keep `nfc.tags.read` in `additionalActions`. The schema checks the owner, surface, method, address, operation ID, primary action and secondary reference. Actions shows **Looking up a tag first also needs** for this condition. Dispatch still checks the secondary permission wherever the adapter asks for it. Test both the ordinary action and denial of inspection on a phone whose owner lacks read access.

For a changed variant, keep the stable ID when its meaning stays the same. Update the executed code, selector, schemas, semantic effects and reviewed authorization constraints together. Review any wider scope, privilege or effect change explicitly.

For retirement, remove the mounted selector and handler, declaration and schema value together. Check all remaining operations and secondary references before removing a permission. Remove its entry from `scripts/access/api-contract-baseline/` too. A leftover entry appears only in `permissionDeltas` and is not an error. Check persisted grant compatibility before removing an action ID. Retire an exact legacy allowance only when its gap has been resolved.

## 5. Test, recapture and inspect discovery

Replace generated TODOs with mounted allow/deny tests. Use the existing [owner contract verifier](../../tests/_lib/api-contract/) for registered dispatch or the NFC composition test for native adapters. Assert actual accepted payloads and effects, denied requests without protected data or side effects, invalid proofs, foreign targets and stale/revoked authorization where applicable. Validate real JSON using `validateApiPayload` and the OpenAPI 3.2 document with `validateApiDocument`. Verify effects semantically, including read-only POSTs and mutating GET/HEAD routes. Keep synthetic observer roles and test grants in isolated fixtures.

```sh
npm run test:file -- tests/isolated/composition/nfcContract.test.mjs
npm run test:file -- tests/isolated/composition/iamCatalog.test.mjs
```

If you implement or change an owner-local test, run `npm run test:file -- <path>` for that file. The backend owner uses this command.

```sh
npm run test:file -- __backend/api.contract.test.mjs
```

When you push changes under `__backend/src/4_api/` or `__backend/src/5_composition/access/`, the local hook also runs the nearest owner contract test. A binding change alone can bring another operation into the mounted test. Cover its real reads or effects and any refused requests before updating the expected count. The installed comparison still runs in CI.

Run `npm run api:contracts:baseline -- --ref HEAD --base origin/main` to reproduce the local check for a committed branch tip. The pre-push hook checks each tip against its own reviewed permissions and compares gap allowances with the destination branch. Use a checkout with the same parser, schema and authority rules as the pushed revision. The check reads Git objects and needs neither a capture nor a frontend build.

The check compares the shell in `frontend/src/main.jsx` and its registered routes in `frontend/src/composition/generated/Routes.jsx`, nested Admin pages in `frontend/src/Apps/AdminApp.jsx` and the screen apps in `frontend/src/lib/appRegistry.js` and `frontend/src/composition/generated/launches.mjs` with the tip’s SPA declarations, including IAM pages. If the registration changed, update the owning registration and run `npm run registration:generate` and `npm run registration:check` before committing its generated files. For a missing page such as `/study`, add its entry to `frontend/api.contract.yml` with the renderer, access and permission that match the page. For a stale or mismatched entry, reconcile the source with the declaration in the named owner’s manifest. Commit the repair and rerun the command with the repaired tip. Uncommitted edits have no effect on this check.

The three IAM pages in `__capabilities/iam/api.contract.yml` inherit the Admin parent gate. The check verifies their paths, protected access and an action of `admin.enter` or `explorer.view`. Their declarations omit `browserEntry`, so a reviewer must verify the renderer and the action assigned to each page in `frontend/src/Apps/AdminApp.jsx` and the IAM manifest.

If it reports `unreviewed-permission-change`, review the named permission, regenerate the baseline from a fresh inventory as shown below and commit the reviewed diff. CI still verifies actual mounts, dispatch, retired gaps and integration tests.

Check `roleDeltas` when `callerKinds` changes, even if the permission ID, defaults and operations stay the same. Adding `account` can make an action available through admin, owner or a custom role pattern. Removing it can withdraw that access. A device-only or service-only addition still appears in `permissionDeltas` for review. The installed checker uses the captured actions and the push check uses the actions matched to the tip's declarations.

For a historical comparison, set `API_CONTRACT_BASELINE_REF` to the previous commit's full SHA or pass `--base` to the push check. Both read that revision's declarations and reviewed baseline from Git. A declaration that omits `callerKinds` needs a verifiable action definition from the same revision. A missing commit blocks the check. Fetch the destination commit and retry. On a first push with no destination commit, the checker validates the current tip and skips historical role changes.

If the destination's declarations fail the current schema, its baseline is incomplete or its caller kinds cannot be verified, the hook and CI report “Previous role comparison unavailable” and set `reviewRequired` and `roleComparisonUnavailable` to true. Review the destination's declarations and catalog against the new ones before relying on an empty `roleDeltas` list. This warning allows repairs. The current tip must still pass its own checks, including caller kinds, reviewed permissions and gap allowances. The checker uses readable historical baseline entries for permission and gap comparisons.

Recapture after changing the mounted selector, action registry or manifest, then run both check modes.

```sh
node scripts/access/rehearse-installed.mjs --capture-only "$work/capture.json"
npm run api:inventory -- --capture "$work/capture.json" --out "$work/inventory.json"
npm run api:contracts:check -- --inventory "$work/inventory.json"
npm run api:contracts:ci -- --inventory "$work/inventory.json"
```

Run the checks one at a time. CI writes `/tmp/api-contract-coverage.json`. Local drift warnings name the owner, operation, source and remedy. Inspect them even on exit 0. The source audit compares registrations with HEAD. Repeat the capture and comparison from a clean revision after committing reviewed changes.

CI blocks new omissions in either direction, undeclared variants, invalid bindings or examples, unresolved proposals, unreviewed changes and failed tests. Compilation failures can prevent tests from running. Count `missing-example` warnings separately. They are advisory. For a body selector, the request example must match that selector. Use invented values. Sensitive examples are redacted drafts and may need editing before use. A name with `session` in it counts as a sign-in and is redacted. When the session is a record, such as a workout, set `x-session-is-data: true` beside the example's `value`. Tokens, passwords and proofs stay redacted.

Review the owner results, `permissionDeltas`, `roleDeltas`, `pureReadChanges` and `retiredGaps`. Check who gains or loses each operation, including through inheritance or a separate grant. Only after reviewing the actual changes, update the metadata snapshot and inspect its diff. The snapshot grants no access.

```sh
node scripts/access/update-api-contract-baseline.mjs "$work/inventory.json"
git diff scripts/access/api-contract-baseline
```

With an authorized synthetic administrator, open **Admin → Access → Actions** (`/admin/access/actions`). Search the permission ID under **All**, check its role sources and follow the exact operation. Under **APIs**, compare the method, path, variant, main permission and additional requirements with the registered selectors and compiler output. For browser entries use **Pages**.

Compare the installed catalog (`GET /api/v1/admin/access/catalog`) and the viewer’s filtered OpenAPI `x-dayside-iam` in Explorer (`GET /api/v1/admin/api-explorer/catalog`). With scoped sign-in, the [Explorer link](../reference/iam/administration.md#finding-a-decision) requires an exact visible match. Check scope, restricted effects and any [device review](../reference/iam/api-contracts.md#nfc-activation-and-rollback) before investigating a missing variant. A mounted device route can await review. Keep a single declaration. Test actual calls in the mounted tests separately from discovery and simulation.

Keep the [deployment settings](../reference/iam/api-contracts.md#deployment-settings) independent and off by default. Commit reviewed manifests, mounted tests, source and any approved baseline metadata changes together. Keep scratch captures and generated local artifacts out of version control.


## Rehearsal exercise

The [upgrade test](../../__backend/src/5_composition/access/newActionAcceptance.test.mjs) adds an action to a service in two disposable households. It compares Admin's decision with Explorer's simulation, checks the filtered OpenAPI document before and after inheritance, and counts actual effects. Revocation hides the action on the next request and after restart.

```sh
npm run test:file -- __backend/src/5_composition/access/newActionAcceptance.test.mjs
```

Use a separate clean checkout. Record its starting revision, make the isolated baseline capture from section 1 and run the scaffold commands for the two affected owners.

```sh
base_revision=$(git rev-parse HEAD)
test -s __docs/runbooks/api-contract-playbook.md
```

- In `__backend/src/4_api/v1/routers/household.mjs`, extract the existing roster handler into a named function and add `GET /roster-preview` to the same router with that function. In `__backend/api.contract.yml`, copy the roster GET and HEAD operations with the new literal paths and distinct IDs `household.roster-preview.get` and `household.roster-preview.head`. Keep `household.read`, its verified resolver and its empty defaults. Update the aliases’ bindings, descriptions and response schemas to match the mounted handler.
- In the browser NFC router, add `inspect: true` to `householdNfcCommands`. For this read-only exercise, pass a copy of the command with `op: read` to the existing manager, while retaining the real selected `inspect` value on the original request for authorization. Return 403 for inspect unless `contracts.has(req)` confirms the checked adapter binding. The existing adapter requires the additional read permission for commands other than read.
- In the NFC manifest, copy the household read permission as `nfc.household.inspect`, with a distinct label such as “Inspect household tag assignments”, `defaultRoles: []` and the same read effect, resolver, scope, service and authority. Add the inspect variant under the existing POST with `operationId: nfc.household`, `variant: inspect`, `action: nfc.household.inspect`, `http: *web`, `selector: {in: body, name: op, value: inspect}` and `additionalActions: [nfc.household.read]`. Extend the shared web command enum to include inspect. In the shared `&web` request body, add the inspect example beside read under `content.application/json.examples`.

```yaml
read: {summary: List the tags, value: {op: read}}
inspect: {summary: Inspect the tags, value: {op: inspect}}
```

- Exercise both alias methods in `__backend/api.contract.test.mjs`. In `tests/_lib/api-contract/householdFixture.mjs`, raise each expected count by two. Use an unknown `state.actor` and expect 401 for GET and HEAD.
- Extend the NFC composition test’s selector assertions. Keep the verified administrator and session. An empty `defaultRoles` list alone cannot exclude an eligible administrator. Deny inspect explicitly in the fixture, then replace the denial with an allow and compare the list with read. Deny read separately and check that inspect fails. Verify unchanged mappings throughout. Check the installed catalog and the eligible viewer’s filtered OpenAPI for the new IDs.
- In the reviewed disposable installation, find `nfc.household~inspect` in **Actions → APIs**. Follow **Open this request in the API Explorer**. Select the visible **inspect** variant and choose **Load example**. Check that **JSON body** contains `{"op":"inspect"}`. Stop before sending. Check that **read** still loads `{"op":"read"}`.

Recapture the completed assembly and inspect the scaffold proposals and collisions. Save the completed manifest copies. Remove the alias declarations and the inspect operation and permission only. Keep the captured inventory, registered actions and selectors fixed. Run both checks from section 5. Record the owner and `missing-declaration` remedy. Local mode warns. CI must exit nonzero for these omissions. Track any `missing-example` advisories separately.

Restore the declarations and run the focused tests and checks again. Review source and permission changes, including the two alias methods, inspect and its required read permission. Check the effective role changes and pure reads. Leave gap allowances alone. Commit the reviewed exercise and metadata locally in the disposable checkout. Recapture all five assemblies at the new commit and compare with the starting revision. CI rejects inventories with missing, mixed or stale assembly revisions.

```sh
node scripts/access/rehearse-installed.mjs --capture-only "$work/capture.json"
npm run api:inventory -- --capture "$work/capture.json" --out "$work/inventory.json"
API_CONTRACT_BASELINE_REF="$base_revision" npm run api:contracts:ci -- --inventory "$work/inventory.json"
```

Expect exit 0 with no blocking errors. Check that inspect has its own example and review any remaining advisories.

Discard the disposable checkout and fixture after the exercise.

## Operation evidence and CI

The Architecture workflow retains `api-evidence.json` in the `api-contract-coverage` artifact, alongside the reports named in `sources`. In a clean Linux checkout with history, use the private working directory, capture, inventory and reconciliation from section 1. Keep every report outside the checkout. Run from the repository root at one committed revision.

```sh
export API_CONTRACT_BASELINE_REF=$(git rev-parse origin/main)
npm run api:contracts:baseline -- --ref HEAD
node scripts/access/permission-matrix.mjs > "$work/api-permission-matrix.json"
node scripts/access/decision-parity.mjs > "$work/api-decision-parity.json"
node scripts/access/http-contract-review.mjs "$work/inventory.json" > "$work/api-http-review.json"
node scripts/access/reference-links.mjs "$work/inventory.json" > "$work/api-reference-links.json"
node scripts/access/check-api-contracts.mjs --mode ci --inventory "$work/inventory.json" --out "$work/api-contract-coverage.json"
node scripts/access/operation-evidence.mjs "$work"
```

Use the destination commit before the push for historical comparison. The final command also runs after failed producers in CI. Inspect `issues`, `counts` and `complete` together. A zero exit allows missing evidence for scenarios already applicable on unchanged operation identities from `6ba6de0438`. Each such scenario has `residual: true` and status `missing`. The release checklist stays open while `complete` is false. A passing owner suite alone establishes no scenario. Stale inputs, failures, skips, missing required tests, duplicate IDs, orphan evidence and expired exceptions block the gate.

```sh
jq '.owners["__capabilities/device-dispatch"].operations[] | select(.id == "nfc.taps")' "$work/api-evidence.json"
jq '[.owners[].operations[] | .id as $id | .evidence[] | select(.status == "missing") | {id: $id, testId}]' "$work/api-evidence.json"
```

For a new operation or variant, complete sections 1–5 and then follow these steps.

1. Check the exact owner and `operationId~variant` in all five assembly records. The unvarianted ID has no suffix. Check every published HTTP status against the manifest. Document public and refused access with a reason explaining why IAM role selection is inapplicable.
2. For protected operations, inspect the primary and secondary permission records. Check the selection map, each exclusion reason, caller kinds, proof, scope and target relationship. Selection measures grant eligibility. For each protected variant, `comparisons` in `api-decision-parity.json` records observed agreement between enforcement and the Admin explanation of its primary permission. The index lists zero-based observation positions for each role, caller and target. A comparison establishes neither policy correctness nor mounted behavior. Missing or inconclusive comparisons block coverage. To pin an independent expected answer, add a named synthetic scenario in [decision parity](../../scripts/access/decision-parity.mjs) with a specific role, caller, target and expected result. Register the exact `ID/scenario` under `decisionIds` in the evidence registry. CI compares these IDs with the destination revision and the actual decisions. Untested owner, admin, member, caller-kind and target cases remain individually visible. Use each missing dimension’s exact test ID for an approved exclusion. Keep a previously registered decision ID listed for as long as its operation exists, even when excluding it with a reason.
3. Exercise mounted requests in a registered file. Add the exact ID, repository-relative file, Vitest JSON `fullName`, fixture assembly and scenario expectations to [mounted evidence](../../scripts/access/mounted-evidence.json). For protected operations register `positive`, `denied` and `invalid-context`, plus `conditional` for a conditional prerequisite or dispatch policy. Register `unavailable` for HTTP 502, 503 or 504 and for protected sockets, jobs and CLI. Check the per-operation rationale for other HTTP statuses and page entry guards. Review undocumented outage behavior with the owner. For public or refused operations register the corresponding access name. Use separate entries when assertions live in different tests. Include caller, target and result in each expectation. Wrap each asserted request with [observeOutcome](../../tests/_lib/api-contract/observeOutcome.mjs), for example `observeOutcome(id, 'denied', await call.expect(403))`. The reporter retains only HTTP status or authorization decision values. Set each entry under `cases` to the expected ordered array, such as `[403]`, and put details under `descriptions`. The gate requires both the passing test and matching observations. Verify any effects in the test too. Register only cases the test exercises. For parameterized tests, `dimensions` lists exact suffixes appended to the ID with dots. Review each combination against the test loops. Shared fixture selector checks identify the precise operations compiled by each test. They give no credit for mounted behavior.
4. For an inapplicable case, record an individually reviewed exception with `testId` equal to the variant-aware ID followed by `/scenario`, a `rationale`, `approver`, `followUp` and future UTC `reviewDate` in YYYY-MM-DD format. Missing tests stay open. CI compares registrations with the previous revision to catch deletion.
5. Recreate the reports and attach the revision, UTC review date, reviewer, affected IDs and open items to the release record. Keep the original capture and inventory private. The reports describe synthetic checks only. Record deployment verification separately.
