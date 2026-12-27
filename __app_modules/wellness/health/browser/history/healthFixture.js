// Bundle the actual lazy routes without starting a dev server or touching a real account.
export async function buildHealthFixture() {
  const { build } = await import('vite');
  const { resolve } = await import('node:path');
  const root = resolve('frontend');
  const entry = resolve(root, 'health-fixture.jsx');
  const app = resolve('__app_modules/wellness/health/browser/HealthApp.jsx');
  const { output } = await build({
    root, configFile: false, logLevel: 'error', publicDir: false,
    resolve: {
      alias: { '@': resolve(root, 'src'), '@shared-contracts': resolve('shared/contracts'),
        '@shared-interaction': resolve('shared/interaction'), '@shared-music': resolve('shared/music') },
      dedupe: Object.keys((await import('../../../../../frontend/package.json')).default.dependencies),
    },
    define: { 'process.env.NODE_ENV': '"production"' },
    esbuild: { jsxDev: false, jsx: 'automatic' },
    plugins: [{ name: 'fixture', resolveId: id => id === entry ? entry : null,
      load: id => id === entry ? `
        import { createRoot } from 'react-dom/client';
        import { BrowserRouter, Routes, Route } from 'react-router-dom';
        import HealthApp from '${app}';
        createRoot(document.getElementById('root')).render(
          <BrowserRouter><Routes><Route path='/health/*' element={<HealthApp/>}/></Routes></BrowserRouter>);
      ` : null }],
    build: { write: false, minify: false, cssCodeSplit: false, rollupOptions: { input: entry } },
  });
  const js = output.find(file => file.isEntry).fileName;
  const css = output.find(file => file.fileName.endsWith('.css')).fileName;
  const today = '2026-12-26';
  const budget = { date: today, budget: 1600, range: { floor: 1200, top: 1600 }, maintenance: 2000,
    food: 1450, exercise: 300, exerciseMinutes: 35, sessions: [{ title: "Morning run", minutes: 35, calories: 300 }], complete: true, loggingStatus: 'logged', zone: 'in-range' };
  const items = Array.from({ length: 8 }, (_, i) => ({
    uuid: String(i + 1), date: today, kind: 'item', amount: 1, unit: 'serving', status: 'accepted',
    mealTime: ['morning', 'afternoon', 'evening', 'night'][Math.floor(i / 2)],
    name: i ? 'Red grapes' : 'Toasted whole-grain sourdough with avocado and roasted tomatoes',
    calories: i < 2 ? 182 : 181, version: 1,
  }));
  // Share a fixture between pages to model concurrent edits. Replacing its
  // context switches accounts on the next request.
  return async (page, hold, fixture = {}) => {
    const { puts = [], failures = [] } = fixture;
    page.setDefaultTimeout(5000);
    await page.clock.setFixedTime(new Date('2026-12-26T12:00:00'));
    await page.route('**/*', route => {
      const path = new URL(route.request().url()).pathname;
      const context = fixture.context ?? { userId: 'fixture' };
      if (path.endsWith('/dashboard-layout') && route.request().method() === 'PUT') {
        const body = route.request().postDataJSON();
        puts.push(body);
        const status = body.expectedRevision !== context.dashboard?.revision ? 409 : failures.shift();
        if (status) return route.fulfill({ status, json: { error: 'Fixture failure' } });
        context.dashboard = { layout: body.layout, status: body.layout ? 'custom' : 'default',
          revision: 'saved-' + puts.length };
        return route.fulfill({ json: context.dashboard });
      }
      const asset = output.find(file => '/' + file.fileName === path);
      if (asset) return route.fulfill(asset.type === 'chunk'
        ? { contentType: 'text/javascript', body: asset.code }
        : { contentType: 'text/css', body: asset.source });
      if (path === '/health' || path === '/health/' || path === '/health/settings') return route.fulfill({ contentType: 'text/html',
        body: `<!doctype html><link rel='stylesheet' href='/${css}'><div id='root'></div><script type='module' src='/${js}'></script>` });
      if (path.endsWith('/nutrition/input')) return route.fulfill({ status: 400, json: { error: 'Fixture failure' } });
      const data = {
        cleanup: { settings: { enabled: false }, runs: [], questions: [] },
        context, day: { items, budget, dayStatus: { today, minCalories: 1200 } },
        range: { through: today, days: [{ ...budget, date: '2026-12-24', declared: 'done', food: 4600 }, budget] },
        workouts: { through: today, first: today, archive: [], recent: Array.from({ length: 90 }, (_, i) => ({
          date: new Date(Date.UTC(2026, 11, i - 63)).toISOString().slice(0, 10), minutes: 35,
        })) },
        weight: Array.from({ length: 3 }, (_, i) => ({
          date: new Date(Date.UTC(2026, 11, 26 - i)).toISOString().slice(0, 10),
          measurement: i % 2 ? null : 180 + i / 20, lbs_adjusted_average: 180 + i / 20, water_weight: 2,
        })),
        suggest: { items: items.map(item => ({ id: item.uuid, name: item.name, nutrients: { calories: item.calories } })) },
        observations: { observations: [] }, dashboard: { today: { coaching: [] } },
      };
      const reply = () => route.fulfill({ json: data[path.split('/').at(-1)] || {} });
      return hold && /\/(weight|range)$/.test(path) ? hold.then(reply) : reply();
    });
    await page.goto('https://fixture.invalid/health/');
    await page.locator('.health-row-name').first().waitFor({ timeout: 12000 });
  };
}
