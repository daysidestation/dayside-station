# API contract contributor playbook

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
```

The harness saves the last of four captures. It checks disabled, starter and reviewed NFC startup, then starts once more with [every optional feature set up](../../scripts/access/preflight/configured.mjs) in the synthetic household, because many routes exist only when a feature is configured. It removes the installation afterward. When you add a feature that needs a setting before its routes appear, set it up in that file too. A capture takes about two minutes.

Inspect the inventory's `rows`, `issues`, `coverage` and `ownerIndex`. Each row identifies a surface, channel, literal operation, variant, action, source and owner. Use the registered owner root rather than deriving directory names from route labels. Review duplicate, opaque, unmounted and unmapped observations.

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
4. Choose the reviewed `defaultRoles` or explicitly specify `defaultRoles: []`. An ordinary household action defaults to `[admin, owner]`. A `sensitive` action, or one with an `authority`, must use `[]`. Default roles supply the grant portion of a decision. Authority, ownership, current membership or credential, proof and mandatory restrictions still apply independently. Check the eligible custom inheritance, service selectors, effect selectors and subject/target grants in the [policy administration reference](../reference/iam/administration.md). A pure-read selector covers actions whose only effect is read. Mixed effects require their applicable access.
5. Classify access as `protected`, `public`, `refused` or `unresolved`. A protected operation references its permission. Deliberately public HTTP operations have no permission grant, an explicit reason and no required security scheme. A refused declaration records the intended refusal. Document actual supported security schemes, request and response shapes, status-specific refusals and synthetic examples. Unresolved decisions must be reviewed before registration. Add `installed: when-configured` to an operation whose route is mounted only after a feature is set up. A server without the feature then starts and logs `access.contracts.not_installed`. The contract check still requires the full capture to contain it, and reports `uncaptured-declaration` when it does not. Keep household data and live credentials out of examples, capture files and logs.

The [existing NFC manifest](../../__capabilities/device-dispatch/api.contract.yml) shows the structure. The permission for household read is a useful example.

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

This excerpt illustrates the mapping. Use the complete owner manifest for the shared HTTP schema across read, map and remove.

### Labels

Every permission has a `label`, the name Admin shows to people in place of the ID. It is required, 3 to 60 characters, and a manifest without one is refused with the permission named.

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

For a new variant, implement the bounded action and register its selector. Add its permission and another operation entry at the same method and URL. Keep `operationId: nfc.household` and distinct `variant`, `action` and body selector. All variants share identical HTTP fields, so extend the shared `op` enum, schemas and examples. Record secondary permissions using `additionalActions` and enforce them in the adapter. Protect new variants in both enabled and disabled modes when their required check exists only in compiled dispatch.

Admin treats each additional action as required unless the contract records a reviewed condition. The only accepted annotation is `additionalActionConditions: {nfc.tags.read: tag_lookup}` on the unvarianted `nfc.taps` operation in the device-dispatch manifest. Keep `nfc.tags.read` in `additionalActions`. The schema checks the owner, surface, method, address, operation ID, primary action and secondary reference. This annotation explains which requests need a lookup in Admin. Dispatch still checks the secondary permission wherever the adapter asks for it. Test both the ordinary action and denial of inspection on a phone whose owner lacks read access.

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

For a fast check of committed declarations, run `npm run api:contracts:baseline -- --ref HEAD --base origin/main`. The pre-push hook checks each branch tip against its own reviewed permissions and compares gap allowances with the destination branch. It needs neither a capture nor a frontend build. Run it from a checkout with the pushed revision’s schema and authority rules. If it reports `unreviewed-permission-change`, review the named permission, regenerate the baseline from a fresh inventory as shown below and commit the reviewed diff. CI still verifies actual mounts, dispatch, retired gaps and integration tests.

Recapture after changing the mounted selector, action registry or manifest, then run both check modes.

```sh
node scripts/access/rehearse-installed.mjs --capture-only "$work/capture.json"
npm run api:inventory -- --capture "$work/capture.json" --out "$work/inventory.json"
npm run api:contracts:check -- --inventory "$work/inventory.json"
npm run api:contracts:ci -- --inventory "$work/inventory.json"
```

Each mode runs every owner's integration tests and takes five to seven minutes. CI mode always writes `/tmp/api-contract-coverage.json`, so run one at a time. Local mode prints warnings with the operation's source, the permission in brackets and a remediation command. Tests do not run while declarations fail to compile. A changed default role appears in `roleDeltas`, not in `permissionDeltas`. Inspect the issues even when local exit is zero. The static route source audit compares literal registrations to HEAD. An added route can therefore be reported as source-unverified until the reviewed source is committed. Repeat capture and comparison from the corresponding clean revision for the CI result. CI rejects new omissions in both directions, undeclared variants, invalid bindings, invalid examples, unresolved proposals and unreviewed permission changes. It runs registered integration tests and writes `/tmp/api-contract-coverage.json`. Review counts by owner, authentication, scopes, examples, test results, `permissionDeltas`, `roleDeltas`, `pureReadChanges` and `retiredGaps`. Existing exact legacy allowances remain visible as warnings. The baseline is reviewed metadata and a shrinking list of existing gaps. Updating it cannot authorize an operation. After you have reviewed a permission change, update the snapshot and read its diff:

```sh
node scripts/access/update-api-contract-baseline.mjs "$work/inventory.json"
git diff scripts/access/api-contract-baseline
```

With reviewed contracts selected, use an authorized synthetic member to open the permission in **Admin → Access** (`/admin/access/permission/<id>`), the catalog (`GET /api/v1/admin/access/catalog`) and, with scoped sign-in, the API Explorer at `/admin/developer/api-explorer` (`GET /api/v1/admin/api-explorer/catalog`). Compare the permission's operation IDs and variants to the compiler output and OpenAPI `x-dayside-iam`. Admin shows reviewed catalog permissions. Explorer shows the caller's eligible operations and target choices, subject to scope and restricted effects. Explain a prospective operation and test its actual mounted invocation. No second hand-maintained operation list should need updating.

An operation that is mounted but missing from Explorer may belong to the device contract, which is installed only once its [review is filed](../reference/iam/api-contracts.md#nfc-activation-and-rollback). File the review. Do not declare the operation a second time.

Keep the [deployment settings](../reference/iam/api-contracts.md#deployment-settings) independent and off by default. Commit reviewed manifests, mounted tests, source and any approved baseline metadata changes together. Keep scratch captures and generated local artifacts out of version control.


## Rehearsal exercise

The [upgrade test](../../__backend/src/5_composition/access/newActionAcceptance.test.mjs) adds an action to a service in two disposable households. It compares Admin's decision with Explorer's simulation, checks the filtered OpenAPI document before and after inheritance, and counts actual effects. Revocation hides the action on the next request and after restart.

```sh
npm run test:file -- __backend/src/5_composition/access/newActionAcceptance.test.mjs
```

Use a separate clean checkout and discard the following sample changes afterward. Record its starting revision, make the isolated baseline capture from section 1 and run the scaffold commands for the two affected owners.

```sh
base_revision=$(git rev-parse HEAD)
test -s __docs/runbooks/api-contract-playbook.md
```

- In `__backend/src/4_api/v1/routers/household.mjs`, extract the existing roster handler into a named function and add `GET /roster-preview` to the same router with that function. In `__backend/api.contract.yml`, copy the roster GET and HEAD operations with the new literal paths and distinct IDs `household.roster-preview.get` and `household.roster-preview.head`. Keep `household.read`, its verified resolver and its empty defaults.
- In the browser NFC router, add an `inspect` entry to the registered command map. For this read-only exercise, pass a copy of the command with `op: read` to the existing manager, while retaining the real selected `inspect` value on the original request for authorization. Refuse inspect with 403 when the checked NFC contract adapter has not bound the request. The existing adapter requires the additional read permission for commands other than read.
- In the NFC manifest, copy the household read permission as `nfc.household.inspect`, with `defaultRoles: []` and the same read effect, resolver, scope, service and authority. Add the inspect variant under the existing POST with `selector: {in: body, name: op, value: inspect}` and `additionalActions: [nfc.household.read]`. Extend the shared web command enum to include inspect.
- Exercise roster GET and HEAD with the existing `householdFixture` (change both `toHaveLength(29)` assertions to 31). For an anonymous caller, set `state.actor` to an unknown ID and expect 401 for GET and HEAD. Extend the existing NFC composition test's selector assertions and exercise inspect before and after an explicit fixture grant. Verify that it returns the existing list and leaves persisted mappings unchanged. Confirm denial on revocation. Verify the catalog and filtered Explorer OpenAPI contain the newly declared IDs when the caller is eligible.

Capture the completed assembly again, then run the dry-run and write scaffold commands and inspect the proposals and collisions. To test drift in the disposable checkout, save the completed manifest copies, remove only the two alias declarations and the inspect declaration and permission, and run both checker commands from section 5 against the completed assembly's captured inventory. Keep the captured action and selector registry unchanged for this test. Local mode exits 0 and prints eight warnings: three `missing-declaration`, three `orphan-binding`, one `variant_coverage` and one `source-unverified`. CI prints the same as errors and exits 1. Restore the completed manifests, run the focused tests, and repeat the check. Until the source and snapshot are committed, expect local exit 0 and CI exit 1 with one `source-unverified` and three `unreviewed-permission-change`. Review the three permission metadata changes (the alias, the inspect permission and its conditional read reference), the admin/owner effective-operation deltas and the four new pure-read entries for three selectors before updating the temporary reviewed permission snapshot. Do not add gap allowances. Commit the reviewed sample and metadata snapshot locally in the disposable checkout, regenerate the inventory from the captured assembly and repeat CI with the prior revision in `API_CONTRACT_BASELINE_REF`. This preserves the effective before/after review while checking against the new reviewed snapshot.

```sh
npm run api:inventory -- --capture "$work/capture.json" --out "$work/inventory.json"
API_CONTRACT_BASELINE_REF="$base_revision" npm run api:contracts:ci -- --inventory "$work/inventory.json"
```

CI should exit 0 with no issues.

The exercise changes only a disposable checkout and fixture. It is safe to repeat without altering an installed household.
