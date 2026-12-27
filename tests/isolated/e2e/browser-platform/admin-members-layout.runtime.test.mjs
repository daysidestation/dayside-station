import { expect, test } from '@playwright/test';

const members = [
  { username: 'maya', display_name: 'Maya Chen', type: 'owner', group: 'primary' },
  { username: 'alexandria.montgomery-wilson', display_name: 'Alexandria Montgomery-Wilson', birthyear: 2010,
    type: 'family_member', group: 'secondary', group_label: 'Extended family' },
  { username: 'noah', display_name: 'Noah Chen', type: 'family_member', group: 'primary' },
];

test.beforeEach(async ({ page }) => {
  await page.routeWebSocket('**/*', () => {});
  await page.route('**/api/**', route => {
    const { pathname } = new URL(route.request().url());
    if (pathname === '/api/v1/auth/context') return route.fulfill({ json: {
      needsSetup: false, browserAccess: { signedIn: true, apps: ['admin'] },
    } });
    if (pathname === '/api/v1/admin/household') return route.fulfill({ json: {
      household: { name: 'Cedar House', head: 'Maya Chen' }, members,
    } });
    return route.fulfill({ json: pathname.endsWith('/supervision/bootstrap') ? { enabled: false } : {} });
  });
});

for (const width of [390, 1440]) {
  test(`Household members and their actions fit at ${width}px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 850 });
    await page.goto('/admin/household/members');
    const roster = page.getByRole('region', { name: 'Household members' });
    await expect(roster.getByRole('link')).toHaveCount(members.length);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: info.outputPath(`members-${width}.png`), animations: 'disabled' });

    // The Admin shell clips horizontal overflow. The document can fit while
    // the table's last column and its buttons are still outside the roster.
    const bounds = await roster.boundingBox();
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(width + 1);
    expect(await roster.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    const links = [];
    for (const { username, display_name } of members) {
      const link = roster.getByRole('link', { name: display_name, exact: true });
      await expect(link).toHaveAttribute('href', '/admin/household/members/' + encodeURIComponent(username));
      links.push(link, roster.getByRole('button', { name: `Remove ${username} from household` }));
    }
    for (const control of links) {
      const box = await control.boundingBox();
      expect(box.x).toBeGreaterThanOrEqual(bounds.x - 1);
      expect(box.x + box.width).toBeLessThanOrEqual(bounds.x + bounds.width + 1);
      if (width === 390) {
        expect(box.width).toBeGreaterThanOrEqual(44);
        expect(box.height).toBeGreaterThanOrEqual(44);
      }
    }
    await expect(roster.getByText('Born 2010')).toBeVisible();
    await expect(roster.getByText('Extended family')).toBeVisible();
    if (width === 1440) {
      await expect(roster.getByRole('columnheader')).toHaveText(['Display Name', 'Username', 'Type', 'Group', 'Actions']);
      expect(await roster.getByRole('table').evaluate(table => getComputedStyle(table).display)).toBe('table');
    } else {
      for (const name of ['Add Member', 'Edit household name']) {
        const box = await page.getByRole('button', { name, exact: true }).boundingBox();
        expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
      }
    }
    await roster.getByRole('button', { name: 'Remove alexandria.montgomery-wilson from household' }).click();
    const confirmation = page.getByRole('dialog', { name: 'Remove Member' });
    await expect(confirmation).toContainText(members[1].display_name);
    await confirmation.getByRole('button', { name: 'Cancel' }).click();
    await expect(confirmation).toBeHidden();
    await expect(page).toHaveURL(/\/admin\/household\/members$/);
  });
}
