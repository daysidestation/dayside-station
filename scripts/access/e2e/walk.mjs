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
import { ORIGIN, ask, openBrowser, readState, sessionFor } from './browser.mjs';

const { values } = parseArgs({ options: { state: { type: 'string' }, shots: { type: 'string', default: '/tmp/access-e2e' }, only: { type: 'string' } } });
if (!values.state) throw new Error('Usage: walk.mjs --state <file> [--shots <dir>] [--only step,step]');
const state = readState(values.state);
mkdirSync(values.shots, { recursive: true });

const OWNER = 'admin', ADMIN = 'steward', MEMBER = 'resident';
// A request the member's roles do not cover: the house answers it today, and the policy would refuse it.
const REFUSED = { path: 'camera', route: 'GET /api/v1/camera', permission: 'camera.read' };
const rows = [];
const check = (step, name, pass, evidence = '') => {
  rows.push({ step, name, pass: Boolean(pass), evidence: String(evidence) });
  console.log(`${pass ? 'pass' : 'FAIL'}  ${step}  ${name}${evidence ? '  ' + evidence : ''}`);
};
const shot = async (page, name) => { await page.screenshot({ path: join(values.shots, name + '.png'), fullPage: true }); };
const events = name => readFileSync(state.events, 'utf8').split('\n').filter(line => line.includes(`"event":"${name}"`)).map(line => JSON.parse(line));
const cli = (...args) => spawnSync(process.execPath, ['tools/cli/iam-rollout.mjs', ...args], { env: state.env, encoding: 'utf8', timeout: 120000 });
const switches = () => readFileSync(join(state.data, 'system/auth/iam-rollout.yml'), 'utf8');
const text = locator => locator.innerText().then(value => value.replace(/\s+/g, ' ').trim());

const browser = await openBrowser(state);
let current = null;
async function signedIn(id) {
  const visitor = await browser.visitor();
  const { page } = visitor;
  current = page;
  await page.goto(ORIGIN + '/admin/access', { waitUntil: 'domcontentloaded' });
  await page.getByLabel('Username').fill(id);
  await page.getByPlaceholder('Enter your password').fill(state.passwords[id]);
  await page.getByRole('button', { name: 'Sign In' }).click();
  await page.getByLabel('Username').waitFor({ state: 'detached', timeout: 30000 });
  return visitor;
}
const open = async (page, path, ready) => {
  await page.goto(ORIGIN + path, { waitUntil: 'domcontentloaded' });
  await ready.first().waitFor({ timeout: 45000 });
};
const follow = async (page, link, heading) => {
  await link.first().click();
  await page.locator('.access__name', { hasText: heading }).first().waitFor({ timeout: 30000 });
};

const steps = {
  /** 1. The mode, real counts, what is unchecked, and the seeded policy. */
  async overview() {
    const seeded = events('iam.policy.seeded');
    const started = events('iam.warning.started')[0];
    const boot = Date.parse(readFileSync(state.events, 'utf8').split('\n', 1)[0].match(/"ts":"([^"]+)"/)[1]);
    check(1, 'policy seeded once, as revision 1', seeded.length === 1 && seeded[0].data.revision === 1, JSON.stringify(seeded.map(row => row.data)));
    // The judge saves the policy as it starts. How long the server took to get there depends on the host.
    check(1, 'seeded as the judge started, with no failure logged', seeded[0] && started && Date.parse(seeded[0].ts) <= Date.parse(started.ts) + 15000
      && !events('iam.policy.seed_failed').length && !events('iam.warning.unavailable').length,
    `${seeded[0] ? Date.parse(seeded[0].ts) - boot : '?'} ms after the server's first event; started ${JSON.stringify(started?.data)}`);
    const { page } = await signedIn(OWNER);
    await page.locator('.access__ledger').waitFor({ timeout: 45000 });
    await page.locator('#access-not-checked').waitFor();
    const model = (await ask(state, await sessionFor(state, OWNER), 'GET', 'admin/access/model')).value;
    const tallies = await page.locator('.access__tally').evaluateAll(nodes => Object.fromEntries(nodes.map(node =>
      [node.querySelector('.access__tally-label').textContent, node.querySelector('.access__tally-number').textContent])));
    const shown = { people: tallies.People, screens: tallies['Paired screens'], services: tallies['Background services'], roles: tallies.Roles,
      permissions: tallies.Permissions, apis: tallies.APIs, views: tallies['UI views'] };
    const same = Object.entries(shown).every(([name, value]) => value === model.counts[name]?.toLocaleString());
    check(1, 'the seven counts are the model route\'s', same, JSON.stringify(shown));
    check(1, 'mode reads Warn', await page.locator('.access-mode__part--current').innerText() === 'Warn' && model.mode === 'warn');
    const status = await text(page.locator('.access__status'));
    check(1, 'policy shows as saved, revision 1', /Saved, revision 1/.test(status) && model.policySaved === true && model.policyRevision === 1, status.slice(-160));
    const unchecked = await text(page.locator('#access-not-checked'));
    check(1, 'Not checked gives its figures, and a reason beside each "?"', unchecked.includes(`Routes the judge cannot speak for ${model.unchecked.routes}`)
      && /Routes missing from the contracts \? measured by the contract check/.test(unchecked), unchecked.slice(0, 330));
    await shot(page, '01-overview');
    await page.context().close();
  },

  /** 2. From a named API to its permission, the roles granting it, a paired screen, and back, by links only. */
  async links() {
    const { page } = await signedIn(OWNER);
    await page.locator('.access__ledger').waitFor({ timeout: 45000 });
    await page.getByLabel('Search the access model').fill('art featured');
    const result = page.getByRole('region', { name: 'Results' }).locator('a', { hasText: 'GET /api/v1/art/featured' });
    await result.first().waitFor({ timeout: 30000 });
    await shot(page, '02a-search-api');
    await follow(page, result, 'GET /api/v1/art/featured');
    const operation = await text(page.locator('.access--entity'));
    check(2, 'the API page names its permission and its callers', /Permission\s+\S+/.test(operation) && /Who can call it/.test(operation), operation.slice(0, 200));
    await shot(page, '02b-operation');
    const permissionId = await page.locator('.access__facts a[href*="/admin/access/permission/"]').first().innerText();
    const screenLink = page.getByRole('group', { name: 'Shared screens' }).locator('a[href*="/admin/access/screen/"]');
    const screens = await screenLink.count();
    await follow(page, page.locator('.access__facts a[href*="/admin/access/permission/"]'), permissionId);
    const granted = page.getByRole('region', { name: 'Granted by' });
    const roles = await granted.locator('a[href*="/admin/access/role/"]').allInnerTexts();
    check(2, 'the permission page lists the roles granting it', roles.length > 0, `${permissionId}: ${roles.join(', ')}`);
    await shot(page, '02c-permission');
    await follow(page, granted.locator('a[href*="/admin/access/role/"]'), roles[0]);
    const holders = await page.getByRole('region', { name: 'Held by' }).locator('a[href*="/admin/access/person/"]').allInnerTexts();
    check(2, 'the role page lists who holds it', holders.length > 0, `${roles[0]}: ${holders.join(', ')}`);
    await shot(page, '02d-role');
    await page.goBack();
    await page.goBack();
    await page.locator('.access__name', { hasText: 'GET /api/v1/art/featured' }).waitFor({ timeout: 30000 });
    check(2, 'the API lists a paired screen among its callers', screens > 0, `${screens} screens`);
    const screenId = await screenLink.first().innerText();
    await follow(page, screenLink, screenId);
    const screen = await text(page.locator('.access--entity'));
    check(2, 'the screen page says it is paired, with its area', /Paired\s+Yes/.test(screen) && /How this screen gets access\s*1/.test(screen), screen.slice(0, 220));
    await page.locator('details.access__group').first().locator('summary').click();
    await shot(page, '02e-screen');
    // And back to an API from the screen, by a link on the screen's own page.
    const back = page.locator('details.access__group[open] a[href*="/admin/access/operation/"]').first();
    const name = await back.innerText();
    await follow(page, back, name);
    check(2, 'from the screen back to an API it opens', true, name);
    await shot(page, '02f-back-to-api');
    await page.context().close();
  },

  /** 3. A UI view found by search, and who can open it. */
  async view() {
    const { page } = await signedIn(OWNER);
    await page.locator('.access__ledger').waitFor({ timeout: 45000 });
    await page.getByLabel('Search the access model').fill('finance');
    await page.locator('.access__tally', { hasText: 'UI views' }).click();
    const results = page.getByRole('region', { name: 'Results' });
    const found = results.locator('a[href*="/admin/access/operation/"]', { hasText: /^\/budget$/ });
    await found.waitFor({ timeout: 30000 });
    await shot(page, '03a-search-view');
    const name = await found.innerText();
    await follow(page, found, name);
    const who = page.locator('section[aria-label="Who can open it"]');
    await who.waitFor({ timeout: 30000 });
    const people = await who.locator('a[href*="/admin/access/person/"]').allInnerTexts();
    const kind = await page.locator('.access__kind').innerText();
    check(3, 'a UI view found by search says who can open it', kind === 'UI view' && people.length > 0, `${name}: ${people.join(', ')}`);
    await shot(page, '03b-view');
    await page.context().close();
  },

  /** 4. A request the policy would refuse is warned about by id; a role that grants it stops the warning. */
  async refusal() {
    const owner = await sessionFor(state, OWNER);
    // Without a log store the route says so, and answers.
    rmSync(state.logStoreSwitch, { force: true });
    const none = await ask(state, owner, 'GET', 'admin/access/refusals?since=3d');
    check(4, 'with no log store the refusals route answers 200, available: false', none.status === 200 && none.value?.available === false, JSON.stringify(none.value).slice(0, 90));
    const member = await sessionFor(state, MEMBER);
    const warnings = () => [...events('iam.warning.would_refuse'), ...events('iam.warning.repeated')]
      .filter(row => row.data.callerId === MEMBER && row.data.route === REFUSED.route);
    const first = await ask(state, member, 'GET', REFUSED.path);
    for (let waited = 0; !warnings().length && waited < 10000; waited += 250) await delay(250);
    const [warning] = warnings();
    const displayName = JSON.parse(readFileSync(join(state.data, 'users', MEMBER, 'profile.yml'), 'utf8')).display_name;
    const line = JSON.stringify(warning ?? null);
    check(4, 'the request is answered today and the judge warns', first.status === 200 && warning?.data.reason === 'not_permitted' && warning.data.permission === REFUSED.permission, line.slice(0, 330));
    check(4, 'the warning carries the member id and no display name', warning?.data.callerId === MEMBER && displayName !== MEMBER && !line.includes(displayName), `callerId ${warning?.data.callerId}; display name "${displayName}" absent`);

    writeFileSync(state.logStoreSwitch, '');
    const { page } = await signedIn(OWNER);
    const block = page.locator('section[aria-label="What Enforce would refuse"]');
    await block.locator('.access__refusals-total').first().waitFor({ timeout: 45000 });
    await block.locator('details.access__group--refusals').first().locator('summary').click();
    const overview = await text(block);
    check(4, 'the Overview lists the would-be refusal by the member id', overview.includes(MEMBER) && overview.includes(REFUSED.route) && !overview.includes(displayName), overview.slice(0, 260));
    await shot(page, '04a-overview-refusals');

    // A custom role that names the permission.
    await page.locator('a', { hasText: 'Create a role' }).first().click();
    await page.getByLabel('Name').fill('Camera viewers');
    await page.getByLabel('Filter', { exact: false }).first().fill(REFUSED.permission);
    await page.getByRole('checkbox', { name: REFUSED.permission, exact: true }).check();
    await page.getByRole('button', { name: 'Review changes' }).click();
    const review = page.locator('section[aria-label="Review the change"]');
    await review.waitFor({ timeout: 30000 });
    await shot(page, '04b-role-preview');
    check(4, 'the new role is previewed before anything is saved', /Create the role .Camera viewers./.test(await text(review)), (await text(review)).slice(0, 200));
    await review.getByRole('button', { name: 'Publish' }).click();
    await page.locator('.access__name', { hasText: 'camera-viewers' }).waitFor({ timeout: 30000 });
    await shot(page, '04c-role-published');

    await open(page, `/admin/access/person/${MEMBER}`, page.locator('section[aria-label="What Enforce would refuse"] .access__rows--refusals'));
    await shot(page, '04d-person-before');
    await page.getByRole('textbox', { name: 'Role to give' }).click();
    await page.getByRole('option', { name: 'Camera viewers' }).click();
    await page.locator('.access__give').getByRole('button', { name: 'Review' }).click();
    await review.waitFor({ timeout: 30000 });
    const preview = await text(review);
    check(4, 'the preview says the member gains the permission', preview.includes(`Give the role “Camera viewers” to ${MEMBER}`) && new RegExp(`${MEMBER}\\s*gains\\s*${REFUSED.permission}`).test(preview), preview.slice(0, 260));
    await shot(page, '04e-assign-preview');
    await review.getByRole('button', { name: 'Publish' }).click();
    const done = page.locator('.access__review--done');
    await done.waitFor({ timeout: 30000 });
    const publishedAt = Date.now();
    const before = warnings().length;
    check(4, 'published as a new revision', /The policy is now revision 3/.test(await text(done)), await text(done));
    await shot(page, '04f-assign-published');

    // The judge takes the new revision within seconds. Ask again, twice, and watch a minute.
    await delay(8000);
    const again = await ask(state, member, 'GET', REFUSED.path);
    await delay(30000);
    const third = await ask(state, member, 'GET', REFUSED.path);
    await delay(Math.max(0, publishedAt + 75000 - Date.now()));
    const verdicts = readFileSync(state.env.DAYSIDE_DIFFERENTIAL_VERDICTS, 'utf8').split('\n').filter(Boolean).map(row => JSON.parse(row))
      .filter(row => row.route === REFUSED.route).map(row => row.effect);
    check(4, 'the same request brings no new warning for that person in the minute after', again.status === 200 && third.status === 200 && warnings().length === before
      && verdicts.slice(-2).every(effect => effect === 'allow'), `warnings ${before} -> ${warnings().length}; the judge's verdicts on the route: ${verdicts.join(', ')}`);
    const after = await text(page.locator('section[aria-label="What Enforce would refuse"]'));
    check(4, 'the person page says the policy moved on and the warning is an old one', /Revision 3 was published at/.test(after)
      && /1 request\b/.test(after) && /Last judged by revision 1\. The policy is now revision 3/.test(after), after.slice(0, 420));
    await shot(page, '04g-person-after');
    await page.context().close();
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
        got.push({ call: `${method} ${path}`, member: (await ask(state, member, method, path, body)).status, nobody: (await ask(state, null, method, path, body)).status });
      }
      check(6, `in ${mode}: a member gets 403 on Admin reads and every access write`, got.every(row => row.member === 403), got.map(row => `${row.call} ${row.member}`).join('; '));
      check(6, `in ${mode}: nobody signed in gets 401`, got.every(row => row.nobody === 401), [...new Set(got.map(row => row.nobody))].join(','));
      check(6, `in ${mode}: the refused writes changed nothing`, (await ask(state, await sessionFor(state, OWNER), 'GET', 'admin/access/mode')).value?.mode === mode.toLowerCase());
      const { page } = await signedIn(MEMBER);
      await page.getByRole('alert').filter({ hasText: 'Access denied' }).waitFor({ timeout: 30000 });
      const shown = await text(page.locator('#root'));
      check(6, `in ${mode}: the page shows the member "Access denied" and no Admin`, /Access denied/.test(shown) && !/Access mode|Permissions|UI views/.test(shown), shown.slice(0, 140));
      await shot(page, `06-member-refused-${mode.toLowerCase()}`);
      await page.context().close();
    }
    await refusedIn('Warn');

    const before = switches();
    const seeded = events('iam.policy.seeded').length;
    const { page } = await signedIn(OWNER);
    const control = page.getByRole('group', { name: 'Access mode' });
    await control.getByRole('button', { name: 'Off', exact: true }).click();
    await page.getByRole('dialog').waitFor({ timeout: 30000 });
    await delay(600); // the dialog fades in
    await shot(page, '05a-confirm-off');
    await page.getByRole('dialog').getByRole('button', { name: 'Switch to Off' }).click();
    await control.getByRole('status').waitFor({ timeout: 30000 });
    await delay(16000);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('.access__ledger').waitFor({ timeout: 45000 });
    const offStatus = cli('mode', 'status');
    const off = yamlOf(switches());
    check(5, 'Off: the page reads Off after a reload', await page.locator('.access-mode__part--current').innerText() === 'Off', await text(page.locator('.access-mode__means')));
    check(5, 'Off: `mode status` agrees', offStatus.status === 0 && /Mode\s+off/i.test(offStatus.stdout), offStatus.stdout.trim().replace(/\n/g, ' | '));
    check(5, 'Off: `enabled` and `live` are unchanged', off.enabled === yamlOf(before).enabled && off.live === yamlOf(before).live && off.warn === false, `before ${before.trim().replace(/\n/g, ', ')}; now ${switches().trim().replace(/\n/g, ', ')}`);
    await shot(page, '05b-off');
    await open(page, `/admin/access/person/${MEMBER}`, page.locator('.access__lock', { hasText: 'The station is in Off' }));
    check(5, 'Off: the editors are switched off and say why', true, await text(page.locator('.access__lock', { hasText: 'The station is in Off' }).first()));
    await shot(page, '05c-off-person');
    await refusedIn('Off');

    await open(page, '/admin/access', page.locator('.access__ledger'));
    await control.getByRole('button', { name: 'Warn', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Switch to Warn' }).click();
    await control.getByRole('status').waitFor({ timeout: 30000 });
    await delay(16000);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('.access__ledger').waitFor({ timeout: 45000 });
    const warnStatus = cli('mode', 'status');
    const changed = events('iam.mode.changed').map(row => row.data);
    check(5, 'Warn: the page reads Warn again and `mode status` agrees', await page.locator('.access-mode__part--current').innerText() === 'Warn'
      && /Mode\s+warn/i.test(warnStatus.stdout), warnStatus.stdout.trim().replace(/\n/g, ' | '));
    check(5, 'Warn: the switch file is as it was', switches() === before, switches().trim().replace(/\n/g, ', '));
    let alive = true;
    try { process.kill(state.serverPid, 0); } catch { alive = false; }
    check(5, 'no restart: the same server process, two mode changes logged, the policy not seeded again', alive && changed.length === 2
      && events('iam.policy.seeded').length === seeded, `pid ${state.serverPid} alive ${alive}; ${JSON.stringify(changed)}`);
    const status = await text(page.locator('.access__status'));
    check(5, 'the saved policy survived Off and Warn', /Saved, revision \d+/.test(status), status.match(/Saved, revision \d+/)?.[0] ?? status.slice(-120));
    await shot(page, '05d-warn-again');
    await page.context().close();
  },

  /** 7. The owner makes an adult an administrator and back; an administrator who is not the owner cannot. */
  async membership() {
    const { page } = await signedIn(OWNER);
    const place = page.locator('section[aria-label="Place in the household"]');
    const review = place.locator('section[aria-label="Review the change"]');
    const current = () => place.locator('.access-place__step--current').innerText();
    await open(page, `/admin/access/person/${MEMBER}`, place.getByRole('button', { name: 'Make an administrator' }));
    await place.getByRole('button', { name: 'Make an administrator' }).click();
    await review.waitFor({ timeout: 30000 });
    await shot(page, '07a-make-admin-preview');
    await review.getByRole('button', { name: 'Publish' }).click();
    await place.locator('.access__review--done').waitFor({ timeout: 30000 });
    await place.getByRole('button', { name: 'Make a member' }).waitFor({ timeout: 30000 });
    const owner = await sessionFor(state, OWNER);
    const placeOf = async id => (await ask(state, owner, 'GET', 'admin/access/membership')).value.people.find(row => row.id === id)?.membership;
    check(7, 'the owner makes the second adult an administrator', await current() === 'Administrator' && await placeOf(MEMBER) === 'admin', await text(place.locator('.access__review--done')));
    await shot(page, '07b-made-admin');
    // The judge keeps the member list five seconds. After that it must know the new place.
    await delay(6000);
    const promoted = await sessionFor(state, MEMBER);
    check(7, 'who can then open Admin', (await ask(state, promoted, 'GET', 'admin/access/model')).status === 200, 'GET admin/access/model 200 as the new administrator');
    await delay(2000);
    const stale = events('iam.warning.would_refuse').filter(row => row.data.callerId === MEMBER && row.data.route === 'GET /api/v1/admin/access/model');
    check(7, 'and is not warned about by the place they just left', stale.length === 0, stale.length ? JSON.stringify(stale[0].data) : 'no warning for the new administrator opening Admin');

    // An administrator who is not the owner: refused by the server, and told so by the page.
    const steward = await sessionFor(state, ADMIN);
    const tried = await ask(state, steward, 'POST', 'admin/access/membership/preview', { change: { kind: 'role', personId: MEMBER, role: 'member' } });
    const other = await signedIn(ADMIN);
    const theirs = other.page.locator('section[aria-label="Place in the household"]');
    await open(other.page, `/admin/access/person/${MEMBER}`, theirs.locator('.access__lock'));
    const told = await text(theirs);
    check(7, 'an administrator who is not the owner is refused', tried.status === 403 && tried.value?.code === 'owner_only' && /Only the owner, admin, can change this/.test(told)
      && await theirs.getByRole('button').count() === 0, `POST membership/preview ${tried.status} ${tried.value?.code}; page: ${told.slice(-120)}`);
    await shot(other.page, '07c-non-owner-admin');
    await other.page.context().close();

    await place.getByRole('button', { name: 'Make a member' }).click();
    await review.waitFor({ timeout: 30000 });
    await review.getByRole('button', { name: 'Publish' }).click();
    await place.getByRole('button', { name: 'Make an administrator' }).waitFor({ timeout: 30000 });
    check(7, 'and back to a member', await current() === 'Member' && await placeOf(MEMBER) === 'member'
      && (await ask(state, promoted, 'GET', 'admin/access/model')).status !== 200, 'the session they held as an administrator no longer opens Admin');
    // The roles listed beside the place are read again once the server's kept member list has caught up.
    await delay(7000);
    const beside = (await page.locator('.access').first().innerText()).match(/Assigned Roles on the profile\s*([^\n]*)/)?.[1] ?? '';
    check(7, 'and the roles shown beside the place agree, without a reload', /^member\b/.test(beside.trim()) && !/admin/.test(beside), beside.slice(0, 80));
    await shot(page, '07d-member-again');

    // The handover, up to its second confirmation. It is not completed.
    await place.getByRole('button', { name: 'Hand over ownership' }).click();
    await review.waitFor({ timeout: 30000 });
    await shot(page, '07e-handover-review');
    await review.getByRole('button', { name: 'Continue' }).click();
    const confirm = place.locator('section[aria-label="Confirm the handover"]');
    await confirm.waitFor({ timeout: 30000 });
    check(7, 'the handover\'s second confirmation renders', /You cannot take this back yourself/.test(await text(confirm)), await text(confirm));
    await shot(page, '07f-handover-confirm');
    await confirm.getByRole('button', { name: 'Go back' }).click();
    await review.getByRole('button', { name: 'Cancel' }).click();
    check(7, 'left without handing over', (await ask(state, owner, 'GET', 'admin/access/membership')).value.ownerId === OWNER);
    const history = await open(page, '/admin/access/history', page.locator('.access__history')).then(() => text(page.locator('.access__history')));
    check(7, 'the History records the changes of place', history.includes(MEMBER), history.slice(0, 260));
    await shot(page, '07g-history');
    await page.context().close();
  },

  /** 8. The report command: every kind of would-be refusal, what was not judged, and an honest exit without a store. */
  async report() {
    writeFileSync(state.logStoreSwitch, '');
    const report = cli('report', '--since', '24h');
    writeFileSync(join(values.shots, '08-report.txt'), report.stdout + report.stderr);
    check(8, 'the report lists the refusal kinds by member id', report.status === 0 && report.stdout.includes(MEMBER) && report.stdout.includes(REFUSED.route), report.stdout.split('\n').slice(0, 4).join(' | '));
    check(8, 'and what was not judged', /not judged/i.test(report.stdout), report.stdout.split('\n').filter(line => /not judged|judged|never look/i.test(line)).slice(0, 3).join(' | '));
    rmSync(state.logStoreSwitch, { force: true });
    const unreachable = cli('report', '--since', '24h');
    check(8, 'a log store that does not answer: exit 2, and it says nothing was looked at', unreachable.status === 2 && /could not be reached/.test(unreachable.stderr), unreachable.stderr.trim());
    const { DAYSIDE_LOGSTORE: _store, NODE_OPTIONS: _options, ...bare } = state.env;
    const none = spawnSync(process.execPath, ['tools/cli/iam-rollout.mjs', 'report', '--since', '24h'], { env: bare, encoding: 'utf8', timeout: 120000 });
    check(8, 'no log store set up: exit 2, and it says so', none.status === 2 && /no log store is set up/.test(none.stderr), none.stderr.trim());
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
      check(name, 'the step ran to its end', false, error.message.split('\n')[0]);
      await current?.screenshot({ path: join(values.shots, `failed-${name}.png`), fullPage: true }).catch(() => {});
    }
  }
} finally { await browser.close(); }
writeFileSync(join(values.shots, 'walk.json'), JSON.stringify(rows, null, 2) + '\n');
process.exitCode = rows.every(row => row.pass) ? 0 : 1;
