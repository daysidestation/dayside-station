// @vitest-environment node
import { resolve } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { chromium } from '@playwright/test';
import { build } from 'vite';

// Render the production entry points, including their own styles. Intercept all
// network requests so the tests never depend on a real household or login.
const apps = {
  Library: ['media/media-library', '.media-shell-body'],
  Feed: ['media/feed', '.reader-view'],
  Auto: ['household/auto', '.ds-chrome__tab'],
  Finance: ['money/finance', '.finance-year'],
  Notes: ['personal/notes', '.notes-app'],
  Showrunner: ['household/showrunner', '.sr-list'],
  Instruct: ['learning/instruct', '.instruct .ds-chrome__main'],
  Study: ['learning/study', '.study-theme .ds-chrome__main'],
  Home: ['household/home', '.home-app__page'],
};
let browser, html;
beforeAll(async () => {
  const root = resolve('frontend');
  const entry = resolve(root, 'webapp-geometry.jsx');
  const { output } = await build({
    root, configFile: false, publicDir: false, logLevel: 'error',
    resolve: {
      alias: { '@': resolve(root, 'src'), '@shared-contracts': resolve('shared/contracts'),
        '@shared-interaction': resolve('shared/interaction'), '@shared-music': resolve('shared/music') },
      dedupe: Object.keys((await import('../../../../package.json')).default.dependencies),
    },
    define: { 'process.env.NODE_ENV': '"production"' },
    esbuild: { jsxDev: false, jsx: 'automatic' },
    plugins: [{ name: 'webapp-geometry', resolveId: id => id === entry ? entry : null,
      load: id => id === entry ? `
        import '@mantine/core/styles.css';
        import { MantineProvider } from '@mantine/core';
        import { createRoot } from 'react-dom/client';
        import { BrowserRouter, Routes, Route } from 'react-router-dom';
        import { WordmarkHost } from '@/lib/ui/chrome/WordmarkHost.jsx';
        import { RouteLeaveGuard } from '@/lib/RouteLeaveGuard.jsx';
        import { dsRootCss } from '@/lib/theme/tokens.mjs';
        import { createAppTheme } from '@/lib/theme/createAppTheme.js';
        ${Object.entries(apps).map(([name, [path]]) =>
          name === 'Instruct' ? `import { InstructApp } from '../__app_modules/learning/instruct/browser/InstructApp.jsx';
            const Instruct = () => <InstructApp api={{ courses: async () => ({ courses: [] }) }} />;` :
          `import ${name} from '../__app_modules/${path}/browser/${name}App.jsx';`).join('\n')}
        document.head.appendChild(document.createElement('style')).textContent = dsRootCss();
        const App = { ${Object.keys(apps).join(', ')} }[location.search.slice(1)];
        createRoot(document.getElementById('root')).render(
          <MantineProvider theme={createAppTheme(null)} defaultColorScheme="dark">
            <BrowserRouter><RouteLeaveGuard><WordmarkHost><Routes>
              <Route path="/feed/*" element={<Feed />} />
              <Route path="*" element={<App />} />
            </Routes></WordmarkHost></RouteLeaveGuard></BrowserRouter>
          </MantineProvider>);
      ` : null }],
    build: { write: false, minify: false, cssCodeSplit: false, rollupOptions: { input: entry } },
  });
  const js = output.find(file => file.isEntry).fileName;
  const css = output.find(file => file.fileName.endsWith('.css')).fileName;
  html = async route => {
    const { pathname } = new URL(route.request().url());
    if (route.request().isNavigationRequest()) return route.fulfill({ contentType: 'text/html',
      body: `<!doctype html><link rel="stylesheet" href="/${css}"><div id="root"></div><script type="module" src="/${js}"></script>` });
    const asset = output.find(file => '/' + file.fileName === pathname);
    if (asset) return route.fulfill({ contentType: asset.code ? 'text/javascript' : 'text/css', body: asset.code ?? asset.source });
    if (pathname.endsWith('/vehicles')) return route.fulfill({ json: { vehicles: [{ id: 'car', label: 'Family wagon' }] } });
    if (pathname.includes('/automotive/')) return route.fulfill({ json: {
      odometer: { km: 120 }, fuel: { needsMoreData: true }, trip_count: 0, reminders: [],
    } });
    if (pathname.endsWith('/reader/feeds')) return route.fulfill({ json: [] });
    if (pathname.endsWith('/reader/stream')) return route.fulfill({ json: { items: [], exhausted: true } });
    if (pathname.startsWith('/api/v1/feed/')) return route.fulfill({ json: {} });
    if (pathname.includes('/notes')) return route.fulfill({ json: { notebooks: [], notes: [] } });
    if (pathname.includes('/showrunner')) return route.fulfill({ json: { shows: [], show: null, scenes: [], rooms: {} } });
    return route.fulfill({ json: { budgets: { '2026-01-01': { budgetStart: '2026-01-01', budgetEnd: '2026-12-31' } } } });
  };
  browser = await chromium.launch();
}, 90000);
afterAll(async () => { await browser?.close(); }, 60000);

it.each(Object.keys(apps))('%s aligns its live shell and keeps controls reachable', async name => {
  const page = await browser.newPage({ hasTouch: name === 'Instruct' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.route('**/*', html);
    await page.goto('http://fixture.test/' + (name === 'Finance' ? 'budget' : name === 'Feed' ? 'feed/reader' : name.toLowerCase()) + '?' + name);
    await page.locator(apps[name][1]).first().waitFor({ timeout: 5000 }).catch(error => { throw errors.length ? Error(errors.join('\n')) : error; });
    for (const width of [1920, 1200, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      await page.evaluate(async () => {
        await document.fonts.ready;
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      });
      if (name === 'Feed') {
        const reader = await page.locator('.reader-view').boundingBox();
        const body = await page.locator('.feed-content').boundingBox();
        expect([reader.x, reader.width]).toEqual([body.x, body.width]);
        await page.locator('.feed-reading-settings summary').click();
        await page.locator('.feed-reading-settings__panel').waitFor();
      }
      expect(errors).toEqual([]);
      if (name === 'Instruct') {
        const targets = await page.locator('.ds-chrome-account__button, .ds-chrome__tab').evaluateAll(nodes =>
          nodes.map(node => Math.min(node.offsetHeight, node.offsetWidth)));
        expect(await page.locator('.ds-chrome__tab-label').allTextContents()).toEqual(['Courses', 'People', 'Today', 'Lessons', 'Tools']);
        expect(targets).toHaveLength(6);
        expect(Math.min(...targets)).toBeGreaterThanOrEqual(44);
      }
      const layout = await page.evaluate(() => {
        const frame = document.querySelector('.ds-chrome, .ds-playback-frame');
        const main = frame.querySelector('.ds-chrome__main, .ds-playback-body').getBoundingClientRect();
        const logo = frame.querySelector('.ds-wordmark img').getBoundingClientRect();
        const outside = [...frame.querySelectorAll('.ds-chrome__header button, .ds-chrome__header select, .ds-playback-header button, .ds-wordmark')].filter(node => {
          const rect = node.getBoundingClientRect();
          return rect.width > 0 && (rect.left < -1 || rect.right > innerWidth + 1);
        });
        return { title: frame.querySelector('.ds-wordmark strong').textContent, left: Math.round(logo.left),
          end: Math.round(innerWidth - main.right), body: Math.round(main.left), outside: outside.map(node => node.textContent.trim().slice(0, 40) + ' at ' + node.getBoundingClientRect().left),
          overflow: document.documentElement.scrollWidth - innerWidth };
      });
      if (name === 'Feed') await page.keyboard.press('Escape');
      const cap = name === 'Notes' ? 1600 : name === 'Showrunner' ? 640 : 1360;
      const inset = name === 'Finance' ? 8 : Math.max(width < 768 ? 16 : 24, (width - cap) / 2);
      if (name === 'Finance' && width >= 768) {
        const year = await page.locator('.finance-year').boundingBox();
        expect(year.x + year.width / 2).toBeCloseTo(width / 2, 0);
      }
      const body = ['Library', 'Feed'].includes(name) && width < 768 ? 0 : inset;
      expect(layout, name + ' at ' + width).toEqual({ title: name === 'Showrunner' ? 'Showtime' : name, left: inset, body, end: body, outside: [], overflow: 0 });
    }
    expect(errors).toEqual([]);
  } finally {
    await page.close();
  }
}, 30000);

it('keeps Showtime usable from a phone, including games for a non-admin host', async () => {
  const page = await browser.newPage({ viewport: { width: 320, height: 640 } });
  const loads = [];
  page.on('pageerror', err => console.error(err.message));
  let session = null;
  try {
    await page.route('**/*', html);
    await page.route('**/api/v1/showrunner/**', route => route.fulfill({ status: 403, json: { error: 'forbidden' } }));
    await page.route('**/party-games/profile*', route => route.fulfill({ json: {
      screens: [{ id: 'den', name: 'Family room', online: true, game: session }],
    } }));
    await page.route('**/party-games/catalog', route => route.fulfill({ json: { entries: [
      { definition_id: 'jeopardy:family', experience_id: 'jeopardy', valid: true, title: 'Family quiz' },
      { definition_id: 'unknown:set', experience_id: 'unknown', valid: true, title: 'No presenter' },
    ] } }));
    await page.route('**/device/den/load*', route => {
      const params = new URL(route.request().url()).searchParams;
      loads.push(Object.fromEntries(params));
      if (!params.has('replaceOk')) return route.fulfill({ status: 409, json: { code: 'SCREEN_BUSY' } });
      session = { sessionId: 'session:1', title: 'Family quiz' };
      return route.fulfill({ json: { ok: true } });
    });
    await page.goto('http://fixture.test/showtime?Showrunner');
    await page.getByText('Family room').waitFor({ timeout: 5000 });
    await page.getByRole('link', { name: 'Games', exact: true }).click();
    const game = page.getByRole('combobox', { name: 'Game', exact: true });
    await game.selectOption('jeopardy:family', { timeout: 5000 });
    expect(await game.locator('option').count()).toBe(2);
    await page.getByRole('combobox', { name: 'Screen', exact: true }).selectOption('den');
    expect(await page.locator('.st-hub').evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
    await page.getByRole('button', { name: 'Open on screen' }).click();
    const replace = page.getByRole('button', { name: 'Replace and open' });
    await replace.waitFor({ timeout: 5000 });
    expect(loads).toEqual([{ open: 'party-games/jeopardy:family', ifBusy: 'ask' }]);
    await replace.click();
    const host = page.getByRole('link', { name: /Family quiz/ });
    await host.waitFor({ timeout: 7000 });
    expect(await host.getAttribute('href')).toBe('/party-games/host/session%3A1?back=showtime');
    expect(loads[1].replaceOk).toBe('1');
    await page.getByRole('link', { name: 'Live', exact: true }).click();
    await host.waitFor({ timeout: 5000 });
    expect(loads).toHaveLength(2);
  } catch (error) {
    throw new Error(error.message + ' — ' + await page.locator('body').innerText());
  } finally {
    await page.close();
  }
}, 30000);

it('fits the launcher grid to small viewports without selecting the brand', async () => {
  const page = await browser.newPage();
  try {
    await page.route('**/*', html);
    await page.goto('http://fixture.test/home?Home');
    const brand = page.getByRole('button', { name: 'Dayside Home' });
    await brand.click({ timeout: 5000 });
    const dialog = page.getByRole('dialog', { name: 'Dayside Station' });
    // Eleven public destinations make four columns, and two where the screen is too narrow for them.
    for (const [width, columns] of [[1024, 4], [260, 2]]) {
      await page.setViewportSize({ width, height: 280 });
      await expect.poll(() => dialog.evaluate(node => {
        const rect = node.getBoundingClientRect();
        const trigger = document.querySelector('.ds-wordmark').getBoundingClientRect();
        const links = [...node.querySelectorAll('a')];
        return {
          fits: rect.left >= 0 && rect.top >= trigger.bottom && rect.right <= innerWidth && rect.bottom <= innerHeight,
          targets: links.every(link => link.offsetHeight >= 44 && link.offsetWidth >= 44),
          columns: new Set(links.map(link => link.offsetLeft)).size,
        };
      })).toEqual({ fits: true, targets: true, columns });
    }
    await page.keyboard.press('Escape');
    expect(await brand.evaluate(node => getComputedStyle(node).userSelect)).toBe('none');
  } finally {
    await page.close();
  }
});
