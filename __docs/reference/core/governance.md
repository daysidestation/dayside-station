# Architecture governance

**Start here before changing Dayside Station.** Choose every row that applies.
Follow the example to the owning files, make the change and run its checks.
For example, a new button that stores a preference can touch shared UI, an API
operation and configuration. Importing a control alone needs no new operation.

[Set up a checkout](../../../.github/CONTRIBUTING.md#development-setup) ·
[Find the code owner](./project-layout.md) · [Check your change](#check-your-change) ·
[Machine-readable catalog](../../../__contracts/governance.yml)

## Find the owner

| I want to… | Worked example or contract | Policy and checker | Mode |
| --- | --- | --- | --- |
| [Create or change an API](#operation) | [Economy result review](../../runbooks/contributing-api.md) | [operation.conformance](../../../tools/governance/checkers/operations.ts) | `block` |
| [Add configuration YAML](#configuration) | [Reading Goal settings](../../runbooks/contributing-configuration.md) | [configuration.conformance](../../../tools/governance/checkers/configuration.ts) | `block` |
| [Build a view or call an API](#shared-ui) | [Study dashboard](../../runbooks/contributing-client.md) | [shared-ui.conformance](../../../tools/governance/checkers/capabilities.ts) | `block` |
| [Use or publish a capability](#capability) | [Presentation controls](../../runbooks/contributing-client.md#import-a-capability) | [capability.conformance](../../../tools/governance/checkers/capabilities.ts) | `block` |
| [Add an app, launch or widget](#experience) | [Reading Goal](../../../.github/CONTRIBUTING.md#add-a-widget-and-a-shared-capability) | [experience.conformance](../../../tools/governance/checkers/registration.ts) | `block` |
| [Introduce an on/off switch](#feature) | [Feed](../../../__app_modules/media/feed/manifest.yaml) | [feature.conformance](../../../tools/governance/checkers/registration.ts) | `block` |
| [Save or migrate data](#record) | [Finance annotations](../../../__app_modules/money/finance/server/adapters/persistence/YamlFinanceDatastore.record.yml) | [record.conformance](../../../tools/governance/checkers/records.ts) | `block` |
| [Add a device profile](#device) | [Linux kiosk](../../../__capabilities/screen-host/device-profiles/linux/kiosk.yml) | [device.conformance](../../../tools/governance/checkers/devices.ts) | `block` |
| [Add a station or launch alias](#screen) | [Piano](../../../__app_modules/learning/piano/manifest.yaml) | [screen.conformance](../../../tools/governance/checkers/devices.ts) | `block` |
| [Publish a server event](#event) | [Server event table](./business-events.md#topics) | [event.conformance](../../../tools/governance/checkers/topics.ts) | `block` |
| [Send or receive a live update](#topic) | [Live permissions](../iam/live-updates.md) | [topic.conformance](../../../tools/governance/checkers/topics.ts) | `block` |

A `block` policy stops a change for a proven violation or incomplete mandatory check.
A `warn` policy reports findings for review. Inferences marked `advisory` stay visible
in either mode. For example, an unregistered API contract blocks, while an address
flagged for naming review is advisory. A declared record without a preservation test
blocks, while a possible unclassified writer calls for investigation. Other checks,
including API authorization tests, can fail independently.
The [catalog](../../../__contracts/governance.yml) names each owner, registry, checker
and mode. The table links to the implementation so you can see exactly what it checks.

## Rules for every change

1. **Choose one owner.** Keep app-specific behavior in its [application](../../../__app_modules/README.md).
   Share reusable behavior through a capability. Follow the [server layers](./layers-of-abstraction/ddd-reference.md)
   and [naming conventions](./coding-standards.md#naming-conventions). Keep filesystem and network details
   in adapters. Check with `npm run audit:owners`, `npm run audit:layers` and `npm run audit:fs`.
2. **Change the source of truth.** Edit the owner's declaration and regenerate derived files.
   Prefer TypeScript where the package supports it. Retain working JavaScript and use checked
   JSDoc where useful. For shared structured data, prefer a versioned schema with strict Ajv.
   Validate external input at runtime even when callers are typed.
3. **Keep authority explicit.** Discovery, registration and installation never confer access.
   Check the affected identity, resource, permission and side effects. Keep credentials and
   household data outside the repository. Use synthetic examples and [test fixtures](./testing.md).
4. **Prove the change.** Test a valid case and a rejected case, check recovery and preserve
   existing callers and data. Update the owner docs and tests with the change. Run
   `npm run test:file -- <test-path>` with a real owner test path, then [check the tree](#check-your-change).

## Operation

**Adding an API?** Follow [one HTTP operation from router to evidence](../../runbooks/contributing-api.md).
[Choose a class and owner](../../runbooks/contributing-api.md#choose-the-operation-and-its-owner).
Answer six questions first. Who owns it? How is it addressed? What can it change?
Who can call it? What crosses the wire? How will you prove it works and fails safely?

- Put the method, mounted path, operation ID, variants, access, request and response
  contracts in the owner's [contract file](../../../__app_modules/money/economy/api.contract.yml).
  Register a new owner in the [API manifest](../../../__contracts/api.manifest.yml).
  Prefer a subject such as `/api/v1/economy/reviews`. A new address starting with `/admin` or `/dev`
  after the version blocks the change. Existing method, address and operation identities are advisory
  pending a caller, grant and alias review.
- **Checks.** Both modes reconcile files and owners, expand variants and check the
  schema, IDs, permission references, address rules and disclosure decisions.
  Run the [router fixture](../../../__app_modules/money/economy/api.contract.test.mjs)
  to prove success, refusal and side effects. The [installed comparison](../../runbooks/api-contract-playbook.md)
  checks actual mounted operations and required evidence in CI. See [channel examples](../api/README.md)
  for pages, sockets, jobs and commands. An API file alone cannot prove a route is mounted.

## Configuration

**Adding YAML that controls behavior?** Follow the [Reading Goal configuration recipe](../../runbooks/contributing-configuration.md).
Register the extensionless path and its exact Admin access in [householdConfig.mjs](../../../shared/contracts/householdConfig.mjs).
Decide what an absent value does, [how overrides merge](./configuration.md#how-an-override-is-merged),
which keys are valid and when a change takes effect. Keep the reader, setup example and intake in agreement.

**Checks.** Governance requires an editor decision and a setup example for each
registered household app path. To omit the example, explain the exact path in
`HOUSEHOLD_APP_CONFIG_NO_TEMPLATE` and cite the source or test showing how the
app handles its absence. This decision grants no access and validates no fields.
For a supplied example, the [setup test](../../../__config/templates/optional-configs.test.mjs)
requires a matching intake. [Setup](../../../__backend/src/1_adapters/setup/SetupTemplates.mjs)
also accepts static seeds without questions for other owners, such as screens.
Test the [Agenda opt-in](../../../__backend/src/0_system/config/agenda-config.test.mjs)
and [test a quoted boolean](../../../tests/isolated/composition/householdConfigWarnings.test.mjs).
[Admin](../../../frontend/src/modules/Admin/Config/ConfigIndex.test.jsx) should identify the file and key, unrelated settings should still
work, and the warning should clear on repair. A damaged core setting can stop startup.
Follow [authentication recovery](../../runbooks/installation.md#recover-authentication-settings)
if the server cannot verify its sign-in configuration. A registered path alone provides no field validation. For saved user data, follow [Record](#record).

## Shared UI

**Designing a view or reading from an API?** Use the [client walkthrough](../../runbooks/contributing-client.md).
Look for an existing [control](../../../frontend/src/lib/ui/index.js) and follow the
[design system](../frontend/design-system.md). Give one component responsibility for each
request. Pass data and actions to children. Show the normal layout while loading, make
failure and retry visible, and clear sensitive data on access loss.

**Checks.** Governance inspects shared browser owners and entry exports. Run
`npm run audit:ui`, `npm run audit:css-ownership` and `npm run audit:loading-shapes -- --check`.
Exercise loading, empty results, success, refusal and retry. Check keyboard navigation,
focus and layout on the target display. Static checks cannot establish usability.

## Capability

**Using another owner's behavior?** Look up its [approved entry](../../../tools/scripts/owner-entry-policy.mjs)
and import only exported names. For example, [PresentationControls](../../runbooks/contributing-client.md#import-a-capability)
comes through [the presentation entry](../../../__capabilities/presentation/browser/public.mjs).
For a new provider, follow the [formatter example](../../../.github/CONTRIBUTING.md#declare-public-entries).
For services passed by a host, [declare the child's needs](./project-layout.md#give-a-child-a-capability).

**Checks.** A `private-entry` finding means the import reached inside another owner.
Use its entry or review a new export and test both parties. A `direction` finding can mean a
capability imported an application. Move the binding into composition. Run `npm run audit:owners`
and `npm run audit:links`. Verify the actual consumer's build, especially across package boundaries.

## Experience

Choose a [WebApp, StationApp, Applet or Widget](./application-model.md).
Declare its stable ID, roles and public entry in the owner's `manifest.yaml`.
For each widget or launch choose `none`, `host`, `self` or `mixed` for data ownership.
Provide the required [loading shape](./loading-shapes.md) and export it from the declared entry.

**Checks.** Follow the [widget walkthrough](../../../.github/CONTRIBUTING.md#add-a-widget-and-a-shared-capability).
Run `npm run registration:generate`, review the diff, then `npm run registration:check`.
A missing binding needs a restored registration or a reviewed migration. Verify placement
in the host and loading behavior in the renderer. An embedded view may need neither a launch nor a widget.

## Feature

Use [Feed's manifest](../../../__app_modules/media/feed/manifest.yaml) to connect the
feature ID to experiences and name its API groups, jobs and services. Follow the
[registration steps](./project-layout.md#register-an-application-or-feature).

**Checks.** Regenerate and compare the [feature table](../../../__backend/src/5_composition/generated/features.mjs).
Run `npm run test:file -- __backend/src/5_composition/features.test.mjs`.
Switch the feature off and on in a fixture. Check route refusal, persistence and the
intended background work. Correct the owner manifest when a reference is stale.

## Record

[Follow a charge through a save, restart and recovery](../../runbooks/contributing-records.md).
A saved history, progress file or annotation needs a writer that can read old data safely.
The preservation rule applies to durable data in any format. Reuse a store when possible.
Put a new direct YAML, JSON or JSON Lines writer in the owning app, capability or
backend source tree. Pair its source with a
sibling `.record.yml`. Add the declaration's path to the
[record index](../../../__contracts/records.yml). Follow [Finance annotations](../../../__app_modules/money/finance/server/adapters/persistence/YamlFinanceDatastore.record.yml)
for the ID, version, compatibility, migration, recovery and test fields. In `cases`,
name the exact, distinct `compatibility` and `recovery` tests. Both must exercise the
writer and assert what survives. The [Reading Log test](../../../tests/isolated/adapter/persistence/YamlReadingLogStore.test.mjs)
shows how to check an append to an older document.

**Checks.** The [record checker](../../../tools/governance/checkers/records.ts)
scans JavaScript and TypeScript under `__app_modules/`, `__capabilities/` and
`__backend/src/`. It requires a declaration when a module gains its first
recognized direct write relative to the base. A second target in an existing
writer can escape that check. Review every new target, including writes in `tools/`.
Governance checks each declaration and looks for the writer and named test cases.

For previously declared writers, the [read check](../../../tools/governance/checkers/record-reads.ts)
rejects replacing a recognized strict read with a tolerant read of the same target.
It also rejects a drop in the count of `readStrict`, `readStrictEntry` or
`loadYamlForUpdate` calls in that file. If a refactor consolidates reads, review the new
proof with the persistence owner and update the checker and regression tests together.

The scanner can follow literal paths, local bindings, simple serializer helpers,
renames and hard links. Computed paths, complex wrappers and binary formats still
need review. A strict call can still have its error swallowed. Break the read in a
fixture and verify the original bytes survive. For high-impact records, deliberately
substitute a tolerant read locally and confirm the recovery test fails before
restoring the implementation.

Run the [preservation test](../../../tests/isolated/adapter/persistence/yaml/YamlFinanceDatastore.test.mjs).
Prove a legacy update preserves unknown fields and a malformed read leaves the original
bytes untouched. Restore a verified copy before retrying. For `adapter-review`, trace
the actual write first. A YAML reader's filename cannot establish ownership.
A `writer-review` indicates write evidence, which can include a cache, configuration
or a delegated write. Trace the owner and check its recovery behavior.

## Device

Follow [device platforms](./device-platforms.md) to connect an owner profile to its module.
Compare the [kiosk profile](../../../__capabilities/screen-host/device-profiles/linux/kiosk.yml),
[platform adapters](../../../tools/device/registry.mjs) and [discovery rules](../../../tools/device/discover.mjs).
Match the filename, profile ID and module entry. Keep installation choices outside the source tree.

**Checks.** Correct missing modules or adapter exports at their owner. Run
`npm run test:file -- tests/unit/device/cutover.test.mjs tests/unit/device/parity.test.mjs`.
Verify the selected device build, enrollment, activation and grants independently.

## Screen

Follow the [Piano manifest](../../../__app_modules/learning/piano/manifest.yaml) for
a station type. Preserve launch keys and aliases used by installed layouts.
[Station configuration](./project-layout.md#configure-a-stationapp) selects what a device runs.

**Checks.** Run the registration commands under [Experience](#experience).
Compare the [portable catalog](../../../shared/registration/generated/catalog.mjs) with
[browser launches](../../../frontend/src/composition/generated/launches.mjs).
Repair the manifest and regenerate when they disagree. Exercise [pairing](../devices/screen-pairs.md)
and verify both allowed and denied control on the intended screen.

## Event

Publish a recorded fact after saving the record. Mark transient observations as such.
Add the event name, publisher, payload, consumers and
missed-delivery recovery to [business events](./business-events.md). Consumers must tolerate
duplicates and missed messages. For an update sent to screens, also review [Topic](#topic).

**Checks.** Full mode compares static publications and subscribers with the table.
Malformed rows and payload omissions block. An inferred publication without a row
needs owner review because a private signal may stay inside one owner.
Trace a missing publisher through wrappers before deciding a row is obsolete.
Run the [event bus tests](../../../tests/isolated/assembly/infrastructure/eventbus/EventBusImpl.test.mjs)
and test each affected consumer's replay or reread behavior.

## Topic

For live traffic, choose the family before the first colon and review its receivers,
senders and sources in [liveTopics.mjs](../../../__backend/src/3_applications/auth/liveTopics.mjs).
For example, `doorbell` names a family with a safety decision. Check the actual screen
and service identities before changing a grant.

**Checks.** Run `npm run test:file -- tests/isolated/api/access/liveTopics.test.mjs`.
A missing permission needs a reviewed rule or a corrected caller. On a screen,
[subscribe only while active](../iam/live-updates.md#subscribe-only-while-active).
Test which frames it sends on reconnect. Full mode recognizes direct ESP32
subscription requests with a literal family. Verify dynamic names, the installed
firmware and its grants separately. [Trace a family without a visible listener](../iam/live-updates.md#trace-a-family-without-a-visible-listener).
Prove both allowed and denied delivery under the intended
[live enforcement settings](../iam/live-updates.md). A repository mode never switches runtime authorization.

## Check your change

From the repository root after [installing the locked dependencies](../../../.github/CONTRIBUTING.md#development-setup),
run the focused check first. It targets five seconds and needs no running station.

```sh
npm run governance
npm run governance -- --full
npm run --silent governance -- --full --json
npm run governance -- --staged
```

Run `npm run governance:examples` to exercise the examples together. It needs the
root, frontend and backend dependencies and temporary loopback access. It uses
fixtures and leaves household files and installed devices alone. It runs each indexed
record suite and verifies that both named cases passed exactly once in the declared file.
Check [installed scenario evidence](../../runbooks/contributing-api.md#verify-what-the-tests-covered) separately.

The first command reads the working tree including new, nonignored files. Full mode widens
the import, event and record scans. JSON includes every finding and
coverage limit. Each policy reports **discovered / registered**, its enforcement mode,
violations, advisories and a guide link. Equal totals can
hide different identities. Follow the reported file, subject, reason and repair.

- **Before commit** the [hook](../../../tools/scripts/git-hooks/pre-commit) checks the staged snapshot against HEAD. Stage the checker source with changed rules.
- **Before push** the [hook](../../../tools/scripts/git-hooks/pre-push) compares the exact revision with its destination, or the main merge base for a new branch.
- **In CI** the [Architecture workflow](../../../.github/workflows/architecture.yml) checks trusted history, the full revision and contributor examples. The installed operation and evidence job runs by default. If the repository sets `DAYSIDE_IAM_CONTRACTS` to `0`, report that verification gap.
- **At handoff** report the owners changed, commands and outcomes, new or remaining advisories and anything you could not verify. A failed or skipped mandatory check leaves coverage unknown.

### Add or change a rule

Extend the [catalog](../../../__contracts/governance.yml) and [checkers](../../../tools/governance/checkers).
Keep the ID stable, name the owner and registry, explain why the rule exists and test an omission
and a repair. Add one row above and a section whose anchor matches the kind. Start in `warn`,
measure the existing tree, resolve proven debt and review failure cases before moving to `block`.
Keep judgment calls advisory. `off` is visible as unchecked. Run `npm run governance:types`,
`npm run governance:test` and `npm run audit:docs` to check the tooling and this index.

### History and exceptions

Policy coverage and enforcement cannot regress. Baselines can only shrink. An eligible
legacy exception identifies the exact policy, version, code, subject and path and records
an owner, independent approver, reason, repair and UTC expiry. A candidate cannot add
or extend its own exceptions. Never refresh a baseline just to make a test pass.
Coverage, authorization and preservation failures cannot be waived.

To replay a committed change, use full object IDs for the candidate and its trusted base.

```sh
npm run governance -- --full --ref "$(git rev-parse HEAD)" --base "$(git rev-parse HEAD^)"
```
