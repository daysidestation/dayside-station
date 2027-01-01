# Architecture governance

Use the [contributor walkthrough](../../../.github/CONTRIBUTING.md#add-a-widget-and-a-shared-capability) to add a widget and a shared capability. To change an existing boundary, start at its declaration in the table below. Keep author intent beside the owner. The [catalog](../../../__contracts/governance.yml) describes the checks and their maintainers.

## Check your change

Use the Node version in `.nvmrc` and install the locked tooling and frontend dependencies as described in the contributor guide. The governance tools use native erasable TypeScript. Node 22.18 or newer is required. Existing JavaScript owners can keep their language.

```sh
npm run governance
npm run --silent governance -- --json
npm run governance -- --staged
npm run governance -- --full
npm run governance:types
npm run governance:test
```

The focused command reads tracked and new nonignored files. It aims to finish in five seconds on a development machine. Use `--staged` to read the index. Stage the checker source with its changes. Use `--full` for the wider import and event scans and native operation expansion. The checks run locally without opening a station, loading a household or editing declarations. An installed API comparison and browser tests run separately.

Each line reports **discovered / registered**. These are independent counts, and a pair of equal counts can still hide mismatched identities. JSON includes all findings, including entries omitted from the console summary. Each finding identifies the subject, file, responsible policy or owner and repair. An incomplete check means the result is unknown. Restore the input or checker before relying on the report.

## Find the owner

| Kind | Authoritative input | Independent check and limits |
| --- | --- | --- |
| Experience | Owner `manifest.yaml` and shell entries | Compare launches, widgets and loading behavior to browser entry files, the behavioral fixture and generated output. Embedded or manual mounts require review. |
| Feature | Manifest switches | Compare feature IDs with the generated server table and compatibility fixture. Exercise enabled and disabled behavior in owner tests. |
| Capability | [Public entry policy](../../../tools/scripts/owner-entry-policy.mjs) and Android capability declarations | Check owner directories, platform modules, static relative imports and public exports. The existing owner and layer audits cover broader direction and alias rules. |
| Shared UI | Reviewed capability browser entries | Inspect entry exports and imports. Test props, accessibility, data ownership and rendering separately. |
| Operation | [API registry](../../../__contracts/README.md) and each owner's `api.contract.yml` | Reconcile every tracked contract. Full checks expand operations and variants using the native contract tools. Verify installed callers, permissions, published documentation and migration compatibility before changing an address. |
| Configuration | [Household locations and editor decisions](../../../shared/contracts/householdConfig.mjs) | Compare setup templates, grouped paths and exact editor decisions. Optional files can lack examples. See [runtime validation](configuration.md). |
| Record | [Record index](../../../__contracts/records.yml) and owner `.record.yml` files | Verify the writer, compatibility and recovery guidance, migration policy and preservation test. Conventional YAML adapter names prompt review. A filename cannot prove that an adapter owns writes. |
| Device | [Device registry](../../../tools/device/registry.mjs) and profile files | Compare platform discovery, adapters, module entries and profiles. Installation and activation require device checks. |
| Screen | Station and launch declarations | Compare station IDs and browser launches with generated tables. Pairing, runtime visibility and control grants require an installed environment. |
| Event | [Business event table](business-events.md) | Compare publishers and consumer evidence, payload and recovery guidance. Dynamic names need owner review. |
| Topic | [Live rules](../../../__backend/src/3_applications/auth/liveTopics.mjs) | Inspect static family references, sources and send rules. Exercise actual subscription, send and denial behavior separately. |

### Fix common findings

* For `audience-first`, put the subject owned by the provider first in a new HTTP address. Keep the audience in the permission policy. Review installed clients and aliases before changing existing routes. The full report counts operation variants, including separate HTTP methods. A review finding never authorizes a move or a new grant.
* For `private-entry`, import the reviewed facade. If the symbol is absent, review the provider's interface and test its consumers.
* For a missing loading shape, export a placeholder from the widget's entry, declare it in the manifest, render it during loading, and test success, failure and retry. Run `npm run registration:generate`, review the diff, then run `npm run registration:check`.
* For a config change, set an explicit editor decision for the exact extensionless path. Use `none` unless access is needed. Registration by itself does not authorize a new path. Check the normal value, omitted settings, invalid input, references and reload behavior.
* For a durable writer, pair `YamlNotes.mjs` with `YamlNotes.record.yml` in the same persistence directory and add the declaration's repository-relative path to the record index. Use the [finance declaration](../../../__app_modules/money/finance/server/adapters/persistence/YamlFinanceDatastore.record.yml) as an example. Preserve unknown fields and original files if reads fail. Check that a missing file really is absent before creating it.

### Add or change a rule

Give each kind a stable policy ID, version, responsible owner, reason, registry, mode and checker in the catalog. Implement its reader in [tools/governance/checkers](../../../tools/governance/checkers), register the module in the CLI and test both a missed declaration and a valid repair. A checker may serve several kinds. Derive facts from source as data, keep discovery independent of registration and report any untested scope. Use strict Ajv schemas for new structured boundaries when practical. Include compatibility examples and tests for persisted data.

Use `off` for a visible inactive rule and `warn` while measuring findings. Review false positives, fix existing violations and exercise a failure and repair before promoting each objective rule to `block`. Advisory findings stay visible. An unavailable mandatory check, a missing required input or an empty mandatory inventory fails the command. Keep deployment and access decisions separate from registration.

### History and exceptions

The index check compares with HEAD. Push checks compare the exact branch update with its destination and use the main merge base for a new branch. CI also runs the destination's history checker when one exists. To reproduce the revision check from the candidate checkout, supply full object IDs.

```sh
npm run governance -- --full --ref "$(git rev-parse HEAD)" --base "$(git rev-parse HEAD^)"
```

Policy IDs, coverage and enforcement cannot regress. Old placeholder exceptions are tracked by role identity and can only shrink. A repaired exception must leave the list. The structured baseline and waivers start empty. Only an eligible legacy finding with the exact reviewed policy, version, code, subject and path can match. Entries require the owner, independent approver, reason, repair and an expiry date in UTC. Candidates cannot add or extend their own exceptions. Expired or obsolete entries require attention. Coverage gaps, permission failures and preservation failures cannot be waived. Existing architecture and API checks keep their own enforcement and baselines.
