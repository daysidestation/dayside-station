// @vitest-environment node
import { resolve } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { chromium } from '@playwright/test';
import { build } from 'vite';

// Render the production entry points, including their own styles. Intercept all
// network requests so the tests never depend on a real household or login.
const apps = {
  Media: ['media/media', '.media-shell-body'],
  Feed: ['media/feed', '.feed-content'],
  Auto: ['household/auto', '.ds-chrome__tab'],
  Finance: ['money/finance', '.finance-year'],
  Notes: ['personal/notes', '.notes-app'],
  Showrunner: ['household/showrunner', '.sr-list'],
  Study: ['learning/study', '.study-placeholder'],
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
        import { RouteLeaveGuard } from '@/lib/RouteLeaveGuard.jsx';
        import { dsRootCss } from '@/lib/theme/tokens.mjs';
        import { createAppTheme } from '@/lib/theme/createAppTheme.js';
        ${Object.entries(apps).map(([name, [path]]) =>
          `import ${name} from '../__app_modules/${path}/browser/${name}App.jsx';`).join('\n')}
        document.head.appendChild(document.createElement('style')).textContent = dsRootCss();
        const App = { ${Object.keys(apps).join(', ')} }[location.search.slice(1)];
        createRoot(document.getElementById('root')).render(
          <MantineProvider theme={createAppTheme(null)} defaultColorScheme="dark">
            <BrowserRouter><RouteLeaveGuard><Routes>
              <Route path="/feed/*" element={<Feed />} />
              <Route path="*" element={<App />} />
            </Routes></RouteLeaveGuard></BrowserRouter>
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
    if (pathname.includes('/notes')) return route.fulfill({ json: { notebooks: [], notes: [] } });
    if (pathname.includes('/showrunner')) return route.fulfill({ json: { shows: [], show: null, scenes: [], rooms: {} } });
    return route.fulfill({ json: { budgets: { '2026-01-01': { budgetStart: '2026-01-01', budgetEnd: '2026-12-31' } } } });
  };
  browser = await chromium.launch();
}, 90000);
afterAll(async () => { await browser?.close(); }, 60000);

it.each(Object.keys(apps))('%s aligns its live shell and keeps controls reachable', async name => {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.route('**/*', html);
    await page.goto('http://fixture.test/' + (name === 'Finance' ? 'budget' : name.toLowerCase()) + '?' + name);
    await page.locator(apps[name][1]).first().waitFor({ timeout: 5000 }).catch(error => { throw errors.length ? Error(errors.join('\n')) : error; });
    for (const width of [1920, 1200, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      await page.evaluate(async () => {
        await document.fonts.ready;
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      });
      if (name === 'Feed') {
        await page.locator('.feed-reading-settings summary').click();
        await page.locator('.feed-reading-settings__panel').waitFor();
      }
      expect(errors).toEqual([]);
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
      const body = ['Media', 'Feed'].includes(name) && width < 768 ? 0 : inset;
      expect(layout, name + ' at ' + width).toEqual({ title: name, left: inset, body, end: body, outside: [], overflow: 0 });
    }
    expect(errors).toEqual([]);
  } finally {
    await page.close();
  }
}, 30000);
