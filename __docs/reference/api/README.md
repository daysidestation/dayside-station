# API contracts for contributors

[Contributor rules](../core/governance.md#operation) · [Add an HTTP operation with a worked example](../../runbooks/contributing-api.md)

Use [Admin Access → Actions](/admin/access/actions) on your station to find the owner, permission and access rules for an API or page. [API Explorer](/admin/developer/api-explorer) shows HTTP details visible to your signed-in account. These links are station-relative. In a repository browser, open the paths on your own installation.

Use the [contract playbook](../../runbooks/api-contract-playbook.md) for setup, capture and scaffolding. This guide explains the decisions to make before accepting the scaffold.

## Inventory and verification

Use the owner’s `api.contract.yml` for the declaration and the [central manifest](../../../__contracts/api.manifest.yml) to locate owners and guides. The [Actions view](../iam/access-model.md#actions-in-admin) shows the station’s inventory. An operation can be declared even when it is unavailable on this installation or hidden from this viewer in Explorer.

For a revision-specific audit, open the [Architecture workflow](../../../.github/workflows/architecture.yml) run for the commit and download `api-contract-coverage`. Match the owner and full operation ID, including `~variant` when present. Read the reports together.

| Question | Report |
| --- | --- |
| What was mounted in each disposable assembly, and what differed from the catalogs? | `api-reconciliation.json` |
| Did the contracts, schemas and owner tests pass? | `api-contract-coverage.json` |
| Which permissions and roles apply, and do explanations agree with enforcement? | `api-permission-matrix.json` and `api-decision-parity.json` |
| Which scenarios were exercised, missing or exempt? | `api-evidence.json` |
| Do the links resolve across the full inventory? | `api-reference-links.json` |
| What blocks documentation for this ID or changed since the base revision? | `api-docs-coverage.json` and, when comparison ran, `api-docs-changes.json` |

If a report is missing, inspect the producing step and any `api-docs-failure.json`. A green job can retain historical gaps. Check `complete` and individual outcomes before claiming coverage. Follow the [playbook](../../runbooks/api-contract-playbook.md#operation-evidence-and-ci) to reproduce the evidence.

### Mounted routes

Scoped middleware capture identifies reviewed request preparation, admission and error handlers. Provider passthrough and development webhook forwarding mount an entire prefix and can receive every Node request-listener HTTP method (CONNECT uses a separate event). The inventory enumerates those methods against the Express optional suffix pattern, including when a forwarder is disabled or an upstream is unconfigured. Station room-seat creation is recorded at its concrete POST paths when the station origin is configured. These observations preserve existing runtime dispatch and carry `unboundTerminal: true`. The compiler and coverage checker report them until their terminal effect boundaries are integrated. Unreviewed scoped middleware produces an opaque inventory issue.

### Browser entry checks

For a page, declare the rendered component, enclosing `SetupCheck` boundary, `AuthGate` scoped and legacy settings, resource type, scope and proof. Unknown gate props, unresolved spreads and unexpected component overrides leave the route unclassified. Update the declaration when the route, renderer or production availability changes.

The push check reads source routes. The installed check reads the route and renderer inventory emitted by Vite. Rebuild the frontend before capture. Verify the page ID, renderer, parent and action against the owning manifest and check the [runtime entry rules](../iam/api-contracts.md#browser-entry-declarations).

## From handler to checked action

1. Start in the [owning module](../core/project-layout.md). Its version 1 `api.contract.yml` declares permissions and operations. Match the [schema](../../../__backend/src/5_composition/access/apiContract.schema.json) and capture the actual mounted `surfaceId`, channel, literal operation and variant. Include MQTT dispatch, implicit HEAD routes, aliases and the exact selector at dispatch. Give aliases separate IDs. Variants under one HTTP method and path share `operationId` and the same HTTP documentation. Admin identifies each by `operationId~variant`.
2. Name the authority the operation needs. A protected entry's `action` points to a permission. Several operations may use one permission when their authority and effects agree. Keep one canonical definition across owners with reviewed `sharedWith` and `permissionRef`. Use a plain verb and object for the label. Group by `serviceId`. Record all actual effects, including writes triggered by GET and reads performed through POST. Only a wholly read-only effect list qualifies for read selection.
3. Locate the IAM resource before checking access. The resolver must derive the verified target type, ID, household and subject from trusted state. A path, body field or command argument can request a target. Verify ownership, active membership and any required relationship independently. A person scope protects a particular subject, household scope covers a household resource and system scope protects installation-wide resources. Check foreign and missing targets. For `registered.dispatch`, match the mounted owner, action and data projection or command effect target. Native adapters need a composition-registered resolver.
4. Specify allowed caller kinds, surfaces and proof. An account session, enrolled phone and service credential establish different identities. Check freshness, required authority, relationship and mandatory limits at use. Set `defaultRoles` explicitly, using `[]` for sensitive and non-household permissions. Inspect [inheritance, role patterns and direct grants](../iam/permission-matrix.md) even when defaults are empty. Declare prerequisites in `additionalActions`, enforce each in the handler before disclosure or mutation, and test each denial. Check independent gates such as Admin entry too.
5. Classify deliberate public access with a reason and no required authentication. Document fixed refusals with their reason and response. Avoid attaching executable permissions to either HTTP case. Leave an unresolved proposal out of registration until reviewed. For protected cases document the exact proof schemes and actual refusal statuses, including concealment where used. Distinguish a reviewed conditional policy from blanket public access.
6. Mark configuration-dependent mounts `installed: when-configured`. Include a configured fixture and an absent-feature run. The declaration describes installation requirements. Actual mounts depend on assembly, [activation and review](../iam/api-contracts.md). A listed declaration can be unavailable to this viewer. An unsupported HTTP transport may offer documentation only. A deliberately refused route stays visible in Access with its reason and has no Explorer link.

The [compiler](../../../__backend/src/5_composition/access/contractCatalog.mjs) checks individual operations and groups. Use `operationGroups` for HTTP operations with identical declaration fields. Each group supplies `defaults` (all operation fields other than `operation` and `operationId`), a literal `methods` array, and a `paths` array of `{path, id}` entries. The compiler expands each method for each explicit path, assigning `<id>.<lowercase-method>` as the operation ID. Keep `operations` for individual declarations. Both forms use the same validation and duplicate checks. A trailing Express `{/*splat}` additionally requires `http.optionalPath` with a distinct OpenAPI `operationId`, a description and responses for the empty path. Its documentation uses the same mounted permission selector.

Register the owner, resolvers and adapters in [composition](../../../__backend/src/5_composition/access/foundation.mjs). Use [contract dispatch](../../../__backend/src/5_composition/access/contractDispatch.mjs) and the shared AccessService. Retain the policy writer and independent proof and eligibility checks. Replace a check only when the shared path covers the same restriction. Compare [weekly rewards](../iam/api-contracts.md#weekly-rewards) with [Explorer role assumption](../iam/api-contracts.md#explorer-role-assumption) before changing caller or subject checks.

Register each new owner and its source in the [registry](../../../__contracts/api.manifest.yml). Choose publication, stability and sandbox support independently of access and installation. Explain each exclusion. Follow the [guide and example standards](authoring/style.md) for public journeys.

## Worked example · one POST with separate permissions

The [device dispatch manifest](../../../__capabilities/device-dispatch/api.contract.yml) uses the following mapping. The excerpt omits the shared HTTP block. Reuse the complete block when adapting it.

```yaml
surfaceId: http.household
channel: http
operation: POST /api/v1/admin/household/nfc
variant: map
action: nfc.household.map
additionalActions: [nfc.household.read]
operationId: nfc.household
access: protected
selector: {in: body, name: op, value: map}
```

On a reviewed disposable installation, start with a current household administrator session and verified household. Check `admin.enter` and `nfc.household.read`. Open [the read variant](/admin/developer/api-explorer?operation=nfc.household~read) and load its example.

```json
{"op":"read"}
```

This POST reads the tag list. Inspect a single tag by supplying its UID. The [map variant](/admin/developer/api-explorer?operation=nfc.household~map) adds a write and still needs read permission for the result. Load the synthetic example without sending it.

```json
{"op":"map","uid":"04cc","revision":"355fbbab8e60b13061312c707e54b113","contentId":"plex:111"}
```

A mounted success test uses the revision returned by a fresh detail read. Expect 200 and verify the assignment. Repeat with a stale revision for 409 and a missing read grant for 403. Confirm neither changes the tag. Check a missing session for 401. See the [mounted tests](../../../tests/isolated/composition/nfcContract.test.mjs) and [reference tests](../../../scripts/access/reference-links.test.mjs) that compare these examples to the owner and validate the payloads.

## Worked example · a delegated job

The [backend manifest](../../../__backend/api.contract.yml) registers `fitness:recap-sweep` on `delegated-job`. The selector identifies scheduled work. Its command target is `job.fitness.recap-sweep`. The `agent_scheduler` must have a bound service with current proof and person-scoped `job.run` for this job and subject. Feed an invented schedule and active target to the [workload harness](../../../tests/isolated/api/access/workloadSurfaceInventory.test.mjs). Check dispatch at the named target, then revoke the binding and assert no work starts. A single shared permission can protect many jobs because each decision verifies the concrete target.

### Other channels

In Actions, choose APIs and the channel to see the literal selector, authority, source where available and returned projection or effect target. Use the permission link for proof and scope. Maintain the [dispatch reference](../../../__capabilities/iam/server/application/dispatchReference.mjs) with each command or protocol change. Use a shared description only when the handler, inputs, outputs and failures agree. The link report checks for input, output, errors and a source file. Exercise those fields in the owner's tests.

| Channel | Input and output under enforcement | Failure to exercise |
| --- | --- | --- |
| [WebSocket](../iam/live-updates.md) | Upgrade with a current session. Subscribe with topic and audience, publish a command payload, or deliver an event to a verified recipient. Subscription registers interest. Delivery selects the named data projection. Publication invokes the named effect. | Refuse a bad upgrade, suppress delivery after revocation and verify a forbidden publish makes no change. |
| [CLI](../iam/workloads.md#scoped-cli) | Supply the literal command and its options. Verify local operator proof, installation, service binding and selected user where delegated. Recovery requires independent offline proof. Inspect the result projection or verify the named command effect. | Wrong user, invalid key or missing write acknowledgement must stop dispatch before protected output or mutation. |
| [Job](../iam/workloads.md#scheduled-work) | Use configured job input and scheduler authority. Inspect the effect at the bound target. | Missing or ambiguous binding, inactive subject or stale credential must block scoped work. |
| [Page](/admin/access/actions?mode=pages) | Match renderer, parent gate and declared access. Follow the main permission and prerequisites to their rules. | Check direct entry as a restricted viewer and check each backing API separately. |

## Labels

Every permission has a `label`, the name Actions shows alongside its ID. It is required, 3 to 60 characters, and a manifest without one is refused with the permission named.

- Read the operations that use the permission, including those that list it under `additionalActions`, then write a verb and its object: "See the household tags", "Map a tag on a phone". Use sentence case and no full stop, and aim for under 40 characters.
- Promise what the operations do, no more and no less. If a read permission also changes something, say so: "See and start a piano speaker repair".
- Write "your own" only when the code limits the permission to the signed-in person. If a parent or a shared screen can use it for somebody else, write "a person's".
- Avoid code words, IDs and the names of people or rooms. Start test tools with "Test tools:" and operator commands with "Command line:".
- Make each label unique. Permissions that differ in scope need labels that show the difference: "Map a tag on a phone" and "Map a household tag".

A label is only a name. It takes no part in an access decision and isn't in the reviewed baseline, so changing one needs no baseline update. It is part of the [catalog version](../../runbooks/iam-observability.md).

## Access cases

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

For WebSocket, jobs or CLI dispatch, use the actual channel and selector from capture. The [backend manifest](../../../__backend/api.contract.yml) describes WebSocket session, subscription, queue command and delivery bindings independently. For example, `publish media:command` on `browser-socket` uses the checked `media.queue` effect. Delivery uses a real projection for the verified current recipient and subscription. The delegated job `fitness:recap-sweep` uses `job.run` with an exact `job.fitness.recap-sweep` effect and registered scheduler authority. [Local operator commands and delegated jobs](../iam/workloads.md) require independently verified workload authority, source, scope and credential. They use their own selector and shared authorization infrastructure.

## Publication and sandbox support

Record these decisions on each operation or variant in the [owner schema](../../../__backend/src/5_composition/access/apiContract.schema.json).

| Field | What to declare |
| --- | --- |
| `publication.visibility` | Choose `published`, `internal` or `withheld`. Give a `publication.reason` for either exclusion. A protected operation can have public documentation. |
| `stability` | Choose `experimental`, `stable` or `deprecated`. The v0 beta carries no compatibility guarantee. |
| `documentation` | Supply `resource`, `group`, `title` and `summary`. Link the [registered guide](authoring/style.md#register-the-journey) and related operations by ID. |
| `sandbox.support` | For `native` or `simulated`, name the adapter. For `example-only` or `unavailable`, give a reason and omit the adapter. Publishing without execution requires a reviewed, expiring exemption. |

The [installed contract checker](../../../__backend/src/5_composition/access/openApiValidation.mjs) validates OpenAPI 3.2 and compiles payload schemas with JSON Schema 2020-12. The [public compiler](../../../scripts/access/docs/compile.mjs) produces OpenAPI 3.1 and AsyncAPI 3.0 from the reviewed selection. For a shared route, verify that excluded selectors, fields, examples and links stay out of every download, page and search result. Keep browser page inventory in Admin.

The [documentation gate](../../../scripts/access/docs/compliance.mjs) checks the complete inventory even when no operations are selected. It compares [existing documentation gaps](../../../scripts/access/docs/baseline.json) by owner, ID and dimension. Retire resolved gaps. Do not transfer an allowance to a sibling variant. A successful push to `main` packages public files only when the gate supplies an approved digest. The [preview workflow](../../../.github/workflows/docs-artifact.yml) checks that artifact separately. Neither a passing check nor a preview authorizes a public release.

## Change, retire and verify

Preserve IDs for compatible changes. Give a new meaning or authority its own reviewed ID. Migrate clients and persisted policy deliberately. Update selectors, request and response schemas, redacted synthetic examples, security and tests together. Document every response with its real media type and status. HEAD has no response body. On retirement remove the registration, handler, variant, selector value, links and examples. Check aliases, secondary references and saved grants before removing a permission or its baseline. Recapture and confirm retired links open no editor.

Follow the [playbook checks](../../runbooks/api-contract-playbook.md#check-contributor-links-and-examples) after capture.

### Exit checklist

- [ ] Register the owning source and each guide, then confirm the exact operation IDs, aliases, selectors and HEAD routes against the applicable installations.
- [ ] Review [publication and sandbox support](#publication-and-sandbox-support) for every variant. Provide synthetic request and outcome examples where applicable. Prove the expected responses with mounted assertions. Keep bodyless responses empty.
- [ ] Check the [compatibility report](../../../scripts/access/docs/changes.mjs). During beta, acknowledge breaking changes against the exact reviewed diff. Recheck after edits. Review withdrawals separately.
- [ ] Register tests with the [checker](../../../scripts/access/check-api-contracts.mjs). Exercise unknown selectors, retries and revocation across transports. Verify [decision and outcome correlation](../../runbooks/iam-observability.md) using `X-Request-Id`. Exclude tokens, raw payloads and tag IDs from logs.
- [ ] Review every affected journey and its prerequisites. Check anchor destinations, example ownership, recovery and public visibility. Resolve gaps before publishing. Keep contributor files and private evidence out of the release.
- [ ] Record revision, assembly, owner, reviewer and UTC date. Link test IDs, expected and observed outcomes. Use disposable identities and data.
- [ ] Compare the mounted inventory, owner declarations, Admin and published documents both ways. In the [Architecture workflow](../../../.github/workflows/architecture.yml) inspect the `api-contract-coverage` artifact, particularly `api-reconciliation.json` and `api-reference-links.json`. The latter uses the unfiltered union. Check signed-in and restricted navigation separately.
- [ ] Validate OpenAPI, examples and real payloads. Test allowed effects, invalid input, stale proof, foreign targets and each refused prerequisite in the mounted owner suite. Verify zero unauthorized effects or disclosure.
- [ ] Review permission, role and pure-read deltas before accepting baseline changes. Confirm no unexplained gaps, orphaned pages or stale destinations. Keep production grants and rollout gates unchanged.
- [ ] For each exception record the affected ID, reason, approver, follow-up and review date. Keep missing deployment evidence or approvals open.
