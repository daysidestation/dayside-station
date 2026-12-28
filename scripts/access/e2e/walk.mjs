#!/usr/bin/env node
/**
 * Walks the Access view in a headless browser against the disposable installation
 * serve.mjs holds up: the owner first, then a member who is no administrator.
 *
 *   node scripts/access/e2e/serve.mjs --state /tmp/access-e2e/state.json &
 *   node scripts/access/e2e/walk.mjs  --state /tmp/access-e2e/state.json --shots /tmp/access-e2e
 *
 * Prints one row a check and exits 1 when any fails. `--only overview,links` runs some.
 * The steps change the installation (a role, a mode, a place), so walk a fresh one.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import yaml from 'js-yaml';
import { ORIGIN, ask, openBrowser, readState, sessionFor } from './browser.mjs';
import { cameraAllows, cameraEvidence, cameraInReport, cameraTag, REFUSED } from './cameraEvidence.mjs';

const { values } = parseArgs({ options: { state: { type: 'string' }, shots: { type: 'string', default: '/tmp/access-e2e' }, only: { type: 'string' } } });
if (!values.state) throw new Error('Usage: walk.mjs --state <file> [--shots <dir>] [--only step,step]');
const state = readState(values.state);
mkdirSync(values.shots, { recursive: true });

const OWNER = 'admin', ADMIN = 'steward', MEMBER = 'resident';
const HOME = '/admin/access';
const art = '/api/v1/art/featured';
const nfc = '/api/v1/device/:deviceId/nfc/admin';
const cameraLabel = 'Watch the cameras and their recordings';
const rows = [];
const check = (step, name, pass, evidence = '') => {
  rows.push({ step, name, pass: Boolean(pass), evidence });
  console.log(`${pass ? 'pass' : 'FAIL'}  ${step}  ${name}${evidence ? '  ' + evidence : ''}`);
};
const requireCheck = (step, name, pass) => {
  check(step, name, pass);
  if (!pass) throw new Error('Failed prerequisite');
};
const shot = async (page, name) => { await page.screenshot({ path: join(values.shots, name + '.png'), fullPage: true }); };
const events = name => readFileSync(state.events, 'utf8').split('\n').filter(line => line.includes(`"event":"${name}"`)).map(line => JSON.parse(line));
const cli = (...args) => spawnSync(process.execPath, ['tools/cli/iam-rollout.mjs', ...args], { env: state.env, encoding: 'utf8', timeout: 120000 });
const switches = () => readFileSync(join(state.data, 'system/auth/iam-rollout.yml'), 'utf8');
const text = locator => locator.innerText().then(value => value.replace(/\s+/g, ' ').trim());

const browser = await openBrowser(state);
let current = null;
async function signedIn(id, phone = false) {
  const visitor = await browser.visitor(phone ? { width: 390, height: 844 } : {});
  if (phone) await visitor.context.addInitScript(() => localStorage.setItem('ds-color-scheme', 'dark'));
  const { page } = visitor;
  current = page;
  await page.goto(ORIGIN + '/admin/access', { waitUntil: 'domcontentloaded' });
  await page.getByLabel('Username').fill(id);
  await page.getByLabel('Password', { exact: true }).fill(state.passwords[id]);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByLabel('Username').waitFor({ state: 'detached', timeout: 30000 });
  return visitor;
}
const open = async (page, path, ready) => {
  await page.goto(ORIGIN + path, { waitUntil: 'domcontentloaded' });
  await ready.first().waitFor({ timeout: 45000 });
};
const control = (scope, role, name) => scope.getByRole(role, { name, exact: typeof name === 'string' });
const button = (scope, name) => control(scope, 'button', name);
const region = (page, name) => control(page, 'region', name);
const search = page => control(page, 'searchbox', 'Find an action, API or page');
const picker = page => control(page, 'combobox', 'Looking at');
const household = page => control(page, 'navigation', 'In this household');
const review = page => region(page, 'Review the change');
const through = page => region(page, 'Gets access through');
const enter = locator => locator.press('Enter');
const ready = locator => locator.waitFor({ timeout: 45000 });
const focused = locator => locator.evaluate(el => el === document.activeElement);
const query = page => new URL(page.url()).searchParams;
const linkTo = (scope, path) => scope.getByRole('link').and(scope.locator(`a[href="${HOME}/${path}"]`));
const linksTo = (scope, kind) => scope.getByRole('link').and(scope.locator(`a[href^="${HOME}/${kind}/"]`));
const disclosure = page => button(page, 'Who has it, warnings and changes');
const detail = (page, id) => page.getByRole('article').filter({ has: page.getByText(id, { exact: true }) });
const operation = (page, id) => control(page, 'link', new RegExp('\\b' + id.replaceAll('.', '\\.') + '$'));

async function readRecords(page) {
  const show = disclosure(page);
  await ready(show);
  if (await show.getAttribute('aria-expanded') === 'false') await enter(show);
  const callers = region(page, 'Who can use it');
  await ready(callers);
  return callers;
}

// Count starts as well as completed answers. A failed or pending request still counts.
function watchNavigation(page, calls) {
  const selected = path => [art, nfc, '/api/v1/camera', '/budget'].includes(path)
    || path.startsWith('/api/v1/device/') && path.endsWith('/nfc/admin');
  let starts = 0;
  page.on('request', request => { if (selected(new URL(request.url()).pathname)) starts++; });
  return () => starts === 0 && !calls.some(call => selected(call.path.split('?')[0]));
}

async function checkPolicy(page, step, name, revision) {
  const policy = await ask(state, await sessionFor(state, OWNER), 'GET', 'admin/access');
  const recent = region(page, 'Recent changes');
  await ready(recent);
  const label = policy.value?.history?.length ? 'Revision ' + revision : 'Nothing has been published yet.';
  const shown = await recent.getByText(label, { exact: true }).count() === 1;
  check(step, name, policy.status === 200 && policy.value?.revision === revision && shown
    && !await page.getByText('No policy is saved yet', { exact: true }).count(), 'revision ' + revision);
}

async function legacyLinks(page) {
  const map = button(page, /Map a tag on a phone.*nfc\.tags\.map/);
  const variant = operation(page, 'nfc.admin~map');
  const role = control(page.getByRole('table'), 'link', 'Administrator');
  for (const path of ['/roles?q=admin', '/role?q=admin', '?kind=role&q=admin']) {
    await open(page, HOME + path, role);
    check(2, 'role search ' + path, await picker(page).inputValue() === 'roles'
      && await control(page, 'searchbox', 'Filter roles').inputValue() === 'admin' && await search(page).count() === 0);
  }
  await enter(role);
  await ready(region(page, 'Who has it').getByRole('link').first());
  await search(page).fill('nfc.tags.map');
  await ready(map);
  await enter(map);
  await ready(variant);
  const before = page.url();
  const source = control(page.locator('.access-map__sources'), 'link', 'Administrator');
  check(2, 'Enter opens a named action from the selected role', query(page).get('who') === 'role:admin'
    && query(page).get('permission') === 'nfc.tags.map' && await source.count() === 1
    && await map.getAttribute('aria-expanded') === 'true');
  await enter(variant);
  await verifyVariant(page, 'Enter opens the exact operation variant and both requirements');
  await page.goBack();
  await ready(variant);
  check(2, 'Back restores the role, filter, action and variant focus', page.url() === before
    && await search(page).inputValue() === 'nfc.tags.map' && await focused(variant));
  for (const path of ['/permissions?q=nfc.tags.map', '/permission?q=nfc.tags.map', '?kind=permission&q=nfc.tags.map']) {
    await open(page, HOME + path, map);
    check(2, 'permission search ' + path, await search(page).inputValue() === 'nfc.tags.map'
      && await button(page, 'All').getAttribute('aria-pressed') === 'true');
  }
  await open(page, HOME + '/permission/nfc.tags.map', variant);
  check(2, 'the old permission detail opens the action', await map.getAttribute('aria-expanded') === 'true'
    && await page.getByText('nfc.tags.read', { exact: true }).count() > 0);
  for (const path of ['/apis?type=http&q=nfc%2Fadmin', '/operation?type=http&q=nfc%2Fadmin', '?kind=operation&channel=http&q=nfc%2Fadmin']) {
    await open(page, HOME + path, variant);
    check(2, 'API search ' + path, await search(page).inputValue() === 'nfc/admin'
      && await button(page, 'APIs').getAttribute('aria-pressed') === 'true'
      && await control(page, 'combobox', 'Type of API').inputValue() === 'http'
      && await operation(page, 'nfc.admin~remove').count() === 1);
  }
  await open(page, HOME + '/operation/nfc.admin~map', detail(page, 'nfc.admin~map'));
  await verifyVariant(page, 'the old operation detail keeps the exact variant');
  await open(page, HOME + '/role/admin?edit=1', region(page, 'Who has it').getByRole('link').first());
  check(2, 'a built-in role stays read only through edit=1', await picker(page).inputValue() === 'role:admin'
    && await button(page, 'Retire this role').count() === 0 && await control(page, 'textbox', 'Name').count() === 0);
  const grants = control(page, 'group', /^Gives [\d,]+ of [\d,]+ actions$/);
  const branch = control(grants, 'checkbox', 'Everything in automotive');
  const remove = button(control(page, 'group', 'Holds'), 'Stop holding automotive.*');
  for (const path of ['/roles/new', '/new-role']) {
    const name = control(page, 'textbox', 'Name');
    await open(page, HOME + path, name);
    check(2, 'new role ' + path, await name.inputValue() === '' && await picker(page).inputValue() === 'new');
  }
  // An empty role lists the same branch in its picker. Only a grant has both controls.
  await enter(button(grants, 'Collapse all'));
  await ready(grants.getByText(/automotive\.\*/));
  await enter(button(grants, 'Expand all'));
  await ready(branch);
  check(2, 'the empty draft lists the branch without holding it', await remove.count() === 0
    && await branch.getAttribute('aria-checked') === 'false' && !await branch.isChecked());
  await open(page, HOME + '/new-role?give=automotive', remove);
  await enter(button(grants, 'Expand all'));
  await ready(branch);
  check(2, 'give prepares the named branch for review', await picker(page).inputValue() === 'new'
    && await control(page, 'textbox', 'Name').inputValue() === '' && await remove.isEnabled()
    && await branch.isChecked() && await branch.getAttribute('aria-checked') === 'true');
  await enter(button(control(page, 'group', 'Changes not yet published'), 'Cancel'));
}

async function verifyVariant(page, name) {
  const entry = detail(page, 'nfc.admin~map');
  await ready(entry.getByText(nfc, { exact: true }));
  const primary = entry.locator('.access-map__needed').filter({ hasText: 'Main permission' });
  const extra = entry.locator('.access-map__needed').filter({ hasText: /also needs/i });
  check(2, name, await entry.getByText('POST', { exact: true }).count() === 1
    && await entry.getByText('map', { exact: true }).count() === 1
    && await primary.getByText('nfc.tags.map', { exact: true }).count() === 1
    && await extra.getByText('nfc.tags.read', { exact: true }).count() === 1);
}

async function phoneWalk() {
  const { page, calls } = await signedIn(OWNER, true);
  const safe = watchNavigation(page, calls);
  await ready(household(page));
  await enter(button(page, 'Toggle admin navigation'));
  const menu = control(page, 'navigation', 'Primary');
  await enter(control(menu, 'link', 'Access'));
  await ready(household(page));
  await enter(control(household(page), 'link', /^Actions/));
  await ready(search(page));
  await search(page).fill('not-a-real-verb-420182');
  await ready(page.getByText('No matches. Try another name, ID or address.', { exact: true }));
  check(3, 'the Admin menu opens Actions and a missing search has no results', await page.locator('.access-map__row').count() === 0);
  await search(page).fill('');
  await control(page, 'combobox', 'Show').selectOption('apis');
  await search(page).fill(nfc);
  const variant = operation(page, 'nfc.admin~map');
  await ready(variant);
  await enter(variant);
  await ready(detail(page, 'nfc.admin~map'));
  await page.goBack();
  await ready(variant);
  check(3, 'phone Back restores the variant and its address filter', await focused(variant)
    && await search(page).inputValue() === nfc && await control(page, 'combobox', 'Type of API').inputValue() === 'http');
  await page.keyboard.press('/');
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const visible = await search(page).evaluate(el => {
    const field = el.getBoundingClientRect();
    const pane = el.closest('.ds-chrome__main').getBoundingClientRect();
    const top = Math.max(pane.top, ...['.access-map__mode', '.access-map__heading'].map(selector =>
      document.querySelector(selector).getBoundingClientRect().bottom));
    const ring = parseFloat(getComputedStyle(el).outlineWidth) + parseFloat(getComputedStyle(el).outlineOffset);
    return el === document.activeElement && el.matches(':focus-visible') && el.labels[0].getBoundingClientRect().top >= top
      && field.top - ring >= top && field.bottom + ring <= pane.bottom
      && field.left - ring >= pane.left && field.right + ring <= pane.right;
  });
  check(3, 'the 390 dark phone keeps the search and focus ring clear of the sticky header', visible
    && await search(page).inputValue() === nfc && await page.evaluate(() => innerWidth === 390
      && document.querySelector('#admin-theme').dataset.mantineColorScheme === 'dark'
      && document.documentElement.scrollWidth <= innerWidth + 1));
  check(3, 'the phone sends no selected request', safe());
  await shot(page, '03c-phone');
  await page.context().close();
}

async function checkHolder() {
  const { page } = await signedIn(OWNER);
  const grants = control(page, 'group', /^Gives 1 of [\d,]+ actions$/);
  await open(page, HOME + '/role/camera-viewers', control(grants, 'link', REFUSED.permission));
  const holders = region(page, 'Who has it');
  await ready(linkTo(holders, 'person/' + MEMBER));
  check(4, 'the saved role names the camera action and its actual holder and source',
    await grants.getByText('Named directly', { exact: true }).count() === 1
    && await holders.getByText('given in the access policy', { exact: true }).count() === 1
    && await linksTo(holders, 'person').count() === 1);
  await page.context().close();
}

// Membership rewrites the fixture's initial JSON profile as YAML.
const memberDisplayName = () => yaml.load(readFileSync(join(state.data, 'users', MEMBER, 'profile.yml'), 'utf8')).display_name;

async function readCamera(member) {
  const tag = cameraTag();
  const { status } = await ask(state, { ...member, referer: ORIGIN + '/' + tag }, 'GET', REFUSED.path);
  return { status, tag };
}

const steps = {
  /** 1. The mode, real counts, what is unchecked, and the seeded policy. */
  async overview() {
    const seeded = events('iam.policy.seeded');
    const started = events('iam.warning.started')[0];
    const boot = Date.parse(readFileSync(state.events, 'utf8').split('\n', 1)[0].match(/"ts":"([^"]+)"/)[1]);
    check(1, 'policy seeded once, as revision 1', seeded.length === 1 && seeded[0].data.revision === 1);
    // The judge saves the policy as it starts. How long the server took to get there depends on the host.
    check(1, 'seeded as the judge started, with no failure logged', seeded[0] && started && Date.parse(seeded[0].ts) <= Date.parse(started.ts) + 15000
      && !events('iam.policy.seed_failed').length && !events('iam.warning.unavailable').length,
    `${seeded[0] ? Date.parse(seeded[0].ts) - boot : '?'} ms after the server's first event`);
    const { page } = await signedIn(OWNER);
    await ready(household(page));
    const model = (await ask(state, await sessionFor(state, OWNER), 'GET', 'admin/access/model')).value;
    const expected = { People: model.counts.people, Screens: model.index.screens.length,
      Services: model.counts.services, Actions: model.counts.permissions };
    const shown = await household(page).getByRole('link').allTextContents();
    const same = shown.length === 4 && Object.entries(expected).every(([label, count]) =>
      Number.isSafeInteger(count) && shown.filter(row => row === label + count.toLocaleString()).length === 1);
    check(1, 'People, Screens, Services and one Actions count match the model', same,
      Object.entries(expected).map(([label, count]) => label + ' ' + count).join(', '));
    check(1, 'mode reads Warn', await button(page, 'Warn').getAttribute('aria-pressed') === 'true' && model.mode === 'warn');
    check(1, 'policy shows as saved, revision 1', model.policySaved === true && model.policyRevision === 1);
    await checkPolicy(page, 1, 'the saved policy agrees with the Overview', 1);
    await shot(page, '01-overview');
    await enter(control(household(page), 'link', /^Screens/));
    const screens = page.getByRole('table').filter({ has: control(page, 'button', 'Sort by screen') });
    await ready(screens);
    const listed = await linksTo(screens.getByRole('rowheader'), 'screen').evaluateAll(links => links.map(link => link.getAttribute('href')));
    check(1, 'the Screens table lists the indexed screens', listed.length === expected.Screens
      && model.index.screens.every(({ id }) => listed.filter(path => path === HOME + '/screen/' + encodeURIComponent(id)).length === 1));
    await enter(control(control(page, 'navigation', 'Access'), 'link', 'Warnings'));
    const unchecked = page.locator('#not-covered');
    await ready(unchecked);
    const figures = await text(unchecked);
    const missing = model.unchecked.undeclared;
    const missingShown = missing === null ? /How many APIs are missing from the contracts is not known: [^.]+/.test(figures)
      : missing === 0 ? figures.includes('No API is missing from the contracts.')
        : figures.includes(missing.toLocaleString() + ' APIs are missing from the contracts')
          || await button(unchecked, 'APIs missing from the contracts: ' + missing.toLocaleString()).count() === 1;
    check(1, 'Not checked gives its figures, and a reason beside each "?"', missingShown
      && await button(unchecked, 'APIs that check for themselves: ' + model.unchecked.routes.toLocaleString()).count() === 1
      && !await unchecked.getByText('?', { exact: true }).count());
    await page.context().close();
  },

  /** 2. From a named API to its permission, role holders and a paired screen, and back. */
  async links() {
    const { page, calls } = await signedIn(OWNER);
    const safe = watchNavigation(page, calls);
    await ready(household(page));
    await control(page, 'searchbox', 'Search access').fill('art featured');
    const result = linkTo(region(page, 'Search results'), 'operation/art.featured.get');
    await ready(result);
    await shot(page, '02a-search-api');
    await enter(result);
    const api = detail(page, 'art.featured.get');
    await ready(api.getByText(art, { exact: true }));
    const callers = await readRecords(page);
    const screens = linksTo(control(callers, 'group', 'Screens'), 'screen');
    await ready(screens.first());
    const screenCount = await screens.count();
    const permission = api.getByRole('link').filter({ hasText: 'art.read' });
    check(2, 'the API page names its permission and its callers', await permission.count() === 1
      && await api.getByText('GET', { exact: true }).count() === 1 && await linksTo(callers, 'person').count() > 0);
    const owner = callers.getByRole('listitem').filter({ has: linkTo(page, 'person/' + OWNER) });
    check(2, 'the API caller’s owner role reaches the action through its pattern',
      await linkTo(owner, 'role/owner').count() === 1 && await owner.getByText('*', { exact: true }).count() === 1);
    await shot(page, '02b-operation');
    const selected = page.url();
    await enter(permission);
    const sources = page.locator('.access-map__sources');
    const granting = control(sources, 'link', 'Owner');
    await ready(granting);
    check(2, 'the permission page lists the roles granting it', query(page).get('permission') === 'art.read'
      && await sources.getByRole('link').count() > 0 && await granting.locator('../..').getByText('By name or separate grant').count() === 1);
    await shot(page, '02c-permission');
    await enter(granting);
    const holders = region(page, 'Who has it');
    await ready(linkTo(holders, 'person/' + OWNER));
    check(2, 'the role page lists who holds it', await linksTo(holders, 'person').count() > 0
      && await linkTo(holders, 'person/' + OWNER).count() === 1 && query(page).get('who') === 'role:owner');
    await shot(page, '02d-role');
    await page.goBack();
    await ready(granting);
    await page.goBack();
    await ready(api);
    await readRecords(page);
    await ready(screens.first());
    check(2, 'the API lists a paired screen among its callers', screenCount > 0 && await screens.count() === screenCount
      && page.url() === selected && new URL(page.url()).pathname === HOME + '/operation/art.featured.get');
    const screenPath = await screens.first().getAttribute('href');
    await enter(screens.first());
    const areas = through(page);
    await ready(areas.getByText('Area', { exact: true }).first());
    const screen = page.locator('.access--entity');
    check(2, 'the screen page says it is paired, with its area', new URL(page.url()).pathname === screenPath
      && await areas.getByText('media', { exact: true }).count() === 1
      && await screen.getByText('paired', { exact: true }).count() === 1 && await areas.getByText('Area', { exact: true }).count() === 1);
    const group = region(page, 'Can use').locator('details').filter({ has: page.getByText('art', { exact: true }) });
    await group.locator('summary').click();
    await shot(page, '02e-screen');
    const back = linkTo(group, 'operation/art.featured.get');
    await enter(back);
    await ready(api.getByText(art, { exact: true }));
    check(2, 'from the screen back to an API it opens', page.url() === selected);
    await shot(page, '02f-back-to-api');
    await page.goBack();
    await ready(areas);
    await page.goBack();
    await ready(api);
    check(2, 'Back returns from the screen to the original API selection', page.url() === selected);
    await legacyLinks(page);
    check(2, 'navigation never requests the selected APIs', safe());
    await page.context().close();
  },

  /** 3. A page found by search, who can open it, and the phone view. */
  async view() {
    const { page, calls } = await signedIn(OWNER);
    const safe = watchNavigation(page, calls);
    await ready(household(page));
    await enter(control(household(page), 'link', /^Actions/));
    await ready(search(page));
    await enter(button(page, 'Pages'));
    await search(page).fill('finance');
    const found = button(page, /^Budget \/budget\b/);
    await ready(found);
    await shot(page, '03a-search-view');
    await enter(found);
    const entry = detail(page, 'browser.budget');
    await ready(entry.getByText('/budget', { exact: true }));
    const who = await readRecords(page);
    const people = linksTo(who, 'person');
    await ready(people.first());
    check(3, 'a UI view found by search says who can open it', await button(page, 'Pages').getAttribute('aria-pressed') === 'true'
      && query(page).get('operation') === 'browser.budget' && await entry.getByText('finance.enter', { exact: true }).count() === 1 && await people.count() > 0);
    await shot(page, '03b-view');
    await page.goBack();
    await ready(found);
    check(3, 'Back restores the page search and keyboard focus', await search(page).inputValue() === 'finance' && await focused(found));
    for (const path of ['/views?q=finance', '?kind=view&q=finance']) {
      await open(page, HOME + path, found);
      check(3, 'old page search ' + path, await search(page).inputValue() === 'finance'
        && await button(page, 'Pages').getAttribute('aria-pressed') === 'true');
    }
    check(3, 'page navigation does not open the selected page or send the operation', safe());
    await page.context().close();
    await phoneWalk();
  },

  /** 4. Match the member's first request in Warn before making any policy edits. */
  async refusal() {
    const owner = await sessionFor(state, OWNER);
    rmSync(state.logStoreSwitch, { force: true });
    const none = await ask(state, owner, 'GET', 'admin/access/refusals?since=3d');
    check(4, 'with no log store the refusals route answers 200, available: false', none.status === 200 && none.value?.available === false);

    const { page, calls } = await signedIn(OWNER);
    const safe = watchNavigation(page, calls);
    await open(page, HOME + '/permission/camera.read', operation(page, REFUSED.operation));
    const coverage = page.waitForResponse(response => new URL(response.url()).pathname === '/api/v1/admin/access/coverage/person/' + MEMBER);
    await picker(page).selectOption('person:' + MEMBER);
    const reply = await coverage;
    const answer = await reply.json();
    const denied = 'Not covered by the policy';
    const camera = button(page, /Watch the cameras and their recordings.*camera\.read/);
    await ready(camera.getByText(denied, { exact: true }));
    await enter(operation(page, REFUSED.operation));
    const entry = detail(page, REFUSED.operation);
    await ready(entry.getByText(denied, { exact: true }));
    const permission = answer.permissions.find(row => row.id === REFUSED.permission);
    const decision = answer.operations.find(row => row.id === REFUSED.operation) ?? permission;
    const prediction = reply.status() === 200 && answer.kind === 'person' && answer.id === MEMBER && answer.target === null
      && answer.policyRevision === 1 && permission?.status === 'not_covered' && decision?.status === 'not_covered'
      && await picker(page).inputValue() === 'person:' + MEMBER && await entry.getByText('/api/v1/camera', { exact: true }).count() === 1
      && await entry.getByText(REFUSED.permission, { exact: true }).count() === 1
      && await page.getByText(/Warn logs what the policy would refuse/).count() === 1;
    requireCheck(4, 'the member’s camera action and exact operation show the Warn decision before edits', prediction && safe());
    await shot(page, '04-camera-decision');

    const member = await sessionFor(state, MEMBER);
    const warnings = () => [...events('iam.warning.would_refuse'), ...events('iam.warning.repeated')]
      .filter(row => row.data.route === REFUSED.route);
    const traces = () => readFileSync(state.env.DAYSIDE_DIFFERENTIAL_VERDICTS, 'utf8').split('\n').filter(Boolean)
      .map(row => JSON.parse(row)).filter(row => row.route === REFUSED.route);
    requireCheck(4, 'the first camera request has no earlier trace or warning', !warnings().length && !traces().length);
    const first = await readCamera(member);
    for (let waited = 0; !warnings().length && waited < 10000; waited += 250) await delay(250);
    const logged = warnings();
    const [warning] = logged;
    const displayName = memberDisplayName();
    check(4, 'the request is answered today and the judge warns', first.status === 200
      && warning?.data.reason === 'not_permitted' && warning.data.permission === REFUSED.permission);
    requireCheck(4, 'the warning carries the member id and no display name', warning?.data.callerId === MEMBER
      && displayName && displayName !== MEMBER && !JSON.stringify(warning).includes(displayName));
    requireCheck(4, 'Warn camera.get matches the member decision, one refusal trace and one not_permitted event before edits',
      cameraEvidence({ ...first, traces: traces(), warnings: logged, revision: answer.policyRevision }));

    writeFileSync(state.logStoreSwitch, '');
    const report = await ask(state, owner, 'GET', 'admin/access/refusals?since=3d');
    requireCheck(4, 'the warning report carries the member ID without the display name', report.status === 200
      && report.value?.kinds?.some(row => row.callerId === MEMBER && row.operationId === REFUSED.operation && row.count === 1)
      && !JSON.stringify(report.value).includes(displayName));
    await open(page, HOME, household(page));
    const attention = control(page, 'table', 'Needs attention');
    const notice = control(attention, 'link', 'Requests Enforce would refuse');
    await enter(notice);
    const block = region(page, 'What Enforce would refuse');
    const who = control(block, 'combobox', 'Who asked');
    await who.locator('option[value="person:resident"]').waitFor({ state: 'attached' });
    await who.selectOption('person:' + MEMBER);
    const api = control(block, 'combobox', 'API');
    await api.selectOption(REFUSED.operation);
    const row = block.getByRole('listitem').filter({ has: control(page, 'link', REFUSED.route) });
    await ready(row);
    check(4, 'the Overview links to the member’s exact refusal in Warnings', await row.count() === 1
      && await linkTo(row, 'person/' + MEMBER).count() === 1 && await row.getByText(MEMBER, { exact: true }).count() === 1
      && await control(row, 'link', REFUSED.route).count() === 1 && await control(row, 'link', REFUSED.permission).count() === 1);
    await shot(page, '04a-overview-refusals');

    // Create a custom role through the existing editor and review the exact grant.
    await enter(control(control(page, 'navigation', 'Access'), 'link', 'Actions'));
    await enter(control(page, 'link', 'All roles'));
    await enter(control(page, 'link', 'New role'));
    await control(page, 'textbox', 'Name').fill('Camera viewers');
    await search(page).fill(REFUSED.permission);
    const tick = control(page, 'checkbox', cameraLabel);
    await tick.press('Space');
    requireCheck(4, 'the camera action is selected in the role draft', await tick.isChecked());
    await enter(button(page, 'Review'));
    const preview = review(page);
    await ready(preview);
    await shot(page, '04b-role-preview');
    requireCheck(4, 'the new role is previewed before anything is saved', /Create the role .Camera viewers./.test(await text(preview))
      && await control(preview, 'link', REFUSED.permission).count() === 1);
    await enter(button(preview, 'Publish'));
    await ready(control(page, 'heading', 'Camera viewers'));
    await ready(page.getByRole('status').filter({ hasText: 'Published as revision 2' }));
    await shot(page, '04c-role-published');
    await open(page, HOME + '/role/camera-viewers?edit=1', control(page, 'textbox', 'Name'));
    await search(page).fill(REFUSED.permission);
    await ready(tick);
    check(4, 'edit=1 opens the saved role with its camera grant checked', await control(page, 'textbox', 'Name').inputValue() === 'Camera viewers'
      && await tick.isChecked());
    await enter(button(page.locator('.access-head__edit'), 'Cancel'));
    await ready(button(page, 'Edit'));

    const personWarnings = region(page, 'Warnings');
    await open(page, HOME + '/person/' + MEMBER, control(personWarnings, 'link', REFUSED.route));
    await shot(page, '04d-person-before');
    await enter(button(page, 'Edit'));
    await control(through(page), 'textbox', 'Role to give').fill('Camera viewers');
    await control(page, 'option', 'Camera viewers').click();
    await ready(preview);
    const gains = preview.locator('details').filter({ hasText: 'gains' });
    await gains.locator('summary').click();
    requireCheck(4, 'the preview says the member gains the permission', (await text(preview)).includes('Give the role “Camera viewers” to ' + MEMBER)
      && await linkTo(preview, 'person/' + MEMBER).count() === 1 && await control(gains, 'link', REFUSED.permission).count() === 1);
    await shot(page, '04e-assign-preview');
    await enter(button(preview, 'Publish'));
    const done = page.getByRole('status').filter({ hasText: 'Published as revision 3' });
    await ready(done);
    const publishedAt = Date.now();
    const before = warnings().length;
    const previous = traces().length;
    check(4, 'published as a new revision', await done.count() === 1 && before === 1 && previous === 1);
    await shot(page, '04f-assign-published');

    // Wait for the judge to take the new revision, then ask twice and watch a minute.
    await delay(8000);
    const again = await readCamera(member);
    await delay(30000);
    const third = await readCamera(member);
    await delay(Math.max(0, publishedAt + 75000 - Date.now()));
    const verdicts = traces().slice(previous);
    check(4, 'the same request brings no new warning for that person in the minute after', warnings().length === before
      && cameraAllows([again, third], verdicts),
    'new verdicts ' + verdicts.length + ', warnings ' + before + ' to ' + warnings().length);
    const after = await text(personWarnings);
    check(4, 'the person page says the policy moved on and the warning is an old one', /Revision 3 was published at/.test(after)
      && /1 request\b/.test(after) && /Last checked against revision 1\. The policy is now revision 3/.test(after));
    await shot(page, '04g-person-after');
    await page.context().close();
    await checkHolder();
  },

  /** 5 and 6. Off and Warn from the Overview without a restart; a member is refused in both. */
  async mode() {
    const calls = [
      ['GET', 'admin/access/model'], ['GET', 'admin/access/mode'], ['GET', 'admin/access'], ['GET', 'admin/access/refusals'], ['GET', 'admin/access/membership'],
      ['GET', 'admin/access/search?query=camera'], ['GET', `admin/access/principals/person/${OWNER}`], ['GET', 'admin/household/sessions'],
      ['POST', 'admin/access/mode', { mode: 'off' }], ['POST', 'admin/access/mode', { mode: 'warn' }],
      ['POST', 'admin/access/preview', { revision: 1, candidate: { householdId: 'default', kind: 'retireRole', roleId: 'camera-viewers' } }],
      ['POST', 'admin/access/activate', { revision: 1, digest: '0'.repeat(64) }],
      ['POST', 'admin/access/membership/preview', { change: { kind: 'role', personId: MEMBER, role: 'admin' } }],
      ['POST', 'admin/access/membership/activate', { digest: '0'.repeat(64) }],
    ];
    async function refusedIn(mode) {
      const member = await sessionFor(state, MEMBER);
      const got = [];
      for (const [method, path, body] of calls) {
        got.push({ member: (await ask(state, member, method, path, body)).status, nobody: (await ask(state, null, method, path, body)).status });
      }
      check(6, `in ${mode}: a member gets 403 on Admin reads and every access write`, got.every(row => row.member === 403), `${got.length} probes, ${got.filter(row => row.member === 403).length} refused`);
      check(6, `in ${mode}: nobody signed in gets 401`, got.every(row => row.nobody === 401), [...new Set(got.map(row => row.nobody))].join(','));
      check(6, `in ${mode}: the refused writes changed nothing`, (await ask(state, await sessionFor(state, OWNER), 'GET', 'admin/access/mode')).value?.mode === mode.toLowerCase());
      const { page } = await signedIn(MEMBER);
      await page.getByRole('alert').filter({ hasText: 'Access denied' }).waitFor({ timeout: 30000 });
      const shown = await text(page.locator('#root'));
      check(6, `in ${mode}: the page shows the member "Access denied" and no Admin`, /Access denied/.test(shown) && !/Access mode|Permissions|UI views|In this household|Actions|Warnings/.test(shown));
      await shot(page, `06-member-refused-${mode.toLowerCase()}`);
      await page.context().close();
    }
    await refusedIn('Warn');

    const before = switches();
    const revision = (await ask(state, await sessionFor(state, OWNER), 'GET', 'admin/access/model')).value.policyRevision;
    const seeded = events('iam.policy.seeded').length;
    const { page } = await signedIn(OWNER);
    const modeControl = control(page, 'group', 'Access mode');
    await modeControl.getByRole('button', { name: 'Off', exact: true }).click();
    await page.getByRole('dialog').waitFor({ timeout: 30000 });
    await delay(600); // the dialog fades in
    await shot(page, '05a-confirm-off');
    await page.getByRole('dialog').getByRole('button', { name: 'Switch to Off' }).click();
    await modeControl.getByRole('status').waitFor({ timeout: 30000 });
    await delay(16000);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await ready(household(page));
    const offStatus = cli('mode', 'status');
    const off = yamlOf(switches());
    check(5, 'Off: the page reads Off after a reload', await button(modeControl, 'Off').getAttribute('aria-pressed') === 'true');
    check(5, 'Off: `mode status` agrees', offStatus.status === 0 && /Mode\s+off/i.test(offStatus.stdout));
    check(5, 'Off: `enabled` and `live` are unchanged', off.enabled === yamlOf(before).enabled && off.live === yamlOf(before).live && off.warn === false);
    await shot(page, '05b-off');
    const lock = through(page).getByText('The station is in Off, so the policy is shown and cannot be changed. Switch to Warn on the Overview to edit it.', { exact: true });
    await open(page, HOME + '/person/' + MEMBER, lock);
    // The owner can still change a person's place. Off locks the policy controls.
    await enter(button(page, 'Edit'));
    const give = control(through(page), 'textbox', 'Role to give');
    const policy = await ask(state, await sessionFor(state, OWNER), 'GET', 'admin/access');
    const assignments = policy.value.directAssignments.filter(row => row.personId === MEMBER);
    const removals = through(page).getByRole('button', { name: /^Remove role / });
    const disabled = await removals.evaluateAll(nodes => nodes.filter(node => node.disabled).length);
    const labels = await removals.evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-label')));
    const sameRoles = assignments.every(({ roleId }) => labels.includes('Remove role ' + roleId));
    const blocked = await give.isDisabled();
    const explained = await lock.count() === 1;
    check(5, 'Off: the editors are switched off and say why', explained && blocked && sameRoles
      && labels.length === assignments.length && disabled === assignments.length,
    'policy lock ' + explained + ', grant disabled ' + blocked + ', disabled removals ' + disabled
      + ' of ' + assignments.length + ', matching labels ' + sameRoles);
    await shot(page, '05c-off-person');
    await refusedIn('Off');

    await open(page, HOME, household(page));
    await modeControl.getByRole('button', { name: 'Warn', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Switch to Warn' }).click();
    await modeControl.getByRole('status').waitFor({ timeout: 30000 });
    await delay(16000);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await ready(household(page));
    const warnStatus = cli('mode', 'status');
    const changed = events('iam.mode.changed');
    check(5, 'Warn: the page reads Warn again and `mode status` agrees', await button(modeControl, 'Warn').getAttribute('aria-pressed') === 'true'
      && /Mode\s+warn/i.test(warnStatus.stdout));
    check(5, 'Warn: the switch file is as it was', switches() === before);
    let alive = true;
    try { process.kill(state.serverPid, 0); } catch { alive = false; }
    check(5, 'no restart: the same server process, two mode changes logged, the policy not seeded again', alive && changed.length === 2
      && events('iam.policy.seeded').length === seeded, `pid ${state.serverPid} alive ${alive}`);
    const model = await ask(state, await sessionFor(state, OWNER), 'GET', 'admin/access/model');
    check(5, 'the saved policy survived Off and Warn', model.value?.policySaved === true && model.value?.policyRevision === revision);
    await checkPolicy(page, 5, 'the Overview agrees with the saved revision after Warn', revision);
    await shot(page, '05d-warn-again');
    await page.context().close();
  },

  /** 7. The owner makes an adult an administrator and back; an administrator who is not the owner cannot. */
  async membership() {
    const { page } = await signedIn(OWNER);
    const place = through(page).locator('.access-through__row--place');
    const preview = review(page);
    const current = () => text(place.locator('.access-through__name'));
    const editPlace = async (target, name) => {
      await enter(button(target, 'Edit'));
      const change = control(through(target), 'group', 'Change the place');
      await enter(button(change, name));
      await ready(review(target));
    };
    await open(page, HOME + '/person/' + MEMBER, button(page, 'Edit'));
    await editPlace(page, 'Make an administrator');
    await shot(page, '07a-make-admin-preview');
    await enter(button(preview, 'Publish'));
    await ready(page.getByRole('status').filter({ hasText: 'Published.' }));
    await ready(place.getByText('Administrator', { exact: true }));
    const owner = await sessionFor(state, OWNER);
    const placeOf = async id => (await ask(state, owner, 'GET', 'admin/access/membership')).value.people.find(row => row.id === id)?.membership;
    check(7, 'the owner makes the second adult an administrator', await current() === 'Administrator' && await placeOf(MEMBER) === 'admin', 'confirmed by the membership route');
    await shot(page, '07b-made-admin');
    // The judge keeps the member list five seconds. After that it must know the new place.
    await delay(6000);
    const promoted = await sessionFor(state, MEMBER);
    check(7, 'who can then open Admin', (await ask(state, promoted, 'GET', 'admin/access/model')).status === 200, 'GET admin/access/model 200 as the new administrator');
    await delay(2000);
    const stale = events('iam.warning.would_refuse').filter(row => row.data.callerId === MEMBER && row.data.route === 'GET /api/v1/admin/access/model');
    check(7, 'and is not warned about by the place they just left', stale.length === 0);

    // An administrator who is not the owner: refused by the server, and told so by the page.
    const steward = await sessionFor(state, ADMIN);
    const tried = await ask(state, steward, 'POST', 'admin/access/membership/preview', { change: { kind: 'role', personId: MEMBER, role: 'member' } });
    const other = await signedIn(ADMIN);
    await open(other.page, HOME + '/person/' + MEMBER, button(other.page, 'Edit'));
    await enter(button(other.page, 'Edit'));
    const theirs = control(through(other.page), 'group', 'Change the place');
    await ready(linkTo(theirs, 'person/' + OWNER));
    const told = await text(theirs);
    check(7, 'an administrator who is not the owner is refused', tried.status === 403 && tried.value?.code === 'owner_only'
      && /Only the owner, .*changes this/.test(told) && await theirs.getByRole('button').count() === 0);
    await shot(other.page, '07c-non-owner-admin');
    await other.page.context().close();

    await editPlace(page, 'Make a member');
    await enter(button(preview, 'Publish'));
    await ready(place.getByText('Member', { exact: true }));
    check(7, 'and back to a member', await current() === 'Member' && await placeOf(MEMBER) === 'member'
      && (await ask(state, promoted, 'GET', 'admin/access/model')).status !== 200, 'the session they held as an administrator no longer opens Admin');
    // The roles listed beside the place are read again once the server's kept member list has caught up.
    await delay(7000);
    const profile = through(page).getByRole('listitem').filter({ has: page.getByText('Profile roles', { exact: true }) });
    check(7, 'and the roles shown beside the place agree, without a reload', await profile.getByText('member', { exact: true }).count() === 1
      && await profile.getByText('admin', { exact: true }).count() === 0 && await current() === 'Member');
    await shot(page, '07d-member-again');

    // The handover, up to its second confirmation. It is not completed.
    await editPlace(page, 'Hand over ownership');
    await shot(page, '07e-handover-review');
    await enter(button(preview, 'Hand over'));
    await ready(preview.getByText('Make ' + MEMBER + ' the owner?', { exact: true }));
    check(7, 'the handover’s second confirmation renders', /You cannot take this back yourself/.test(await text(preview)));
    await shot(page, '07f-handover-confirm');
    await enter(button(preview, 'Cancel'));
    await ready(preview.getByText('Hand over ownership to ' + MEMBER, { exact: true }));
    await enter(button(preview, 'Cancel'));
    check(7, 'left without handing over', (await ask(state, owner, 'GET', 'admin/access/membership')).value.ownerId === OWNER);
    const history = page.locator('.access__history');
    await open(page, HOME + '/history', history.getByText('Place', { exact: true }).first());
    check(7, 'the History records the changes of place', await history.getByRole('link').filter({ hasText: 'Place' }).filter({ hasText: MEMBER }).count() >= 2);
    await shot(page, '07g-history');
    await page.context().close();
  },

  /** 8. The report command: every kind of would-be refusal, what was not judged, and an honest exit without a store. */
  async report() {
    writeFileSync(state.logStoreSwitch, '');
    const report = cli('report', '--since', '24h');
    writeFileSync(join(values.shots, '08-report.txt'), report.stdout + report.stderr);
    const displayName = memberDisplayName();
    check(8, 'the report lists the refusal kinds by member id', report.status === 0 && displayName && displayName !== MEMBER
      && cameraInReport(report.stdout, displayName));
    check(8, 'and what was not judged', /not judged/i.test(report.stdout));
    rmSync(state.logStoreSwitch, { force: true });
    const unreachable = cli('report', '--since', '24h');
    check(8, 'a log store that does not answer: exit 2, and it says nothing was looked at', unreachable.status === 2 && /could not be reached/.test(unreachable.stderr));
    const { DAYSIDE_LOGSTORE: _store, NODE_OPTIONS: _options, ...bare } = state.env;
    const none = spawnSync(process.execPath, ['tools/cli/iam-rollout.mjs', 'report', '--since', '24h'], { env: bare, encoding: 'utf8', timeout: 120000 });
    check(8, 'no log store set up: exit 2, and it says so', none.status === 2 && /no log store is set up/.test(none.stderr));
    writeFileSync(state.logStoreSwitch, '');
  },
};

/** The switch file is three flat lines. */
function yamlOf(text) {
  return Object.fromEntries(text.split('\n').filter(line => line.includes(':')).map(line => {
    const [name, value] = line.split(':').map(part => part.trim());
    return [name, value === 'true' ? true : value === 'false' ? false : value];
  }));
}

const wanted = values.only ? values.only.split(',') : Object.keys(steps);
try {
  for (const name of wanted) {
    try { await steps[name](); } catch (error) {
      const lines = [...(error?.stack ?? '').matchAll(/\/walk\.mjs:(\d{1,4}):\d+/g)].slice(0, 2).map(match => match[1]);
      check(name, 'the step ran to its end', false, lines.length ? 'walk.mjs ' + lines.join(', ') : 'step failed');
      if (name === 'mode') {
        const owner = await sessionFor(state, OWNER);
        const mode = await ask(state, owner, 'GET', 'admin/access/mode');
        if (mode.value?.mode === 'off') {
          const restored = await ask(state, owner, 'POST', 'admin/access/mode', { mode: 'warn' });
          requireCheck(5, 'restored Warn after the interrupted exercise', restored.status === 200
            && (await ask(state, owner, 'GET', 'admin/access/mode')).value?.mode === 'warn');
          await delay(5500);
        }
      }
      await current?.screenshot({ path: join(values.shots, `failed-${name}.png`), fullPage: true }).catch(() => {});
    }
  }
} finally { await browser.close(); }
writeFileSync(join(values.shots, 'walk.json'), JSON.stringify(rows, null, 2) + '\n');
process.exitCode = rows.every(row => row.pass) ? 0 : 1;
