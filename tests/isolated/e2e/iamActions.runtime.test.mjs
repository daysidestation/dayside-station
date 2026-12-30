import { test, expect } from '@playwright/test';
import { ORIGIN } from '../../../scripts/access/e2e/browser.mjs';
import { responseTo, withSignedInAdmin } from './iamAdminFixture.mjs';

test.use({ screenshot: 'off', trace: 'off', video: 'off' });

const access = '/api/v1/admin/access';
const actions = '/admin/access/actions';
const permission = 'automotive.read';
const label = 'See the vehicles, their drives and their papers';
const service = '/api/v1/automotive/service-types';
const operation = 'automotive.service-types.get';
const roleId = 'mechanic';
const renamed = 'Workshop reader';
const subject = { kind: 'person', id: 'parent' };
const refreshed = { timeout: 30_000 };

const nfc = '/api/v1/admin/household/nfc';

function watchOperations(page, calls) {
  const watched = [service, nfc];
  const completed = () => calls.filter(call => watched.includes(call.path.split('?')[0])).length;
  const before = completed();
  let starts = 0;
  const count = request => {
    if (watched.includes(new URL(request.url()).pathname)) starts++;
  };
  page.on('request', count);
  return {
    check() {
      expect(completed()).toBe(before);
      expect(starts).toBe(0);
    },
    completed: () => completed() - before,
    close: () => page.off('request', count),
  };
}

// Keep the intercepted request pending until the same check used around the
// real navigation has detected it. No request reaches the installation.
async function provePendingRequest(page, calls) {
  const probe = ORIGIN + nfc + '?pending-probe';
  const watcher = watchOperations(page, calls);
  const release = Promise.withResolvers();
  let failure;
  const intercept = async route => {
    await release.promise;
    await route.fulfill({ status: 204 }).catch(error => { failure = error; });
  };
  const target = url => url.href === probe;
  await page.route(target, intercept);
  const started = page.waitForRequest(request => request.url() === probe, refreshed);
  const response = page.evaluate(async ({ url, timeout }) => {
    const result = await fetch(url, { credentials: 'omit', signal: AbortSignal.timeout(timeout) });
    return result.status;
  }, { url: probe, timeout: refreshed.timeout }).catch(error => { failure = error; });
  try {
    await started;
    expect(watcher.completed()).toBe(0);
    expect(() => watcher.check()).toThrow();
  } finally {
    release.resolve();
    const status = await response;
    watcher.close();
    await page.unroute(target, intercept);
    if (failure) throw failure;
    expect(status).toBe(204);
    expect(watcher.completed()).toBe(0);
  }
}

async function openExplorer(page, calls) {
  const path = nfc;
  const id = 'nfc.household~read';
  const title = 'Inspect or update household NFC assignments';
  await provePendingRequest(page, calls);
  const watcher = watchOperations(page, calls);
  try {
    await openAndReturn(page, path, id, title, watcher);
  } finally {
    watcher.close();
  }
}

async function openAndReturn(page, path, id, title, watcher) {
  await page.getByRole('button', { name: 'APIs', exact: true }).press('Enter');
  await page.getByRole('searchbox', { name: 'Find an action, API or page' }).fill(id);
  await page.getByRole('link', { name: /POST read .*nfc\.household~read$/ }).press('Enter');
  const detail = page.getByRole('article').filter({ hasText: id });
  await expect(detail.getByText(path, { exact: true })).toBeVisible();
  const link = detail.getByRole('link', { name: 'Open this request in the API Explorer' });
  const previous = page.url();
  await link.focus();
  const position = await link.evaluate(el => el.closest('.ds-chrome__main').scrollTop);
  await link.press('Enter');
  await expect(page).toHaveURL(ORIGIN + '/admin/developer/api-explorer?operation=' + id);
  await expect(page.getByRole('heading', { name: 'Operations', exact: true })).toBeVisible(refreshed);
  const selected = page.getByRole('button', { pressed: true, name: 'POST · ' + title + ' · read ' + path });
  await expect(selected).toBeVisible(refreshed);
  await expect(page.getByRole('textbox', { name: 'Authentication', exact: true })).toHaveValue('Current browser session');
  await expect(page.getByText('Effective caller: admin')).toBeVisible();
  expect(JSON.parse(await page.getByRole('textbox', { name: 'JSON body', exact: true }).inputValue()).op).toBe('read');
  watcher.check();
  await page.goBack();
  await expect(page).toHaveURL(previous);
  await expect(link).toBeFocused(refreshed);
  await expect(page.getByRole('searchbox', { name: 'Find an action, API or page' })).toHaveValue(id);
  await expect(page.getByRole('combobox', { name: 'Looking at' })).toHaveValue('everyone');
  expect(await link.evaluate(el => el.closest('.ds-chrome__main').scrollTop)).toBe(position);
  watcher.check();
}

test('checks Actions against one member session through review, publication, revocation and Explorer', async () => {
  test.setTimeout(360_000);
  // A browser exception can include the sign-in fields or a DOM dump. Only
  // report the fixed step name after the fixture has closed its installation.
  let step = 'sign in';
  try {
    await withSignedInAdmin(async ({ page, calls, signInMember }) => {
      const member = await signInMember();
      const press = name => page.getByRole('button', { name, exact: true }).press('Enter');
      const link = (scope, name) => scope.getByRole('link', { name, exact: true });
      const region = name => page.getByRole('region', { name, exact: true });
      const tab = name => link(page.getByRole('navigation', { name: 'Access', exact: true }), name).press('Enter');
      const picker = page.getByRole('combobox', { name: 'Looking at' });
      const search = page.getByRole('searchbox', { name: 'Find an action, API or page' });
      const action = page.getByRole('button', { name: /See the vehicles, their drives and their papers.*automotive\.read/ });
      const review = region('Review the change');
      const through = region('Gets access through');
      let previous;
      const saved = async () => {
        const response = await responseTo(page, access + '/activate', () => press('Publish'));
        const { revision } = await response.json();
        expect(revision).toBeGreaterThan(previous);
        previous = revision;
        await expect(review).toHaveCount(0, refreshed);
      };
      const preview = async (act, line) => {
        const response = await responseTo(page, access + '/preview', act);
        const { revision, candidate } = response.request().postDataJSON();
        expect(revision).toBe(previous);
        await expect(review).toBeFocused();
        await expect(review.getByText(line, { exact: true })).toBeVisible();
        return candidate;
      };
      const saveRole = async (name, line) => {
        const candidate = await preview(() => press('Review'), line);
        expect(candidate).toMatchObject({ kind: 'saveRole', role: { id: roleId, name, direct: [permission], parents: [], patterns: [] } });
        if (name === 'Mechanic') await expect(link(review, permission)).toBeVisible();
        step = 'publish the role';
        await saved();
        step = 'wait for the saved role heading';
        await expect(page.getByRole('heading', { name, exact: true })).toBeVisible(refreshed);
      };
      const people = async () => {
        step = 'open the member from People';
        await tab('People');
        await link(page.getByRole('table'), 'parent').press('Enter');
        step = 'edit the member';
        await press('Edit');
      };
      const saveAssignment = async assigned => {
        step = 'publish the assignment change and read the fresh policy';
        const response = await responseTo(page, access, saved);
        const policy = await response.json();
        expect(policy.revision).toBe(previous);
        expect(policy.directAssignments.some(row => row.personId === subject.id && row.roleId === roleId)).toBe(assigned);
        step = 'verify the open member page at the published revision';
        await expect(page.getByRole('status').filter({ hasText: 'Published as revision ' + previous })).toBeVisible(refreshed);
        await expect(through).toBeVisible(refreshed);
        await expect(page.getByRole('button', { name: 'Edit', exact: true })).toBeVisible(refreshed);
        const role = link(through, renamed);
        step = assigned ? 'verify the assigned role link' : 'verify the removed role link';
        if (assigned) await expect(role).toBeVisible(refreshed);
        else {
          await expect(role).toHaveCount(0, refreshed);
          await expect(link(through, roleId)).toHaveCount(0, refreshed);
        }
      };
      const checkMember = async (status, assigned) => {
        await tab('Actions');
        await expect(page).toHaveURL(ORIGIN + actions);
        await search.fill(permission);
        const response = await responseTo(page, access + '/coverage/person/parent', () => picker.selectOption('person:parent'));
        const answer = await response.json();
        expect(answer).toMatchObject({ ...subject, target: null, policyRevision: previous });
        await expect(picker).toHaveValue('person:parent');
        await expect(page.getByRole('combobox', { name: 'Target' })).toHaveValue('');
        const decision = status === 200 ? 'covered' : 'not_covered';
        const row = answer.permissions.find(item => item.id === permission);
        expect(row.status).toBe(decision);
        expect((answer.operations.find(item => item.id === operation) ?? row).status).toBe(decision);
        const text = status === 200 ? 'Covered by the policy' : 'Not covered by the policy';
        await expect(action.getByText(text, { exact: true })).toBeVisible(refreshed);
        expect(await member.read()).toBe(status);
        await action.press('Enter');
        // Actions shows the saved name. Its link must still target the original ID.
        const source = link(page, renamed);
        await expect(source.locator('../..').getByText('By name or separate grant', { exact: true })).toBeVisible(refreshed);
        expect(new URL(await source.getAttribute('href'), ORIGIN).searchParams.get('who')).toBe('role:' + roleId);
        await page.getByRole('link', { name: 'GET ' + operation, exact: true }).press('Enter');
        const detail = page.getByRole('article').filter({ hasText: operation });
        await expect(detail.getByText(service, { exact: true })).toBeVisible();
        await expect(detail.getByText(text, { exact: true })).toBeVisible();
        await link(detail, renamed).press('Enter');
        const gives = page.getByRole('group', { name: /^Gives 1 of [\d,]+ actions$/ });
        step = 'open the explanation of the saved role and verify its direct action';
        await gives.locator('summary').filter({ hasText: /^Why this role gives each action$/ }).press('Enter');
        const granted = link(gives, permission);
        const named = gives.getByText('Named directly', { exact: true });
        await expect(granted).toBeVisible(refreshed);
        await expect(named).toBeVisible(refreshed);
        await expect(granted).toHaveCount(1, refreshed);
        await expect(named).toHaveCount(1, refreshed);
        const holders = region('Who has it');
        if (assigned) {
          await expect(link(holders, 'parent')).toBeVisible(refreshed);
          await expect(holders.getByText('given to them here', { exact: true })).toBeVisible();
        } else {
          await expect(holders.getByText('Nobody has this role.')).toBeVisible(refreshed);
        }
      };

      step = 'initial refusal and Actions tree';
      expect(await member.read()).toBe(403);
      const tree = await responseTo(page, access + '/permission-tree', () =>
        page.goto(ORIGIN + actions, { waitUntil: 'domcontentloaded' }));
      previous = (await tree.json()).policyRevision;
      expect(Number.isSafeInteger(previous)).toBe(true);
      await expect(page.getByRole('heading', { name: 'Actions', exact: true })).toBeVisible();

      step = 'open New role through Looking at';
      await picker.selectOption('new');
      await expect(page.getByRole('heading', { name: 'New role', exact: true })).toBeVisible();
      step = 'enter the role name';
      const name = page.getByRole('textbox', { name: 'Name', exact: true });
      await name.fill('Mechanic');
      await expect(name).toHaveValue('Mechanic');
      step = 'find the automotive branch and its accessible checkbox';
      await search.fill(permission);
      const branch = page.getByRole('heading', { name: /^Automotive/ }).locator('..');
      const tick = branch.getByRole('checkbox', { name: label, exact: true });
      await expect(tick).toBeEnabled();
      step = 'select the permission with Space and keep focus';
      await tick.press('Space');
      await expect(tick).toBeFocused();
      await expect(tick).toBeChecked();
      step = 'confirm the draft gives one action';
      await expect(page.getByText(/^Gives 1 of [\d,]+ actions$/)).toBeVisible();
      step = 'review the exact direct grant';
      await saveRole('Mechanic', 'Create the role “Mechanic”.');
      step = 'rename without changing the role ID or its direct permission';
      await press('Edit');
      await name.fill(renamed);
      await saveRole(renamed, 'Change the role “' + renamed + '”.');

      step = 'member refusal before assignment';
      await checkMember(403, false);
      await people();
      step = 'find the role in the assignment textbox';
      const give = through.getByRole('textbox', { name: 'Role to give', exact: true });
      await give.fill(renamed);
      step = 'review the assignment';
      const grant = await preview(() => page.getByRole('option', { name: renamed, exact: true }).click(),
        'Give the role “' + renamed + '” to parent.');
      expect(grant).toMatchObject({ kind: 'assign', assignment: { roleId, subject, resource: null } });
      expect(await member.read()).toBe(403);
      await saveAssignment(true);
      step = 'check the first request after assignment';
      expect(await member.read()).toBe(200);
      step = 'member access and holder in Actions';
      await checkMember(200, true);

      await people();
      step = 'review removal of the role';
      const remove = through.getByRole('button', { name: 'Remove role ' + roleId, exact: true });
      const revoke = await preview(() => remove.press('Enter'), 'Take the role “' + renamed + '” away from parent.');
      expect(revoke).toMatchObject({ kind: 'revoke', assignmentId: grant.assignment.id });
      expect(await member.read()).toBe(200);
      await saveAssignment(false);
      step = 'check the first request after removal';
      expect(await member.read()).toBe(403);
      step = 'member refusal and empty holders in Actions';
      await checkMember(403, false);

      step = 'retire the unassigned role';
      await press('Edit');
      const retire = await preview(() => press('Retire this role'), 'Retire the role “' + renamed + '”.');
      expect(retire).toMatchObject({ kind: 'retireRole', roleId });
      await saved();
      await picker.selectOption('roles');
      await expect(page.getByRole('table')).toBeVisible(refreshed);
      await expect(link(page.getByRole('table'), renamed)).toHaveCount(0);
      step = 'open the exact NFC read variant in Explorer without sending';
      await picker.selectOption('everyone');
      await openExplorer(page, calls);
      step = 'check browser errors and cleanup';
    }, { reviewedNfc: true });
  } catch (error) {
    const line = error?.stack?.match(/\/iamActions\.runtime\.test\.mjs:(\d{1,4}):\d+/)?.[1];
    throw new Error('Actions proof failed at ' + step + (line ? ' (line ' + line + ')' : ''));
  }
});
