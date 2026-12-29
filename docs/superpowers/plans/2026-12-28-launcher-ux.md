# Dayside Launcher UX Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Help a household member choose the right app and help an administrator find a device that needs attention.

**Architecture:** Keep LauncherApp inside AppChrome. Use the existing visibility-filtered directory and local preferences. Give the fleet a separate read-only inventory with links into Admin, and retain the existing household access boundaries.

**Tech Stack:** React, React Router, Mantine, Tabler, Dayside theme tokens, SCSS, Vitest, Playwright and Deslopify.

**Spec:** [Launcher UX brief](../specs/2026-12-28-launcher-ux.md) and [AppChrome](../specs/2026-12-27-app-chrome.md).

## Global Constraints

- Keep **Web Apps**, **Station Apps** and **Device Fleet** separate. Device Fleet stays admin-only. Exclude applets and widgets from tiles and settings.
- Keep the shared width and gutters, logo, fonts, appearance controls, phone navigation, current app routes, trial state and permission checks. Use existing theme roles in both schemes.
- The sole registry source is version-controlled owner YAML compiled by the registration pipeline. No separate copy table, mounted metadata or arbitrary runtime imports. No new backend, cross-device preference sync, live device commands, or changes to embedded runtimes. Preserve the existing browser key and preference fields.
- Use 44 × 44 px touch targets. Check 320, 390, 768, 1024 and 1440 px. Require 4.5:1 text contrast, 3:1 for large text per the rubric. Check 360 × 740 and a wide desktop separately.
- Review actual content locally. Never upload private screenshots without consent. Keep numbered captures outside the repo. No deployment during design review.

## Review Focus

1. A guest or revoked admin must never see private counts, device names or stale server details (Tasks 3 and 4).
2. A disabled favorite cannot reappear via a star, screen shortcut or settings (Tasks 1, 2 and 5).
3. A browser Back action after a local launch restores Station Apps (Task 2).
4. A playing device can have missing connection data. A stale report must never be called connected (Task 4).
5. A failed storage write must preserve the current edit and tell the user it is temporary (Task 5).

---

## File map and test environment

Paths below are repo-relative. `A=frontend/src/Apps`, `S=$A/station`, `C=frontend/src/lib/ui/chrome`, `F=tests/live/flow/station`. LauncherApp owns navigation and status. LauncherSettings owns preferences. HouseholdSummary owns setup actions. DeviceFleet owns inventory rendering. Create `$S/fleetRows.js` for pure filtering and status mapping. Keep launcher styles in `$S/station.scss` scoped to this app. Extend `$F/entry.runtime.test.mjs` and `$F/fixtures.mjs` using existing `installStationFixtures(context, overrides)`. Use the existing session tests as regression coverage.

Start from updated main. Locate the authoritative descriptions with `rg -n 'Select a show to watch|See what’s happening today' frontend/src __app_modules`. At 38988a5235 it is `$C/useAppLauncher.js`. Complete the registry prerequisite before editing any copy. Never patch generated output manually or duplicate the catalog in the UI. Check the current station route provider at `$S/screenLinks.js`.

Run these in the repo root. Build a clean preview before the baseline and rebuild after each implementation task. Keep the same port and independent browser contexts. Stop only your own preview before restarting it.

```bash
A=frontend/src/Apps
S=$A/station
C=frontend/src/lib/ui/chrome
F=tests/live/flow/station
export BASE_URL=http://127.0.0.1:5319
D=$(mktemp -d /private/tmp/launcher-ux.XXXXXX)
export D
K="$HOME/.codex/skills/deslopify/scripts"
P="$PWD/docs/superpowers/plans/2026-12-28-launcher-ux"
PW=(node_modules/.bin/playwright test --config tests/_infrastructure/config/playwright.config.mjs "$F/entry.runtime.test.mjs" --workers=1 --reporter=line)
npm --prefix frontend run build -- --outDir "$D/dist"
# In a second terminal using the same D
frontend/node_modules/.bin/vite preview frontend --host 127.0.0.1 --port 5319 --strictPort --outDir "$D/dist"
```

## Deslopify protocol for every view

Rubrics for [Web Apps](2026-12-28-launcher-ux/web/rubric.json), [Station Apps](2026-12-28-launcher-ux/station/rubric.json), [Household](2026-12-28-launcher-ux/household/rubric.json), [Fleet](2026-12-28-launcher-ux/fleet/rubric.json) and [Settings](2026-12-28-launcher-ux/settings/rubric.json) define jobs, references and named rules. Show them to the owner and freeze them before the first baseline. Keep the same criteria throughout.

- [ ] Run `uv run -q "$K/score.py" --controls` once per execution session. Stop on BROKEN. Read the skill references and reviewer brief.
- [ ] Before changing shared UI, capture **all five baselines**. In `$D/<view>/setup.mjs` export `default async ({context,page,phase})`. In context phase import the fixture by absolute repo path, install it, stub all writes and set the appearance preference. In page phase wait for the directory, then open the named tab, scroll to Your Household or open Launcher settings. For Household capture the full Web page plus the summary in view. Preserve real device count, name lengths and states in a locally redacted snapshot. Keep original records private. The one-device test fixture alone cannot demonstrate fleet density.
- [ ] For each view make a standalone HTML prototype in `$D/<view>/v1` using the same data and shell geometry. Review it before product edits. Number subsequent candidates. Inspect the settings sheet, keyboard focus, appearance menu, empty, failed, guest and completed states, filtered fleet and expanded server details. Repeat the same loop on the integrated preview.
- [ ] For each scheme and version use the following commands with `view`, `scheme`, `version` and `target` set to the view slug, dark or light, version and preview URL or prototype path. Use a fresh run directory. When the app scrolls inside AppChrome, check the last visible item and explicitly capture every missed scroll position via the hook. Include every screenful.

```bash
R="$D/$view/$scheme/$version"
mkdir -p "$R"
cp "$P/$view/rubric.json" "$R/"
export LAUNCHER_SCHEME="$scheme"
node "$K/shoot.mjs" "$target" "$R/page" --project "$PWD" --setup "$D/$view/setup.mjs"
# Open every PNG, record issues first, resolve BROKEN widths before scoring.
node "$K/measure.mjs" "$target" --project "$PWD" --setup "$D/$view/setup.mjs" --json "$R/measure.json"
# Only after privacy clearance. Use --tool only for Fleet.
flags=()
if [ "$view" = fleet ]; then flags=(--tool); fi
uv run -q "$K/score.py" --runs 3 "${flags[@]}" "$R"/*.png
# Once the independent reviewer supplies reviewer.json
uv run -q "$K/card.py" "$R/rubric.json" "$R/measure.json" "$R/reviewer.json"
uv run -q "$K/card.py" --compare "$D/$view/$scheme/before" "$R"
```

- [ ] Measure action latency with `--actions "$D/$view/actions.json"` on stubbed pages only. Use one isolated journey per file, e.g. `[{"name":"Study","click":"main a[href='/study']"}]`. For Station use Fitness, Household use screen setup, Fleet use the Not answering filter, Settings use the Study star. Check first visible response within 400 ms. Record anything unmeasurable.
- [ ] For baseline and final candidate give a fresh reviewer the runnable page, setup, `reviewer.md`, `rubric.md`, frozen rubric and measurements only. Require both desktop and touch journeys. Never supply earlier scores or design intentions. Keep the reviewer's JSON. If it fails, fix and repeat independent review at most twice.
- [ ] Fix hard gates first, then the weakest usability rule, then the most frequent visual failure. Reject stretched controls, detached copy and avoidable empty space. Compare the worst screenful. After three rounds without 0.05 improvement change the layout. Stop after eight rounds. Never relax limits. Require every visual run group to pass, the complete card to pass, no broken widths and a manual inspection. Report unavailable checks as unchecked. Open the local candidate and provide per-view desktop, phone and card comparisons, limitations and assumptions.

## Task 0: Registry prerequisite — preserve a single source

Read the [registration design](../specs/2026-12-28-application-registry-design.md) and [implementation plan](2026-12-28-application-registration.md). At planning time `station-registration-1228` contains the generator while main at 0552da5b02 does not. Coordinate with that work before implementation. Land its reviewed registry once, retaining the launcher's standalone station routes and admin boundaries. Keep the YAML migration separately reviewable.

**Files:** `tools/scripts/registration/{read,resolve,emit,cli}.mjs`, `tests/unit/registration/{read,resolve,output}.test.mjs`, owner files discovered by `discover(root)`, and the registration documentation. Generated files are outputs only.

**Interfaces:** Preserve `parseManifest(source,path)`, `discover(root) → [{path,manifest}]`, `launcherRows`, `matchWebApp`, static component imports and all route guards. Generate `stationRows` in the browser directory using only standalone station experiences, with the same `{id,label,href,description,icon}` shape as web rows.

- [ ] Add reader tests with the existing fixture helper. Convert the JS-only syntax tests to equivalent YAML shape and source-location checks. Preserve duplicate-ID, path traversal, missing-export and route-collision checks.

```js
it('accepts declarative owner YAML and rejects duplicate owner keys', () => {
  expect(parseManifest('owner: demo\nexperiences: []\nfeatures: []','manifest.yaml'))
    .toEqual({owner:'demo', experiences:[], features:[]});
  expect(() => parseManifest('owner: a\nowner: b','manifest.yaml')).toThrow(/manifest.yaml:2/);
});
```

- [ ] Run `npm run test:file -- tests/unit/registration/read.test.mjs`. Expect the existing JS parser to reject valid YAML.
- [ ] Use the current reader to enumerate the exact files, serialize their values using the installed yaml package and deep-compare every parsed record before removing its JS source. Convert only discovered root manifests in `__app_modules/<category>/<app>/`, `frontend/src/composition/` and `__backend/src/5_composition/`. Do not touch unrelated adapter manifests.
- [ ] Change discovery to `manifest.yaml` only. Reject parallel owner declarations. Use strict YAML, unique keys, a single document, no aliases or custom tags, and schema validation with file and line diagnostics. Retain resolver validation and static code generation. Keep `id` as the machine name and `label` as the human name. Use `entry.file` and `entry.exported` for mounting. Update path-sensitive fixtures, generation checks and docs.
- [ ] Verify equivalent destinations, roles, route order and permissions before copy edits. Add missing station icon and description fields to their owners and emit stationRows. In `$S/screenLinks.js` filter those rows using existing feature paths and screen exclusions. Assert `expect(stationRows.map(row => row.href).sort()).toEqual(['/fitness','/piano','/school','/screen'])` in browser parity tests. Do not include previews or widget-only entries.
- [ ] Run `npm run registration:generate && npm run registration:check && npm run test:file -- tests/unit/registration/ frontend/src/Apps/station/screenLinks.test.js`. Require green tests, deterministic re-generation and only expected source-path or station metadata differences. Stage explicit migrated inputs, generator, outputs and tests. Commit `Compile owner YAML into the existing application registry`.

## Task 1: Web Apps and shared navigation

**Files:** Modify `$A/LauncherApp.jsx`, `$S/station.scss` and the registry prerequisite’s owner YAML files for the IDs below. Regenerate derived outputs. Test `$C/useAppLauncher.test.jsx` and `$F/entry.runtime.test.mjs`.

**Interfaces:** Consume `useAppLauncher('Station')` and its authorized `apps`. Preserve `LaunchGrid({links, preferences})` for both app tabs. Expose a named region for each active directory using its h2.

- [ ] Add the exact copy contract to the existing launcher hook suite as a test expectation only. The helper `launcher` already injects auth. In the browser suite use the existing fixture and assert an enabled starred Study opens directly and a disabled Feed never renders.

```js
it('describes the job of each destination', () => {
  const { result } = launcher('Station', { data: { browserAccess: { signedIn: true, apps: ['admin','finance'] } } });
  expect(Object.fromEntries(result.current.apps.map(a => [a.id, a.description]))).toMatchObject({
    home: 'Control your smart home.',
    admin: 'Configure the system and its services.',
    auto: 'Review vehicle activity.',
    connect: 'Stay in touch with your household.',
    feed: 'Read news and articles.',
    finance: 'Build budgets and plan your finances.',
    health: 'Track your health and workouts.',
    life: 'Set goals, plan routines and grow.',
    media: 'Browse and play your media.',
    notes: 'Write and organize notes.',
    showrunner: 'Host and run a live show.',
    study: 'Plan what to learn and track your progress.'
  });
});
```

```js
test('visible favorite respects access', async ({page, context}) => {
  await installStationFixtures(context, { featuresOff: [{pages:['/feed']}] });
  await page.goto('/');
  await page.getByRole('button',{name:'Launcher settings'}).click();
  await page.getByRole('dialog').getByRole('button',{name:'Study'}).click();
  await page.keyboard.press('Escape');
  const grid = page.getByRole('region',{name:'Web Apps'});
  await expect(grid.locator('a.station-launch').first()).toHaveAccessibleDescription(/Starred/);
  await expect(grid.locator('a[href="/feed"]')).toHaveCount(0);
  await grid.getByRole('link',{name:'Study'}).click();
  await expect(page).toHaveURL(/\/study$/);
});
```

- [ ] Run `npm run test:file -- "$C/useAppLauncher.test.jsx"` and `"${PW[@]}" -g 'visible favorite'`. Expect old copy and missing region or star.
- [ ] Apply copy in the matching experience entries and run `npm run registration:generate`. Use a host microphone for Showtime and a settings gear for Admin. Keep the shared switcher consistent.
- [ ] In Dashboard combine the heading and normal status, omit “Default Household”, keep actionable errors, and give the selected chrome tab an inset underline. Preserve guest sign-in followed by the mobile trial link in keyboard order. Keep the trial shortcut visually secondary.
- [ ] Keep the four-column desktop and two-column phone grid. Use the existing star order and add a small visible star with accessible description independent of tile copy. Avoid new badges, borders inside tiles or filler.
- [ ] Rebuild, rerun both tests and apply the Web Apps protocol. Verify visually that star and heading baselines hold across wrapped descriptions.
- [ ] Commit only these files with `git commit -m "Clarify launcher destinations and make favorites recognizable"` after staging explicit paths.

## Task 2: Station Apps

**Files:** Modify `$A/LauncherApp.jsx` and `$S/station.scss`. Consume `$S/screenLinks.js`. Test `$S/screenLinks.test.js`, `$F/entry.runtime.test.mjs`.

**Interfaces:** Consume `screenLinks(featuresOff)` and Task 1's grid. Use router location state `launcherTab` on the current history entry. Preserve other state keys and `stationTrial: true` on Screen.

- [ ] Add the following browser test and retain the standalone route allowlist test.

```js
test('local station returns to its tab', async ({page,context}) => {
  await installStationFixtures(context,{featuresOff:[{pages:['/piano']}]});
  await page.goto('/');
  await page.getByRole('button',{name:'Station Apps'}).click();
  await expect(page.getByText('Opens on this device')).toBeVisible();
  await expect(page.locator('main a[href="/piano"],main a[href^="/app/"]')).toHaveCount(0);
  await page.getByRole('link',{name:'Screen',exact:true}).click();
  await expect(page.getByText('This browser is a screen')).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading',{name:'Station Apps'})).toBeVisible();
});
```

- [ ] Run `"${PW[@]}" -g 'local station'`. Expect missing cue.
- [ ] Add the cue beside the heading. Keep Screen, Fitness, Piano and School as one desktop row. Use “Start a workout.” and “Start a school session.” Keep the current local Screen trial.
- [ ] Replace the current history entry on tab changes. Use an allowed stored tab before the configured default when returning. Discard unauthorized fleet selections. Verify switching tabs does not trigger another auth check or expose private data.
- [ ] Rebuild and rerun the browser test plus `npm run test:file -- "$S/screenLinks.test.js"`. Apply the Station Apps protocol with descriptions on and off.
- [ ] Stage the task files and commit `Preserve the local station launch context`.

## Task 3: Household within Web Apps

**Files:** Modify `$S/HouseholdSummary.jsx`, `$S/station.scss`, `$S/HouseholdSummary.test.jsx`, `$F/entry.runtime.test.mjs`.

**Interfaces:** Retain `HouseholdSummary({adminScope, featuresOff})` and all four existing resource URLs. Expose one link per available resource using its count or setup action.

- [ ] Add the browser case below. Update existing member-text checks in both suites to check the same private resource link appearing and disappearing. Keep the delayed-response, denial, feature exclusion and no-private-read assertions.

```js
test('household actions reflect known counts', async ({page,context}) => {
  await installStationFixtures(context);
  await page.goto('/');
  await expect(page.getByRole('link',{name:'1 member'})).toHaveAttribute('href','/admin/household/members');
  await expect(page.getByRole('link',{name:'Set up a screen'})).toHaveCount(1);
  await expect(page.getByText('Getting Started')).toHaveCount(0);
});
```

- [ ] Run `"${PW[@]}" -g 'household actions'`. Expect the member count to be absent.
- [ ] Replace the avatar wall and extra Getting Started section with a compact, wrapping strip. Use count-aware labels and prioritize unfinished setup or restart actions. Give unavailable resources their existing retry behavior. Keep unresolved counts distinct from zero.
- [ ] Rebuild and run `npm run test:file -- "$S/HouseholdSummary.test.jsx"` and `"${PW[@]}" -g 'household|recheck|guest|restored'`. Require no stale private links after a scope change. Apply the Household protocol including zero, complete and failed states.
- [ ] Stage the task files and commit `Make household setup actions compact and permission-aware`.

## Task 4: Device Fleet

**Files:** Create `$S/fleetRows.js` and `$S/fleetRows.test.js`. Modify `$S/DeviceFleet.jsx`, `$S/station.scss`, `$F/entry.runtime.test.mjs`, `$F/fixtures.mjs`.

**Interfaces:** Consume the existing admin-scoped `GET /api/v1/fleet/devices` response and `kindOf(device)` from `frontend/src/modules/Admin/Household/devicesModel.js`. Produce `fleetRows(devices, {query = '', status = 'all'} = {})` returning rows with `id, name, kind, status, activity, lastSeenAt`. Keep ServerStats unchanged.

- [ ] Add these unit assertions with Vitest imports and a named import from `./fleetRows.js`. Exercise a 28-device sanitized inventory in the browser, including a connected player, a sleeping device and a device with no telemetry.

```js
it('keeps reporting separate from playback', () => {
  const devices = [
    {id:'a', name:'Den', connection:{state:'unknown'}, now:{title:'Fitness'}},
    {id:'b', name:'Desk', connection:{state:'not-heard', lastSeenAt:'2026-12-01T00:00:00Z'}},
    {id:'c', name:'Camera'}
  ];
  expect(fleetRows(devices).find(d => d.id==='a')).toMatchObject({status:'unknown',activity:'Fitness'});
  expect(fleetRows(devices,{status:'not-heard'}).map(d => d.id)).toEqual(['b']);
  expect(fleetRows(devices,{query:' CAMERA '})[0].status).toBe('unknown');
});
```

- [ ] In the existing scoped-revocation browser test assert `await expect(page.getByRole('button',{name:'Device Fleet'})).toHaveCount(0)` and `await expect(page.locator('a[href*="?device="]')).toHaveCount(0)` while pending and after access loss. Add `test('fleet filter survives details')` using a not-heard Desk fixture. Click Not answering then Desk, assert `await expect(page).toHaveURL(/devices\?device=b$/)`, go back and assert `await expect(page.getByRole('button',{name:'Not answering'})).toHaveAttribute('aria-pressed','true')`.
- [ ] Run `npm run test:file -- "$S/fleetRows.test.js"` and `"${PW[@]}" -g 'fleet filter|scoped account'`. Expect missing module and filter.
- [ ] Implement the pure mapping, case-insensitive trimmed name search, exact state filter and stable grouping by kind then name. Recognize connected, asleep, not-heard and unknown. Use “No status reported” for missing data. Show the source detail where meaningful. Never derive connectivity from playback.
- [ ] Render grouped rows with name, connection, activity and last contact. Give phone and tablet their own glyphs. Collapse secondary columns beneath the name on narrow screens. Keep device details one link per row with URL-encoded id. Use All, Not answering and No status reported filters. Store the selected filter in the current history entry alongside launcherTab. Clear search and filters together on no match. Preserve Refresh devices, Manage devices, server details and existing access checks.
- [ ] Rebuild and repeat tests plus `"${PW[@]}" -g 'private snapshot|separates station|guest'`. Require zero fleet reads before authorized selection. Apply Fleet protocol with `--tool` and the long inventory.
- [ ] Stage the task files and commit `Separate fleet status from activity in a grouped device inventory`.

## Task 5: Launcher settings and final verification

**Files:** Modify `$S/LauncherSettings.jsx`, `$A/LauncherApp.jsx`, `$S/station.scss`, `$F/entry.runtime.test.mjs`.

**Interfaces:** Keep `useLauncherPreferences(owner)` returning `{preferences, update, saved}`. Preserve `dayside.launcher.v1:`, href-based favorites, start values web and station, and the descriptions boolean. Use the shared Sheet and Mantine controls.

- [ ] Add the test below alongside the existing success and reload flow. Repeat the favorite test with Feed excluded and assert `await expect(dialog.getByRole('button',{name:'Feed'})).toHaveCount(0)` before starring Study.

```js
test('temporary preferences remain reversible', async ({page,context}) => {
  await installStationFixtures(context);
  await context.addInitScript(() => {
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function(k,v) {
      if (k.startsWith('dayside.launcher.v1:')) throw new Error('Storage blocked');
      return write.call(this,k,v);
    };
  });
  await page.goto('/');
  await expect(page.getByText('Station reachable')).toBeVisible();
  const opener = page.getByRole('button',{name:'Launcher settings'});
  await opener.click();
  const dialog = page.getByRole('dialog',{name:'Launcher settings'});
  const star = dialog.getByRole('button',{name:'Study'});
  await star.click();
  await expect(star).toHaveAttribute('aria-pressed','true');
  await expect(dialog.getByRole('status')).toHaveText('Changes last until you leave this page.');
  await star.click();
  await expect(star).toHaveAttribute('aria-pressed','false');
  await page.keyboard.press('Escape');
  await expect(opener).toBeFocused();
});
```

- [ ] Run `"${PW[@]}" -g 'temporary preferences|visible favorite'`. Expect the old storage message.
- [ ] Label the settings action explicitly on desktop. Preserve the accessible name and 44px icon on phones. Use a content-sized start selector, a labeled descriptions switch, and separate Web Apps and Station Apps star lists. Attach “Star apps to show them first.” to the list group. Keep storage feedback adjacent to the controls. Use the temporary message tested above on failure. Return focus via Sheet's returnFocusRef.
- [ ] Rebuild, run both tests and apply the Settings protocol. Check Escape, close, blocked storage, long labels and switches between users. Run the final protocol on every integrated view after cross-cutting style changes.
- [ ] Run `npm run audit:ui`, `npm run test:file -- "$S/" "$C/useAppLauncher.test.jsx" frontend/src/lib/theme/`, `npm run registration:check`, `"${PW[@]}"` and `git diff --check`. Require exit zero, no new audit findings and all tests passing. Run the browser suite against built assets because the wordmark tests intercept hashed chunks.
- [ ] Stage task files and commit `Clarify launcher preferences and storage feedback`. Report verified results and open issues separately. Follow the repository's direct-main process for authorized publication.
