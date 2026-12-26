import { test, expect } from '@playwright/test';
import { ORIGIN } from '../../../scripts/access/e2e/browser.mjs';
import { responseTo, select, withSignedInAdmin } from './iamAdminFixture.mjs';

test.use({ screenshot: 'off', trace: 'off', video: 'off' });

const policy = '/api/v1/admin/access';

test('applies a role and its revocation to the next request in one member session', async () => {
  test.setTimeout(360_000);
  await withSignedInAdmin(async ({ page, signInMember }) => {
    const press = name => page.getByRole('button', { name, exact: true }).press('Enter');
    const visit = name => page.goto(ORIGIN + '/admin/household/access/' + name, { waitUntil: 'domcontentloaded' });
    const preview = async name => {
      const response = await responseTo(page, policy + '/preview', () => press(name));
      await expect(page.getByRole('heading', { name: 'Review policy change' })).toBeVisible();
      return response.request().postDataJSON().candidate;
    };
    const publish = async () => {
      const current = await responseTo(page, policy, () =>
        responseTo(page, policy + '/activate', () => press('Publish policy')));
      return current.json();
    };

    const member = await signInMember();
    expect(await member.read()).toBe(403);
    await visit('roles');
    await press('Create role');
    await page.getByLabel(/^Role name/).fill('Mechanic');
    await press('Choose direct permissions');
    await page.getByLabel('Search permissions').fill('automotive.read');
    await page.getByRole('checkbox', { name: 'automotive.read', exact: true }).press('Space');
    const draft = await preview('Preview role');
    expect(draft).toMatchObject({ kind: 'saveRole', role: { name: 'Mechanic', direct: ['automotive.read'] } });
    const created = await publish();
    const roleId = draft.role.id;
    expect(created.roles.some(row => row.id === roleId)).toBe(true);
    expect(await member.read()).toBe(403);

    await visit('assignments');
    await select(page, /^Subject/, 'parent', /^parent$/i);
    await select(page, /^Role\b/, 'Mechanic', /^Mechanic$/);
    const grant = await preview('Preview assignment');
    expect(grant).toMatchObject({ kind: 'assign', assignment: {
      roleId, subject: { kind: 'person', id: 'parent' }, resource: null,
    } });
    expect(await member.read()).toBe(403);
    const assigned = await publish();
    expect(assigned.revision).toBeGreaterThan(created.revision);
    expect(await member.read()).toBe(200);

    const revoke = await preview('Preview revoke');
    expect(revoke).toMatchObject({ kind: 'revoke', assignmentId: grant.assignment.id });
    expect(await member.read()).toBe(200);
    const revoked = await publish();
    expect(revoked.revision).toBeGreaterThan(assigned.revision);
    expect(await member.read()).toBe(403);
  });
});
