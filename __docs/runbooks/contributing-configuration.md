# Add a household app's YAML configuration

[Governance guide](../reference/core/governance.md) · [Development setup](../../.github/CONTRIBUTING.md#development-setup)

Use this recipe when a household decides how an app should behave. A reading
goal's **enabled** switch belongs here. The minutes a reader has logged are
[stored records](../../__contracts/records.yml) with a writer, recovery rules
and preservation tests. For system overrides, credentials, devices and user
settings, use the [configuration reference](../reference/core/configuration.md).

The worked example adds an optional `reading-goal` setting. It follows the
existing [Agenda opt-in](../../__backend/src/0_system/config/agenda-config.test.mjs).
Use synthetic values. Only templates and test fixtures belong in the repository.

## 1. Choose the path and who can edit it

Use a stable app ID, a domain folder and a filename for the policy. Use
`config` for the main policy and a distinct name such as `goals` for a facet.
In [householdConfig.mjs](../../shared/contracts/householdConfig.mjs), add the
following entries inside their respective frozen maps.

```js
// HOUSEHOLD_APP_CONFIGS
'reading-goal': 'reading/goals',

// HOUSEHOLD_APP_CONFIG_ADMIN_ACCESS
'reading/goals': 'none',
```

The lookup key is the app ID. The editor decision uses the exact relative
path without an extension. The default household loads `household/reading/goals.yml`
or the existing `.yaml` variant. Keep only one file.

* Choose `none` unless the Admin YAML browser needs `read` or `write`.
  [The store](../../__backend/src/1_adapters/persistence/yaml/YamlAdminConfigStore.mjs)
  checks the path. User permissions still apply. A dedicated form also needs
  its own reviewed `ADMIN_ID_TO_APP` mapping.
* For this opt-in, add `'reading-goal'` to `COLOCATED_ONLY_HOUSEHOLD_APPS`
  so a leftover `apps/` file cannot turn it on. For other apps the
  [loader](../../__backend/src/0_system/config/configLoader.mjs) can use legacy
  settings when the registered file is absent. A damaged registered file
  suppresses that fallback.

## 2. Give setup and the reader the same defaults

Each registered path needs a setup template or a documented reason for
omitting it. For Reading Goal, create a pair under
`__config/templates/household/reading/`. In `goals.example.yml`, follow the
[Agenda template](../../__config/templates/household/agendas/config.example.yml).
The unquoted slot lets setup render a boolean.

```yaml
enabled: {{READING_GOAL_ENABLED}}
```

In `goals.intake.yml`, follow the [Agenda questions](../../__config/templates/household/agendas/config.intake.yml).

```yaml
app: reading-goal
title: Reading goal
reload: boot
opt_in: READING_GOAL_ENABLED
asks:
  - id: READING_GOAL_ENABLED
    kind: yes-no
    prompt: Enable the reading goal?
    default: false
```

[Setup](../../__backend/src/1_adapters/setup/SetupTemplates.mjs) checks the
registered path and slot names. An opt-in names the first yes-no question
and defaults to false. Use `live` only when the consumer picks up reloads.

For an app configured later, use the [camera archive reader](../../__app_modules/household/camera/server/composition/ConfiguredCameraJobRuntimeGateway.mjs)
as an example. It returns no archive plan until the household defines its
cameras and storage. In [HOUSEHOLD_APP_CONFIG_NO_TEMPLATE](../../shared/contracts/householdConfig.mjs),
the exact key `camera/archive` has a `reason` explaining that behavior and
`evidence` pointing to the reader. Cite a tracked reader or editor that
names the app ID as a string literal. Test the absent file. Remove the
decision if you add a template or retire the path. This choice grants no
Admin access and validates no fields.

Add `'reading-goal': { enabled: 'boolean' },` to `fields` in
[appConfigValidation.mjs](../../__backend/src/0_system/utils/appConfigValidation.mjs).
Registered files require a YAML mapping. These field checks cover selected
non-null values. They allow unknown keys and leave required fields, ranges
and cross-field rules to the owner.

Read the setting at server composition and pass the decision to the feature,
as [Agenda does at startup](../../__backend/src/app.mjs).

```js
const settings = configService.getHouseholdAppConfig(householdId, 'reading-goal');
const enabled = settings?.enabled === true;
```

Missing files, absent keys and invalid switches all leave this feature off.
[ConfigService](../../__backend/src/0_system/config/ConfigService.mjs) also
accepts an `{ invalid }` option when malformed input needs a different fallback.
Document any inheritance and precedence in the owner reference. Household
settings do not inherit the system environment merge. If a format changes,
explain how existing files still load and test old and new forms. There is
no automatic version migration here.

## 3. Prove enforcement and recovery

Run from the repository root with the development dependencies installed.

```sh
npm run governance
node --test tools/governance/checkers/configuration.test.ts
npm run test:file -- shared/contracts/householdConfig.test.mjs \
  __backend/src/1_adapters/setup/SetupTemplates.test.mjs \
  __config/templates/app-intakes.test.mjs \
  __config/templates/optional-configs.test.mjs \
  __backend/src/0_system/config/agenda-config.test.mjs \
  tests/isolated/composition/householdConfigWarnings.test.mjs
```

* **Repository checks.** The [configuration checker](../../tools/governance/checkers/configuration.ts)
  runs locally, in Git hooks and in CI. Omit the editor entry and
  `configuration.conformance` blocks the change with `editor`. Restore
  `'reading/goals': 'none'` and rerun. An unregistered household app template
  also blocks. Setup reads `.example.yml` only. A missing setup decision
  blocks with `setup`. The JSON report lists reviewed paths without templates
  under `reviewedAbsent` and counts only real templates as discovered.
* **Owner tests.** Extend the [setup cases](../../__config/templates/app-intakes.test.mjs)
  and adapt the Agenda loader test for your app. Test absence, a legacy
  file, both switch values and actual feature behavior. Run the new test
  path with `npm run test:file -- <path>`.
* **Runtime.** In a [temporary household fixture](../../tests/isolated/composition/householdConfigWarnings.test.mjs),
  use `enabled: "false"`. Expect `config.shape.invalid` at key `enabled`,
  unchanged file contents and an unrelated app still available. Verify
  **Admin → System → Config** reports the path and key. Repair the fixture
  with `enabled: false`, restart for this boot setting and check the warning
  clears. [Preserve references and unknown fields during repair](../reference/core/configuration.md#recovering-from-a-settings-warning).
