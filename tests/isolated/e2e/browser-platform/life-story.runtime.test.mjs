import { text } from 'node:stream/consumers';
import { expect, test } from '@playwright/test';
import { parse } from 'yaml';
import { shellAnswer } from './appShell.fixture.mjs';

test.use({ serviceWorkers: 'block', viewport: { width: 390, height: 850 }, timezoneId: 'UTC' });

test('My Story previews only chosen records, keeps edits across collections and downloads the story', async ({ page }) => {
  const member = { username: 'amy', displayName: 'Amy' };
  const today = '2026-12-28';
  const day = '2026-12-27';
  const chosen = 'Walked the lakeside trail';
  const skipped = 'Lunch with the team';
  const draft = 'I followed the trail around the lake.';
  const requests = [];
  await page.clock.setFixedTime(new Date(today + 'T12:00:00Z'));
  await page.routeWebSocket('**/*', () => {});
  await page.route('**/api/**', route => {
    const request = route.request();
    const { pathname, searchParams } = new URL(request.url());
    if (pathname === '/api/v1/auth/context') return route.fulfill({ json: {
      needsSetup: false, browserAccess: { signedIn: true, apps: ['life'] }, user: { sub: member.username },
    } });
    if (pathname === '/api/v1/life/users') return route.fulfill({ json: { users: [member] } });
    if (pathname === '/api/v1/life/user') return route.fulfill({ json: member });
    if (pathname === '/api/v1/life/log/amy/range' && request.method() === 'GET') {
      const start = searchParams.get('start');
      const end = searchParams.get('end');
      const days = {};
      if (end === today) days[today] = { summaries: [{ source: 'calendar', text: 'Band rehearsal' }] };
      if (end === day) days[day] = { summaries: [
        { source: 'fitness', text: chosen, id: 'private-id' },
        { source: 'calendar', text: skipped },
      ] };
      return route.fulfill({ json: { startDate: start, endDate: end, days } });
    }
    if (pathname.startsWith('/api/v1/ai/')) {
      requests.push({ path: pathname, method: request.method(), body: request.postDataJSON() });
      return route.fulfill({ json: { response: draft } });
    }
    return route.fulfill({ json: shellAnswer(pathname) });
  });

  await page.goto('/life/story');
  const main = page.getByRole('main');
  const button = name => main.getByRole('button', { name, exact: true });
  await expect(main.getByRole('heading', { name: 'My Story' })).toBeVisible();
  await expect(main.getByRole('checkbox', { name: /Band rehearsal/ })).toBeVisible();
  await expect(main.locator('textarea')).toHaveCount(0);
  await expect(button('Draft with AI')).toBeDisabled();
  await main.getByLabel('Source date').fill(day);
  await main.getByRole('checkbox', { name: /Walked the lakeside trail/ }).check();
  await expect(main.getByRole('checkbox', { name: /Lunch with the team/ })).toBeVisible();
  await expect(main.getByRole('checkbox', { name: /Lunch with the team/ })).not.toBeChecked();
  await expect(main.getByText('Band rehearsal')).toHaveCount(0);
  await button('Draft with AI').click();
  const preview = main.getByRole('list', { name: 'Selected excerpts' });
  await expect(preview.getByRole('listitem')).toHaveCount(1);
  await expect(preview).toContainText(chosen);
  await expect(preview).not.toContainText(skipped);
  expect(requests).toEqual([]);

  await button('Send to AI').click();
  await expect(main.getByText(draft)).toBeVisible();
  expect(requests).toHaveLength(1);
  expect(requests[0]).toMatchObject({ path: '/api/v1/ai/chat', method: 'POST' });
  const { messages } = requests[0].body;
  expect(JSON.parse(messages.find(message => message.role === 'user').content)).toEqual([
    { label: 'Fitness', date: day, text: chosen },
  ]);
  expect(JSON.stringify(requests)).not.toContain(skipped);
  expect(JSON.stringify(requests)).not.toContain('private-id');
  await expect(main.locator('textarea')).toHaveCount(0);
  await button('Use draft').click();
  const editor = main.getByLabel('Your story');
  await expect(editor).toHaveValue(draft);
  await main.getByLabel('Title', { exact: true }).fill('Lakeside');
  const edited = 'I took the long way around the lake.';
  await editor.fill(edited);
  await main.getByRole('combobox', { name: 'Story collection' }).selectOption({ label: 'Weeklies' });
  await button('Continue Lakeside').click();
  await expect(editor).toHaveValue(edited);

  const pending = page.waitForEvent('download');
  await button('Download story').click();
  const download = await pending;
  expect(download.suggestedFilename()).toBe('Lakeside.md');
  const markdown = await text(await download.createReadStream());
  const [, header, body] = markdown.split('---\n');
  expect(parse(header)).toMatchObject({
    title: 'Lakeside', storyKind: 'daily', date: day, sources: [{ label: 'Fitness', kind: 'log', date: day }],
  });
  expect(body.trim()).toBe(edited);
  expect(markdown).not.toContain(chosen);
  expect(markdown).not.toContain(skipped);
  await expect(main.getByRole('article').getByText(edited)).toBeVisible();
  expect(requests).toHaveLength(1);
});

test('Volume Zero returns to the selected person after reading the original chapter', async ({ page }) => {
  const member = { username: 'amy', displayName: 'Amy' };
  const summary = 'My friend from the sailing club.';
  const unexpected = [];
  await page.routeWebSocket('**/*', () => {});
  await page.route('**/api/**', route => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    if (pathname.startsWith('/api/v1/ai/') || (pathname.startsWith('/api/v1/life/') && request.method() !== 'GET')
      || /alex\.md|summer\.yaml|sailing club|Met in summer/.test(request.url() + request.postData())) {
      unexpected.push(pathname);
    }
    if (pathname === '/api/v1/auth/context') return route.fulfill({ json: {
      needsSetup: false, browserAccess: { signedIn: true, apps: ['life'] }, user: { sub: member.username },
    } });
    if (pathname === '/api/v1/life/users') return route.fulfill({ json: { users: [member] } });
    if (pathname === '/api/v1/life/user') return route.fulfill({ json: member });
    if (pathname === '/api/v1/life/log/amy/range') return route.fulfill({ json: { days: {} } });
    return route.fulfill({ json: shellAnswer(pathname) });
  });

  await page.goto('/life/story');
  const main = page.getByRole('main');
  const collection = main.getByRole('combobox', { name: 'Story collection' });
  await collection.selectOption({ label: 'Volume Zero' });
  await main.getByLabel('Choose archive files').setInputFiles([
    { name: 'alex.md', mimeType: 'text/markdown', buffer: Buffer.from([
      '---', 'storyReference: {type: People, key: People/alex, name: Alex}',
      'summary: ' + summary, '---', '', 'We learned to sail together.',
    ].join('\n')) },
    { name: 'summer.yaml', mimeType: 'application/yaml', buffer: Buffer.from(
      'volume: Summer\ncast: [{person: alex, line: Met in summer}]\n',
    ) },
  ]);
  await main.getByRole('button', { name: /^Alex/ }).click();
  await expect(collection.locator('option:checked')).toHaveText('Volume Zero');
  await expect(main.getByText(summary, { exact: true })).toBeVisible();
  await main.getByRole('button', { name: /^Summer/ }).click();
  const chapter = main.getByRole('article');
  await expect(chapter.getByRole('heading', { name: 'Summer', exact: true })).toBeVisible();
  await expect(chapter.getByText('Met in summer', { exact: true })).toBeVisible();
  await main.getByRole('button', { name: 'Back to Volume Zero' }).click();
  await expect(collection.locator('option:checked')).toHaveText('Volume Zero');
  await expect(main.getByText(summary, { exact: true })).toBeVisible();
  await expect(main.getByRole('button', { name: /^Summer/ })).toBeVisible();
  expect(unexpected).toEqual([]);
});
