# StationApp Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give a newly installed household a useful first stop at `/` where it can open an app, try a browser screen and find the next setup action.

**Architecture:** StationApp is a lazy browser route inside the existing shell. It shares app discovery with the brand switcher and reads optional household information only inside a verified admin boundary. The existing setup flow, Admin editors and screen host retain their responsibilities.

**Tech Stack:** React, React Router, Mantine, Tabler icons, Dayside UI, SCSS, Vitest, Playwright.

**Spec:** [StationApp design](../specs/2026-12-28-station-app.md)

## Global Constraints

- Preserve `/admin`, `/home`, all deep links, setup and access gates. Keep the existing paired-screen Station session independent.
- Use the shared app framework and existing API operations. No additional permissions, persistence, polling, remote dispatch or editor.
- Show “Web Apps” and “Screen Apps” first. Offer “Open a screen in this browser” without requiring a TV.
- Keep “Your Household” private and “Getting Started” conditional. No production data in tests or captures.
- Use the repository test configuration. Commit scoped files directly to main after review. No pull requests.

## Review Focus

1. A returning installer awaiting the first admin password must still reach enrollment (Task 3).
2. An app disabled by its screen ID alone must disappear even when the URL remains enabled (Task 1).
3. A session or household change during a slow read must immediately hide the previous household (Task 2).
4. An unreachable service must never produce a false empty-household prompt (Task 2).
5. A keyboard user leaving an unsaved note through the switcher heading can cancel and retain the draft (Task 4).

---

## Ownership and test commands

The file lists below are the change map. Keep Station composition in `frontend/src/Apps/StationApp.jsx` and its private components in `frontend/src/Apps/station/`. Leave the unused placeholder `frontend/src/Apps/RootApp.jsx` and paired-device code in `frontend/src/modules/Station/` untouched. The actual redirect and eager route chunk selection live in `frontend/src/main.jsx`.

Run from the repo root in Bash. Set these variables once per shell. Each task runs its indicated command twice.

```bash
V=node_modules/.bin/vitest
C=tests/_infrastructure/config/vitest.config.mjs
S=frontend/src/Apps/station
H=frontend/src/lib/ui/chrome
P=tests/_infrastructure/config/playwright.station.config.mjs
```

### Task 1: Share the web catalog and select safe screen destinations

**Files:**
- Modify: `frontend/src/lib/ui/chrome/useAppLauncher.js`
- Create: `frontend/src/Apps/station/screenLinks.js`
- Test: `frontend/src/lib/ui/chrome/useAppLauncher.test.jsx`, `frontend/src/Apps/station/screenLinks.test.js`

**Interfaces:**
- Consumes: `PublicAuthContext`, `useAccessSession(householdId)`, `getAllApps()` and `getApp(id)` from `frontend/src/lib/appRegistry.js`, `isUnder(path,prefix)` from `frontend/src/modules/Features/FeatureOff.jsx`.
- Produces: `useAppLauncher(app: string)` retains `home` and `apps`, adds `adminScope: string|null` and `signedOut: boolean`. Web entries gain `description: string`. `screenLinks(featuresOff: Feature[]): Array<{id:string,label:string,href:string,description:string,icon:string|null}>` returns local destinations.

- [ ] **1. Write failing tests.** Use the existing launcher test helper and its scoped session fixtures. Add these cases.

```js
it('includes all enabled web destinations on Station', () => {
  const { result } = launcher('Station', { data: { browserAccess: { signedIn: true, apps: ['finance'] } } })
  expect(result.current.home).toBe('/')
  expect(result.current.apps.map(a => a.id)).toEqual(['home','feed','finance','health','life','media','notes','showrunner','study'])
  expect(result.current.apps.every(a => a.description && a.icon)).toBe(true)
  expect(result.current.adminScope).toBeNull()
})
it('honors both screen and page exclusions', () => {
  expect(screenLinks([]).map(a => a.href)).toEqual(['/screen','/app/gratitude','/app/weekly-review','/app/school'])
  expect(screenLinks([{ pages: ['/app/school'], screenApps: ['gratitude'] }]).map(a => a.href))
    .toEqual(['/screen','/app/weekly-review'])
})
```

- [ ] **2. Run** `$V run --config "$C" "$H/useAppLauncher.test.jsx" "$S/screenLinks.test.js"`. Expect missing screenLinks and null Station home.
- [ ] **3. Extend useAppLauncher.** Map Station to `/` without adding it to the app array. Add a concise task description per existing entry, e.g. “Read or listen to your next lesson.” Keep existing filtering and canonical paths. Use optional page and screen arrays so a screen-only exclusion cannot break the web catalog. Return a non-null scope only for confirmed, current, signed-in admin grants with Admin enabled, no pending check, error, station mode or step-up. Use scopedSessionKey for scoped grants and the public context owner for explicit signed-in legacy grants only when the owner contains a user identity. Never infer private read permission from localhost. Identify signed-out sessions separately from denied or loading sessions.
- [ ] **4. Implement screenLinks** in the mapped file. Lead with `/screen` and follow with only the three IDs in the test, taking labels and icons from the registry. Require registered, parameter-free entries. Filter each URL by disabled page prefixes and each ID by disabled screenApps, tolerating missing arrays. Keep screen apps lazy. Exclude device commands, camera tools, diagnostics and parameterized apps.
- [ ] **5. Repeat step 2.** Expect both files green including existing access tests. Assert `expect(result.current.adminScope).toBeNull()` for a scoped admin with stepUpApps containing admin and for a stale context with pending true.
- [ ] **6. Commit** `git add "$H"/useAppLauncher{.js,.test.jsx} "$S"/screenLinks{,.test}.js && git commit -m "Share available app destinations with Station"`.

### Task 2: Add a private household summary with actionable setup hints

**Files:**
- Create: `frontend/src/Apps/station/HouseholdSummary.jsx`
- Test: `frontend/src/Apps/station/HouseholdSummary.test.jsx`

**Interfaces:**
- Consumes: Task 1 adminScope, `useApiResource(path, options)` from `frontend/src/lib/hooks/useApiResource.js`, existing Admin response formats.
- Produces: `HouseholdSummary({adminScope,featuresOff}): JSX.Element|null`. Key the inner reader by scope. It must unmount on lost access.

- [ ] **1. Write failing tests.** In the dayside-dom environment use MemoryRouter, MantineProvider and a mocked useApiResource. Supply synthetic data by path. Name the local render helper `summary(scope)` and return Testing Library’s render result.

```js
it('drops the previous household on revoke', () => {
  const { rerender } = summary('one')
  expect(screen.getByText('Member A')).toBeVisible()
  rerender(<HouseholdSummary adminScope={null} featuresOff={[]} />)
  expect(screen.queryByText('Member A')).toBeNull()
})
it('makes no private requests without a grant', () => {
  summary(null)
  expect(useApiResource).not.toHaveBeenCalled()
})
it('distinguishes an unknown screen inventory from zero', () => {
  // Fixture returns an error for screens and completed setup elsewhere.
  summary('one')
  expect(screen.getByText('Screens unavailable')).toBeVisible()
  expect(screen.queryByText('Getting Started')).toBeNull()
})
```

- [ ] **2. Run** `$V run --config "$C" "$S/HouseholdSummary.test.jsx"`. Expect missing component.
- [ ] **3. Implement HouseholdSummary** with independent, read-only requests under the keyed child. Use `dedupe:false` and `clearDataOnError:true`. Never retain stale content after a scope change. Omit disabled Admin subsection links and their reads. A failed section shows a short unavailable label and retry. Suppress private content on authorization failure.

| GET under /api/v1 | Display | Admin destination |
| --- | --- | --- |
| admin/household | members[].display_name with initials, generic “Member” fallback | /admin/household/members |
| screens | screens.length configured screens, never substitute preview fixtures | /admin/household/screens |
| admin/integrations | count of integrations with hasAuth, described as configured | /admin/system/integrations |
| admin/setup | unfinished apps and restartRequired only | /admin/household/setup |

- [ ] **4. Pin conditional guidance** with a test named `shows only actionable steps`. For a successful empty screens array assert `expect(screen.getByRole('link',{name:'Set up a screen'})).toHaveAttribute('href','/admin/household/screens')`. With one screen, one member, no restart and only on, off or by-hand apps assert `expect(screen.queryByText('Getting Started')).toBeNull()`. Show links for confirmed empty members or screens and unfinished apps or required restart. Never prompt for optional services. Exclude URLs, usernames, credentials, device IDs and setup answers from rendered output.
- [ ] **5. Test an account switch during loading** using real useApiResource with a deferred transport for scope one. Rerender scope two, resolve the first request and assert `expect(screen.queryByText('Member A')).toBeNull()` and `expect(screen.getByText('Member B')).toBeVisible()`.
- [ ] **6. Repeat step 2.** Expect green tests.
- [ ] **7. Commit** `git add "$S"/HouseholdSummary{,.test}.jsx && git commit -m "Summarize authorized household setup on Station"`.

### Task 3: Serve the discovery page at the root and preserve setup

**Files:**
- Create: `frontend/src/Apps/StationApp.jsx`, `frontend/src/Apps/station/station.scss`
- Modify: `frontend/src/main.jsx`, `frontend/src/lib/ui/chrome/useAppLauncher.js`
- Test: `tests/_infrastructure/config/playwright.station.config.mjs`, `tests/live/flow/station/fixtures.mjs`, `tests/live/flow/station/entry.runtime.test.mjs`

**Interfaces:**
- Consumes: Task 1 catalog, Task 2 summary and `PublicAuthContext`.
- Produces: default `StationApp(): JSX.Element`, `installStationFixtures(context: BrowserContext, overrides?: object): Promise<void>`. Overrides merge into the synthetic auth context.

- [ ] **1. Write the entry tests.** Follow `tests/_infrastructure/config/playwright.study.config.mjs` with port 4182, a separate temporary output directory and testDir `../../live/flow/station`. Adapt the network interception pattern in `tests/live/flow/study/fixtures.mjs`. Block external requests and sockets. Default to a configured household with signed-in browser admin, one member, no screens, no integrations and completed app setup. Stub the four GETs in Task 2 and supervision bootstrap. Match the current response shape for each. Exercise these assertions.

```js
test('starts without hardware', async ({page,context}) => {
  await installStationFixtures(context)
  await page.goto('/')
  await expect(page.getByRole('heading',{name:'Web Apps'})).toBeVisible()
  await expect(page.getByRole('heading',{name:'Screen Apps'})).toBeVisible()
  await expect(page.getByRole('link',{name:'Open a screen in this browser'})).toHaveAttribute('href','/screen')
  await expect(page.getByRole('link',{name:'Set up a screen'})).toBeVisible()
  await expect(page).toHaveURL(/\/$/)
})
test('continues first admin password setup', async ({page,context}) => {
  await installStationFixtures(context,{needsSetup:true,setupAdmin:'sample',browserAccess:{signedIn:false}})
  await page.goto('/')
  await expect(page).toHaveURL(/\/admin$/)
  await expect(page.getByText(/Set up this station.s administrator/)).toBeVisible()
})
```

- [ ] **2. Run** `npm run build --prefix frontend && node_modules/.bin/playwright test -c "$P"`. Expect the first test to fail on the current Admin redirect. Keep the second as a regression control.
- [ ] **3. Implement StationApp** using AppThemeProvider, DismissStackProvider, AppChrome with app="Station", useDocumentTitle and the existing UI tokens. Use one semantic main heading, section headings and a responsive grid of single links with decorative icons, task descriptions and visible focus. Use a Tabler display icon when registry art is missing. Render the browser trial as a normal same-tab link, never an iframe. Keep touch targets at least 44px high. Give empty sections a short explanation. Show “Station reachable” only after a successful context check. On failure show a retry using context.reload. During rechecks conceal stale private content. Offer signed-out visitors “Sign in” through the existing guarded `/admin` entry when enabled. Render HouseholdSummary last. In useAppLauncher.js expose a StationLauncherProvider that calls the existing lookup once for Station and supplies its result to both StationApp and the wordmark. Retain the existing hook behavior outside the provider and obey React hook ordering. Verify one scoped session request per mount.
- [ ] **4. Wire the route** in `frontend/src/main.jsx`. Split the shared Admin/root chunk matcher into exact root and Admin-only patterns. Lazy-load StationApp for root inside BrowserAppViewport with RouteActivity appId="root". For `needsSetup && setupAdmin` retain the replace redirect to `/admin` so LoginScreen finishes enrollment. Keep SetupCheck in charge of `/setup`. Preserve the current supervision, pairing, invite, feature and leave-guard wrappers. Do not add a new auth grant.
- [ ] **5. Add a new-household case** with `{needsSetup:true,newHousehold:true,setupAdmin:null}` and assert `await expect(page).toHaveURL(/\/setup$/)`. For a signed-out visit disable Feed and assert `await expect(page.locator('a[href="/feed"]')).toHaveCount(0)` and `expect(privateRequests).toEqual([])` using a request listener for the four Task 2 paths. Repeat step 2. Expect all cases green.
- [ ] **6. Commit** `git add frontend/src/main.jsx "$H/useAppLauncher.js" frontend/src/Apps/StationApp.jsx "$S/station.scss" "$P" tests/live/flow/station/{fixtures,entry.runtime.test}.mjs && git commit -m "Open Dayside Station at root after setup"`.

### Task 4: Connect setup and the global switcher, then verify the journey

**Files:**
- Modify: `frontend/src/modules/Admin/Household/AppSetup.jsx`, `frontend/src/lib/ui/chrome/DaysideWordmark.jsx`, `frontend/src/lib/ui/chrome/_chrome.scss`
- Test: `frontend/src/lib/ui/chrome/DaysideWordmark.test.jsx`, `frontend/src/lib/ui/chrome/webApps.geometry.test.jsx`, `__app_modules/personal/notes/browser/NotesApp.test.jsx`, `tests/live/flow/station/entry.runtime.test.mjs`
- Document: `__docs/reference/station-app.md`

**Interfaces:**
- Consumes: Task 3 route and fixtures, AppBrand’s `AppLink` and `navigate(event,href)`, Admin’s `GuardedLink`.
- Produces: switcher heading and setup exit linking to `/` with existing navigation protections.

- [ ] **1. Write failing navigation tests.** Reuse the wordmark mount helper. In Notes extend the existing unsaved-draft test with MantineProvider, open the switcher, decline confirmation on the Station heading and assert `expect(screen.getByLabelText('Title')).toHaveValue('Draft')`. In Playwright open `/admin/household/setup`, click “Explore Dayside Station” and assert `await expect(page).toHaveURL(/\/$/)`.

```js
it('links the launcher title to Station', () => {
  fireEvent.contextMenu(mount())
  const dialog = screen.getByRole('dialog', { name: 'Dayside Station' })
  fireEvent.click(within(dialog).getByRole('link', { name: 'Dayside Station' }))
  expect(screen.getByRole('main').textContent).toBe('/')
})
```

- [ ] **2. Run** `$V run --config "$C" "$H/DaysideWordmark.test.jsx" __app_modules/personal/notes/browser/NotesApp.test.jsx`. Expect the missing heading link to fail.
- [ ] **3. Replace the popover title div** with AppLink to `/`, preserving titleId, the dialog label, guarded navigation and dismiss behavior. Keep grid destinations separate. Update the existing first-focus test to expect the Station heading, and scope the icon and column assertions to .ds-launcher__apps links in the wordmark and geometry tests. Add “Explore Dayside Station” via GuardedLink beside the App setup introduction. Preserve the existing screen trial and setup redirects.
- [ ] **4. Run** `$V run --config "$C" "$H/" "$S/" frontend/src/modules/Auth/ __app_modules/personal/notes/browser/NotesApp.test.jsx`. Expect zero failures, including prior long-press, Escape, home, access and layout cases.
- [ ] **5. Verify the built journey** with `npm run build --prefix frontend && node_modules/.bin/playwright test -c "$P" && node_modules/.bin/playwright test -c tests/_infrastructure/config/playwright.study.config.mjs`. Expect all tests green. At 390×844 dark and 1440×900 light exercise setup → Station → Study → switcher heading → Station and the browser screen trial → Back. Stub a minimal screen configuration for the existing renderer and assert visible screen content before returning. Assert `expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)` on Station and verify keyboard focus and touch on both exits.
- [ ] **6. Review and document.** Apply Deslopify to the admin, signed-out, empty and error states and the updated switcher using synthetic fixtures. Check widths 320, 390, 768, 1024 and 1440. Correct any clipping, focus loss or inaccessible controls and repeat affected tests. Record measured outcomes, unverified gates and the first-run path in the reference. Keep captures outside the repository.
- [ ] **7. Commit** `git add "$H"/{DaysideWordmark.jsx,DaysideWordmark.test.jsx,webApps.geometry.test.jsx,_chrome.scss} frontend/src/modules/Admin/Household/AppSetup.jsx __app_modules/personal/notes/browser/NotesApp.test.jsx tests/live/flow/station/entry.runtime.test.mjs __docs/reference/station-app.md && git diff --cached --check && git commit -m "Link setup and the app switcher back to Station"`. After whole-change review, push the authorized commits directly to main and compare the local and remote SHA.
