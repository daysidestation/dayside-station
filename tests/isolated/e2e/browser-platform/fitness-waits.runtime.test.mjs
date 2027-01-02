import { build } from 'esbuild';
import { compile } from 'sass';
import { resolve } from 'node:path';
import { test, expect } from '@playwright/test';
import { openHeld } from './loadingProbe.fixture.mjs';

for (const width of [360, 1440]) {
  for (const owner of ['session-detail', 'menu', 'momentum', 'momentum-without-roster']) {
    test(`Fitness ${owner} preserves controls through failure and retry at ${width}`, async ({ page, baseURL, browserName }) => {
      const menu = owner === 'menu';
      const momentum = owner.startsWith('momentum');
      const roster = owner === 'momentum';
      const layout = { children: [
        { widget: momentum ? 'fitness:momentum' : 'fitness:session-detail', grow: 4, props: { sessionId: 'probe' } },
        { widget: 'clock', grow: 1 },
      ] };
      const fitness = {
        users: { primary: roster ? [{ id: 'fixture', name: 'Fixture' }] : [] },
        content: { nav_items: [{ type: 'collection', name: 'Workouts', target: { collection_id: '5' } }] },
        screens: { home: { layout, data: { sessions: { source: '/api/v1/probe/sessions' } } } },
      };
      const row = { sessionId: 'probe', date: '2026-05-28', startTime: Date.now() - 1800000,
        endTime: Date.now(), elapsedMs: 1800000, durationMs: 1800000, timezone: 'UTC',
        timeline: { series: { 'fixture:hr': [85, 101, 125] } },
        participants: { fixture: { displayName: 'Fixture', measuredDurationMs: 1800000 } } };
      const path = menu ? '/api/v1/fitness/menu/5' : momentum ? '/api/v1/probe/sessions' : '/api/v1/fitness/sessions/probe';
      const config = Promise.withResolvers();
      let menuRead = false;
      const first = Promise.withResolvers();
      const retry = Promise.withResolvers();
      let read = first;
      await page.route('**/*', route => route.request().url().startsWith(baseURL + '/') ? route.continue() : route.abort());
      const probe = await openHeld(page, { width, name: owner, url: menu ? '/fitness/menu/5' : '/fitness/home',
        answer: ({ pathname }) => {
          if (pathname === '/api/v1/fitness') {
            // The mounted menu starts its read before the parent FitnessApp effect.
            if (menu && !menuRead) {
              menuRead = true;
              return config.promise;
            }
            return { fitness };
          }
          if (pathname === path) return read.promise;
          if (pathname === '/api/v1/probe/sessions') return { sessions: [] };
        } });
      const region = page.locator(menu ? '.fitness-app-viewport' : '.screen-widget').first();
      const anchors = ['.fitness-app-viewport', ...(menu ? ['.fitness-navbar', '.fitness-grid', '.show-card']
        : ['.screen-widget', '.screen-widget:nth-child(2)', ...(roster
          ? ['card', 'who', 'hero', 'weekbar', 'weekfill'].map(k => '.fitness-momentum__' + k)
          : momentum ? ['.fitness-momentum__headline'] : ['.session-detail__header', '.session-detail__chart', '.session-detail__timeline', '.session-detail__close'])])];
      await expect(region.locator('.ds-slot--loading').first()).toBeVisible();
      await probe.settle();
      await expect(region.locator('[aria-hidden=true] :is(a[href],button:enabled,input:enabled,[tabindex="0"])')).toHaveCount(0);
      const before = await probe.places(anchors);
      if (menu) {
        const fetching = page.waitForRequest(request => new URL(request.url()).pathname === path);
        config.resolve({ fitness });
        await fetching;
        await probe.settle();
        probe.expectStill(before, await probe.places(anchors));
      }
      first.resolve({ status: 503 });
      await expect(region.getByRole('alert')).toBeVisible();
      read = retry;
      const button = region.getByRole('button', { name: 'Retry' });
      await expect(button).toBeInViewport();
      await button.click();
      await expect(region.locator('.ds-slot--loading').first()).toBeVisible();
      await probe.settle();
      probe.expectStill(before, await probe.places(anchors));
      retry.resolve(menu ? { items: [{ id: '1', label: 'Workout', type: 'show' }] }
        : momentum ? { sessions: [] } : { session: row });
      await expect(region.locator(menu ? '[data-testid=show-card]' : momentum ? '.fitness-momentum__zero' : '.session-detail__delete')).toBeVisible();
      await probe.settle();
      if (momentum) {
        const message = region.locator('.fitness-momentum__zero');
        await expect(message).toBeInViewport({ ratio: 1 });
        // Gecko rounds the two line boxes and scroll height independently.
        const overflow = await message.evaluate(el => Math.max(el.scrollWidth - el.clientWidth, el.scrollHeight - el.clientHeight));
        expect(overflow).toBeLessThanOrEqual(1);
      }
      const after = await probe.places(anchors);
      console.log(JSON.stringify({ before, after }));
      probe.expectStill(before, after);
      if (owner === 'session-detail') {
        const timeline = region.locator('.fitness-timeline__hr-max');
        await expect(timeline).toHaveText('125 bpm');
        await expect(timeline).toBeVisible();
        const original = await timeline.elementHandle();
        for (const action of ['close', 'delete', 'add-memo']) {
          await expect(region.locator('.session-detail__' + action)).toBeInViewport({ ratio: 1 });
        }
        read = Promise.withResolvers();
        const requested = page.waitForRequest(request => new URL(request.url()).pathname === path);
        await page.evaluate(() => window.dispatchEvent(new CustomEvent('fitness-session-saved', { detail: { sessionId: 'probe' } })));
        await requested;
        await probe.settle();
        await expect(region.locator('.session-detail__delete')).toBeVisible();
        await expect(region.locator('.ds-slot--loading')).toHaveCount(0);
        read.resolve({ status: 503 });
        await expect(region.getByText(/Couldn’t refresh/)).toBeVisible();
        await expect(region.locator('.session-detail__delete')).toBeVisible();
        probe.expectStill(before, await probe.places(anchors));
        read = Promise.withResolvers();
        await button.click();
        await probe.settle();
        expect(await original.evaluate(node => node.isConnected)).toBe(true);
        await expect(region.locator('.session-detail__delete')).toBeEnabled();
        read.resolve({ session: null });
        const empty = region.getByText('Session unavailable');
        await expect(empty).toBeVisible();
        const stable = ['.screen-widget', '.screen-widget:nth-child(2)', '.session-detail__close', '.session-detail-slot > p'];
        const atEmpty = await probe.places(stable);
        read = Promise.withResolvers();
        const refresh = page.waitForRequest(request => new URL(request.url()).pathname === path);
        await page.evaluate(() => window.dispatchEvent(new CustomEvent('fitness-session-saved', { detail: { sessionId: 'probe' } })));
        await refresh;
        await expect(empty).toBeVisible();
        read.resolve({ status: 503 });
        await expect(region.getByText(/Couldn’t refresh/)).toBeVisible();
        await expect(button).toBeInViewport();
        probe.expectStill(atEmpty, await probe.places(stable));
        read = Promise.withResolvers();
        await button.click();
        await probe.settle();
        await expect(region.locator('.ds-slot--loading')).toHaveCount(0);
        probe.expectStill(atEmpty, await probe.places(stable));
        read.resolve({ session: row });
        await expect(timeline).toBeVisible();
        await expect(region.locator('.session-detail__delete')).toBeEnabled();
        await expect(empty).toHaveCount(0);
        await probe.settle();
        probe.expectStill(before, await probe.places(anchors));
      }
      if (browserName === 'chromium') await probe.expectNoShift();
    });
  }
}

test('selecting a row retires the focused delete button before the next session arrives', async ({ page, baseURL }) => {
  const held = Promise.withResolvers();
  const writes = [];
  page.on('request', request => {
    if (request.method() !== 'GET' && request.url().includes('/fitness/sessions/')) writes.push(request.method());
  });
  await page.route('**/*', route => route.request().url().startsWith(baseURL + '/') ? route.continue() : route.abort());
  const layout = { children: [
    { id: 'left-area', children: [{ widget: 'fitness:sessions' }] },
    { id: 'right-area', children: [{ widget: 'clock' }] },
  ] };
  const first = '20260528194117';
  const second = '20260601080000';
  await openHeld(page, { width: 1440, name: 'session-switch', url: '/fitness/home/session-' + first,
    answer: ({ pathname }) => {
      if (pathname === '/api/v1/fitness') return { fitness: { screens: { home: {
        layout, data: { sessions: { source: '/api/v1/probe/sessions' } },
      } } } };
      if (pathname === '/api/v1/probe/sessions') return { sessions: [{ sessionId: second, date: '2026-06-01', elapsedMs: 120000 }] };
      if (pathname.endsWith('/' + first)) return { session: { sessionId: first } };
      if (pathname.endsWith('/' + second)) return held.promise;
    } });
  const remove = page.locator('.session-detail__delete');
  await remove.click();
  await expect(remove).toHaveText('Delete?');
  await remove.focus();
  // Activate the row without moving focus first, like a remote selection.
  await page.locator('[data-session-id="' + second + '"]').evaluate(row => row.click());
  await expect(page.locator('.session-detail--pending')).toBeVisible();
  await expect(remove).not.toBeFocused();
  await expect(remove).toBeDisabled();
  await expect(page.locator('.session-detail__add-memo')).toBeDisabled();
  const box = await remove.boundingBox();
  await page.keyboard.press('Tab');
  await expect(remove).not.toBeFocused();
  await expect(page.locator('.session-detail__add-memo')).not.toBeFocused();
  // Enter can legitimately close the pane or reselect the row from the pad.
  // Attempt to focus the disabled delete button from a neutral position.
  await remove.evaluate(button => { document.activeElement.blur(); button.focus(); });
  await expect(remove).not.toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
  expect(writes).toEqual([]);
  // If the pad toggled the row, select it again while the response is still held.
  if (!await remove.count()) await page.locator('[data-session-id="' + second + '"]').click();
  await expect(remove).toBeDisabled();
  held.resolve({ session: { sessionId: second } });
  await expect(remove).toBeEnabled();
  await expect(remove).toHaveAccessibleName('Delete session');
  expect(writes).toEqual([]);
});

for (const width of [360, 1440]) {
  test(`partial group recovery keeps the original show in place at ${width}`, async ({ page, baseURL, browserName }) => {
    const held = Promise.withResolvers();
    let failedRequests = 0, successes = 0;
    await page.route('**/*', route => route.request().url().startsWith(baseURL + '/') ? route.continue() : route.abort());
    const probe = await openHeld(page, { width, name: 'partial-menu', url: '/fitness/menu/5,6',
      answer: ({ pathname }) => {
        if (pathname === '/api/v1/fitness') return { fitness: { content: { nav_items: [
          { type: 'collection_group', name: 'Workouts', target: { collection_ids: ['5', '6'] } },
        ] } } };
        if (pathname === '/api/v1/fitness/menu/5') return ++failedRequests === 1 ? { status: 503 } : held.promise;
        if (pathname === '/api/v1/fitness/menu/6') {
          successes++;
          return { items: [{ id: 'existing', type: 'show', label: 'Existing' }] };
        }
      } });
    const card = '[data-show-id="existing"]';
    const anchors = ['.fitness-navbar', '.fitness-grid', card];
    await expect(page.locator(card)).toBeVisible();
    await probe.settle();
    const before = await probe.places(anchors);
    await page.getByRole('button', { name: 'Retry' }).click();
    await probe.settle();
    probe.expectStill(before, await probe.places(anchors));
    held.resolve({ items: [
      { id: 'list', type: 'show', sourceType: 'playlist', label: 'Playlist' },
      { id: 'top', type: 'show', rating: 10, label: 'Top' },
    ] });
    await expect(page.locator('[data-show-id="list"]')).toBeVisible();
    await probe.settle();
    const after = await probe.places(anchors);
    console.log(JSON.stringify({ before, after }));
    probe.expectStill(before, after);
    expect([successes, failedRequests]).toEqual([1, 2]);
    if (browserName === 'chromium') await probe.expectNoShift();
  });
}

// FitnessApp receives the roster in its startup config. Exercise the independent
// provider update here with real Momentum and screen state, without a page reload.
test.describe('Momentum roster changes', () => {
  let html;
  test.beforeAll(async () => {
    const owner = resolve('__app_modules/wellness/fitness/browser');
    const frontend = resolve('frontend/src');
    const bundle = await build({
      write: false, bundle: true, outdir: 'out', jsx: 'automatic', nodePaths: [resolve('frontend/node_modules')],
      alias: { '@': frontend, '#frontend': frontend },
      define: { 'import.meta.env': '{}' },
      stdin: { resolveDir: owner, loader: 'jsx', contents: `
        import { useState, useEffect } from 'react';
        import { createRoot } from 'react-dom/client';
        import { ScreenDataProvider } from '../../../../__capabilities/screen-host/browser/data.mjs';
        import '../../../../__capabilities/screen-host/browser/panels/PanelRenderer.css';
        import { FitnessScreenProvider } from './FitnessScreenProvider.jsx';
        import Momentum from './widgets/FitnessMomentum/FitnessMomentum.jsx';
        const sources = { sessions: { source: '/api/sessions' } };
        function Screen() {
          const [roster, setRoster] = useState([]);
          useEffect(() => {
            fetch('/api/roster').then(r => r.json()).then(setRoster);
            window.replaceRoster = setRoster;
          }, []);
          return <FitnessScreenProvider roster={roster}>
            <ScreenDataProvider sources={sources}>
              <section className="screen-widget"><Momentum /></section>
              <aside>Neighbor</aside>
            </ScreenDataProvider>
          </FitnessScreenProvider>;
        }
        createRoot(document.querySelector('main')).render(<Screen />);
      ` },
      plugins: [{ name: 'roster-fixture', setup(builder) {
        const mock = (filter, contents) => builder.onLoad({ filter }, () => ({ contents, loader: 'jsx', resolveDir: owner }));
        builder.onLoad({ filter: /\.scss$/ }, ({ path }) => ({
          loader: 'css', contents: compile(path, { loadPaths: [frontend] }).css,
        }));
        mock(/\/Logger\.js$/, 'const log = { child: () => log, info(){}, debug(){}, warn(){} }; export default () => log;');
        mock(/\/fitnessRuntime\.js$/, 'export const fitnessBindings = () => ({});');
        mock(/screen-host\/browser\/public\.mjs$/, 'export const PanelRenderer = () => null;');
        mock(/WorkoutCoinCeremony\.jsx$/, "import { createContext } from 'react'; export const FitnessRewardsContext = createContext({});");
        mock(/useRewardEpisodes\.js$/, 'export const useRewardEpisodes = () => ({ byChild: {} });');
        mock(/useGamepadKeys\.js$/, 'export function useGamepadKeys() {}');
        mock(/(RewardEpisodeFlow|RewardCollection)\.jsx$/, 'export default () => null;');
      } }],
    });
    const source = ext => bundle.outputFiles.find(f => f.path.endsWith(ext)).text;
    html = `<!doctype html><style>${source('.css')}
      * { box-sizing: border-box } body { margin: 0 }
      main { display: grid; grid-template-columns: 4fr 1fr; height: 100vh; }
    </style><main></main><script>${source('.js')}</script>`;
  });

  for (const width of [360, 1440]) for (const first of ['roster', 'sessions']) {
    test(`delayed roster with rings at ${width}, ${first} settles first`, async ({ page, browserName }) => {
      const roster = Promise.withResolvers(), sessions = Promise.withResolvers();
      await page.route('**/*', route => route.request().isNavigationRequest()
        ? route.fulfill({ contentType: 'text/html', body: html }) : route.abort());
      const probe = await openHeld(page, { width, name: 'late-roster', url: '/fixture/momentum',
        answer: ({ pathname }) => {
          if (pathname === '/api/roster') return roster.promise;
          if (pathname === '/api/sessions') return sessions.promise;
        } });
      const riders = [{ id: 'fixture', name: 'Fixture' }];
      const data = { sessions: [{ startTime: Date.now(), participants: {
        fixture: { rings: 128, zoneMinutes: { active: 12, hot: 8 } },
      } }] };
      const anchors = ['.screen-widget', 'aside', '.fitness-momentum__headline', '.fitness-momentum__cards'];
      await expect(page.locator('.fitness-momentum__card')).toHaveCount(4);
      await probe.settle();
      const initial = await probe.places(anchors);
      if (first === 'roster') {
        roster.resolve(riders);
        await expect(page.locator('.fitness-momentum__card')).toHaveCount(1);
      } else {
        sessions.resolve(data);
        await expect(page.locator('.fitness-momentum__card')).toHaveCount(0);
      }
      await probe.settle();
      probe.expectStill(initial, await probe.places(anchors));
      if (first === 'roster') anchors.push('.fitness-momentum__hero', '.fitness-momentum__weekbar', '.fitness-momentum__weekfill');
      const before = await probe.places(anchors);
      sessions.resolve(data);
      roster.resolve(riders);
      await expect(page.locator('.fitness-momentum__hero')).toHaveText('128');
      await expect(page.locator('.is-current .fitness-momentum__weekseg').first()).toBeVisible();
      await probe.settle();
      const after = await probe.places(anchors);
      console.log(JSON.stringify({ initial, before, after }));
      probe.expectStill(before, after);
      await page.evaluate(() => window.replaceRoster([{ id: 'next', name: 'Next' }]));
      await expect(page.locator('.fitness-momentum__hero')).toHaveText('0');
      await expect(page.locator('.fitness-momentum__zero')).toBeVisible();
      await expect(page.locator('.fitness-momentum__who')).toContainText('Next');
      await expect(page.locator('.fitness-momentum__weekseg')).toHaveCount(0);
      await probe.settle();
      probe.expectStill(after, await probe.places(anchors));
      if (browserName === 'chromium') await probe.expectNoShift();
    });
  }
});
