import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { isShellRead, shellAnswer } from './appShell.fixture.mjs';

const pack = name => JSON.parse(readFileSync(new URL('../../../../__capabilities/starter-library/packs/fitness-foundations/workout/' + name, import.meta.url)));
const { cues } = pack('easy-ride-cues.json');
const { groups } = pack('easy-ride.json');
const id = 'starter-bike-easy-ride';
const title = 'Easy bike ride';

test('the installed ride starts from Fitness with its own instructions and saves no strength log', async ({ page }, info) => {
  const writes = [];
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.routeWebSocket('**/*', () => {});
  await page.route('**/api/**', route => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    if (request.method() !== 'GET' && pathname.includes('/fitness/')) writes.push(pathname);
    if (isShellRead(pathname)) return route.fulfill({ json: shellAnswer(pathname) });
    if (pathname === '/api/v1/fitness') return route.fulfill({ json: { fitness: { content: { nav_items: [] } } } });
    if (pathname === '/api/v1/fitness/workouts') return route.fulfill({ json: { workouts: [{ id, title, starter: true }] } });
    if (pathname === `/api/v1/fitness/workouts/${id}/run`) {
      return route.fulfill({ json: {
        workout: { id, title, starter: true, groups, credits: [{ assetId: 'cues', attribution: 'Fixture ride author' }] },
        exercises: Object.fromEntries(cues.map(({ slug, name, instruction }) => [slug, { name, instruction, image: null }])),
        steps: groups.map(({ exercises: [step] }, index) => ({ kind: 'work', groupIndex: index, round: 1, set: 1, totalSets: 1, slug: step.slug, seconds: step.seconds, reps: null, load: null })),
      } });
    }
    return route.fulfill({ json: {} });
  });
  await page.goto('/fitness/module/fitness_instruction');
  const start = page.getByTestId(id);
  await expect(start).toBeVisible({ timeout: 15000 });
  await page.screenshot({ path: info.outputPath('shelf.png') });
  await start.click();
  await expect(page.getByText(cues[0].instruction)).toBeVisible();
  await expect(page.getByText('Time left')).toBeVisible();
  await page.screenshot({ path: info.outputPath('ride.png') });
  expect(writes.filter(path => path.includes('workout') || path.includes('strength'))).toEqual([]);
});
