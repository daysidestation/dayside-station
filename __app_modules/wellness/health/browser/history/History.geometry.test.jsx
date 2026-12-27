// @vitest-environment node
import { afterAll, beforeAll, expect, it } from 'vitest';
import { chromium } from '@playwright/test';

let browser, routes;
beforeAll(async () => {
  routes = await buildHealthFixture();
  browser = await chromium.launch({ ignoreDefaultArgs: ['--hide-scrollbars'] });
}, 180000);
afterAll(async () => { await browser?.close(); }, 60000);

it.each([320, 390, 768, 1024, 1280, 1440])('keeps the populated diary editable at %ipx', async width => {
  const page = await browser.newPage({ viewport: { width, height: 844 }, hasTouch: width < 600 });
  try {
    await routes(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(await page.locator('main, .health-today').evaluateAll(nodes =>
      nodes.every(e => e.scrollWidth <= e.clientWidth))).toBe(true);
    const budget = await page.locator('.health-equation').boundingBox();
    const workouts = await page.locator('.health-workouts').boundingBox();
    expect(await page.locator('.health-exercise-trend__bars span').count()).toBe(30);
    if (width >= 960) {
      const box = selector => page.locator(selector).boundingBox();
      const weight = await box('[data-metric="weight"]');
      const deficit = await box('[data-metric="balance"]');
      const dates = await box('.health-weekstrip');
      expect(deficit.x).toBeLessThan(dates.x);
      expect(dates.x).toBeLessThan(budget.x);
      expect(weight.x).toBe(deficit.x);
      expect(Math.abs((weight.x + weight.width) - (dates.x + dates.width))).toBeLessThan(1);
      expect(Math.abs((await box('.health-trend-main')).y - workouts.y)).toBeLessThan(1);
      const divider = page.getByRole('button', { name: 'Expand exercise' });
      await divider.click();
      await page.locator('.health-activity-history .highcharts-point').first().waitFor({ state: 'attached' });
      const compact = await box('[data-metric="weight"]');
      const expanded = await box('.health-workouts');
      expect(compact.x).toBe(weight.x);
      expect(expanded.width).toBeGreaterThan(compact.width * 1.9);
      expect(expanded.x).toBeLessThan(workouts.x);
      expect(Math.abs(expanded.x - compact.x - compact.width)).toBeLessThan(1);
      expect((await box('.health-workouts')).y).toBe(workouts.y);
      await page.getByRole('button', { name: 'Expand weight' }).press('Enter');
      expect((await box('[data-metric="weight"]')).width).toBe(weight.width);
      expect(workouts.y).toBeGreaterThanOrEqual(budget.y + budget.height - 1);
    } else {
      expect(workouts.y).toBeGreaterThanOrEqual(budget.y + budget.height - 1);
    }
    const week = page.locator('.health-weekstrip__days');
    expect(await week.locator('button').count()).toBe(7);
    expect(await week.evaluate(e => e.scrollWidth <= e.clientWidth && e.clientWidth <= 576)).toBe(true);
    expect(await page.getByRole('group', { name: 'Daily allowances' }).isVisible()).toBe(true);
    expect(await page.getByRole('button', { name: /inspect weight/i }).count()).toBe(1);
    const plots = await page.locator('.health-trend-plot').evaluateAll(nodes => nodes.map(n => n.getBoundingClientRect().top));
    if (width < 960) expect(Math.abs(plots[0] - plots[1])).toBeLessThan(1);
    const surplus = week.getByText('−2300', { exact: true });
    await surplus.waitFor();
    expect(await surplus.evaluate(el => el.clientHeight <= parseFloat(getComputedStyle(el).lineHeight) + 1)).toBe(true);
    const diary = page.locator('.health-day-input__row');
    if (width === 390) {
      const tabs = await page.locator('.ds-chrome__tab').first().boundingBox();
      const { y, height } = await diary.boundingBox();
      expect(y + height).toBeLessThanOrEqual(tabs.y);
    }
    const name = page.locator('.health-row-name').first();
    expect((await name.boundingBox()).width).toBeGreaterThan(100);
    expect(await name.evaluate(e => e.scrollWidth <= e.clientWidth)).toBe(true);
  } finally { await page.close(); }
});

// Bundle the actual lazy routes without starting a dev server or touching a real account.
async function buildHealthFixture() {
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
  return async (page, hold) => {
    page.setDefaultTimeout(5000);
    await page.clock.setFixedTime(new Date('2026-12-26T12:00:00'));
    await page.route('**/*', route => {
      const path = new URL(route.request().url()).pathname;
      const asset = output.find(file => '/' + file.fileName === path);
      if (asset) return route.fulfill(asset.type === 'chunk'
        ? { contentType: 'text/javascript', body: asset.code }
        : { contentType: 'text/css', body: asset.source });
      if (path === '/health/') return route.fulfill({ contentType: 'text/html',
        body: `<!doctype html><link rel='stylesheet' href='/${css}'><div id='root'></div><script type='module' src='/${js}'></script>` });
      if (path.endsWith('/nutrition/input')) return route.fulfill({ status: 400, json: { error: 'Fixture failure' } });
      const data = {
        cleanup: { settings: { enabled: false }, runs: [], questions: [] },
        context: { userId: 'fixture' }, day: { items, budget, dayStatus: { today, minCalories: 1200 } },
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

it.each([320, 1440])('opens a bounded month with signed results at %ipx', async width => {
  const page = await browser.newPage({ viewport: { width, height: 844 }, hasTouch: width === 320 });
  try {
    await routes(page);
    const trigger = page.getByRole('button', { name: 'Jump to date' });
    if (width === 320) await trigger.tap();
    else await trigger.press('Enter');
    const month = page.locator('.health-calendar');
    await month.getByText('−2300', { exact: true }).waitFor();
    const bounds = await month.boundingBox();
    expect(bounds.width).toBeLessThanOrEqual(400);
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
    expect(await month.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
    await page.keyboard.press('Escape');
    await month.waitFor({ state: 'hidden' });
  } finally { await page.close(); }
});

it('keeps the failure and Retry above fixed tabs and clear of suggestions', async () => {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
  try {
    await routes(page);
    const input = page.getByPlaceholder('Add to Breakfast');
    await input.fill('eggs');
    await page.getByRole('option').first().waitFor();
    const popup = await page.locator('.health-suggest__popup').boundingBox();
    const tabs = await page.locator('.ds-chrome__tab').first().boundingBox();
    expect(popup.y).toBeGreaterThanOrEqual(0);
    expect(popup.y + popup.height).toBeLessThanOrEqual(tabs.y);
    await input.press('Enter');
    const retry = page.getByRole('button', { name: 'Retry', exact: true });
    await retry.waitFor();
    expect(await page.locator('.health-suggest__popup').count()).toBe(0);
    expect(await retry.evaluate(button => {
      const r = button.getBoundingClientRect();
      return button.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
    })).toBe(true);
    await input.fill('toast');
    await page.getByRole('listbox').waitFor();
  } finally { await page.close(); }
});

it('updates the live chart, then restores the selected day and draft on Back', async () => {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
  try {
    await routes(page);
    const button = name => page.getByRole('button', { name, exact: true });
    const trend = button('Inspect weight').locator('.highcharts-areaspline-series .highcharts-graph');
    await trend.waitFor({ state: 'attached' });
    const stroke = () => trend.evaluate(path => getComputedStyle(path).stroke);
    const chart = button('Inspect weight');
    expect(await chart.locator('.highcharts-scatter-series .highcharts-point').count()).toBe(2);
    expect(await chart.locator('.highcharts-yaxis-labels').textContent()).toContain('lbs');
    expect(await chart.locator('.highcharts-areaspline-series .highcharts-area').count()).toBe(1);
    expect(await chart.locator('.highcharts-line-series .highcharts-graph').count()).toBe(1);
    const dark = await stroke();
    await button('Appearance').click();
    const light = page.getByRole('menuitem', { name: 'Light' });
    await light.click();
    await expect.poll(stroke).not.toBe(dark);
    const input = page.getByPlaceholder('Add to Breakfast');
    await input.fill('draft');
    const wholeDay = page.getByLabel('Log food or change this day');
    await wholeDay.fill('unsent dinner');
    await button('Inspect weight').tap();
    const slider = page.getByRole('slider', { name: 'History period' });
    await slider.press('End');
    await slider.press('ArrowLeft');
    expect(await slider.getAttribute('aria-valuetext')).toContain('2026-12-25');
    const readout = page.locator('[aria-label="Selected period"]');
    expect(await readout.innerText()).toContain("One reading per weigh-in day");
    await page.getByRole('tab', { name: 'Compare' }).click();
    await button('Open day').click();
    await page.waitForURL(/date=2026-12-25/);
    expect(await input.inputValue()).toBe('');
    expect(await wholeDay.inputValue()).toBe('');
    expect(await button('Send').isDisabled()).toBe(true);
    await wholeDay.fill('yesterday only');
    await input.fill('yesterday breakfast');
    await page.goBack();
    await page.locator('[role=slider]:focus').waitFor();
    expect(await page.locator('[aria-label="Comparison"]').isVisible()).toBe(true);
    expect(await page.locator('[role=tooltip], .health-suggest__popup, [role=menu]').count()).toBe(0);
    expect(await input.inputValue()).toBe('draft');
    expect(await wholeDay.inputValue()).toBe('unsent dinner');
    await button('Close history').click();
    expect(await button('Inspect weight').evaluate(el => el === document.activeElement)).toBe(true);
  } finally { await page.close(); }
});

const longArchive = { days: [{ date: '2011-01-01', complete: true, declared: 'done', food: 1500,
  maintenance: 2000, exercise: 0, range: { floor: 1200, top: 1600 } }] };

it.each([320, 390])('aligns resolution captions with long archive bands at %ipx', async width => {
  const page = await browser.newPage({ viewport: { width, height: 844 } });
  try {
    await routes(page);
    await page.route('**/range?view=timeline', r => r.fulfill({ json: longArchive }));
    await page.getByText('Progress', { exact: true }).first().click();
    await page.getByText('Inspect 2011', { exact: true }).waitFor({ state: 'attached' });
    const bands = await page.locator('.history-bands span').evaluateAll(nodes => {
      const rects = document.querySelectorAll('[role=slider] svg > rect');
      return nodes.map((node, i) => {
        const box = node.getBoundingClientRect();
        const band = rects[i].getBoundingClientRect();
        return Math.max(Math.abs(box.left - band.left), Math.abs(box.right - band.right));
      });
    });
    expect(bands).toHaveLength(5);
    expect(Math.max(...bands)).toBeLessThan(1);
    expect(await page.locator('.history-legend').innerText()).toMatch(/Years.*Halves.*Months.*Weeks.*Days/s);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  } finally { await page.close(); }
});

it('returns from an older log to the same week within a selected year', async () => {
  const page = await browser.newPage();
  try {
    await routes(page);
    await page.route('**/range?view=timeline', r => r.fulfill({ json: longArchive }));
    await page.getByText('Progress', { exact: true }).first().click();
    const slider = page.getByRole('slider', { name: 'History period' });
    await page.getByText('Inspect 2011', { exact: true }).waitFor({ state: 'attached' });
    await slider.press('Home');
    await page.getByText('Later days', { exact: true }).click();
    await page.getByRole('button', { name: /^2011-01-10,/ }).click();
    await page.waitForURL(/date=2011-01-10/);
    await page.goBack();
    await page.locator('[role=slider]:focus').waitFor();
    expect(await page.getByRole('button', { name: /^2011-01-10,/ }).isVisible()).toBe(true);
  } finally { await page.close(); }
});

it('hides retained totals until a collapsed diary edit reaches the archive', async () => {
  const page = await browser.newPage();
  let resume;
  const pending = new Promise(resolve => { resume = resolve; });
  try {
    await routes(page);
    const button = name => page.getByRole('button', { name, exact: true });
    await button('Inspect deficit').click();
    const slider = page.getByRole('slider', { name: 'History period' });
    await slider.press('Home');
    const selected = page.getByLabel('Selected period');
    expect(await selected.innerText()).toMatch(/Food\s+4600/);
    await button('Close history').click();
    await page.route('**/nutrition/day-input', r => r.fulfill({ json: { committed: true, outcome: 'committed', message: 'Fixture updated' } }));
    const field = page.getByLabel('Log food or change this day');
    await field.fill('correct my food');
    await field.press('Enter');
    await page.getByText('Fixture updated').first().waitFor();
    await page.route('**/range?view=timeline', async r => {
      await pending;
      await r.fulfill({ json: { days: [{ ...longArchive.days[0], date: '2026-12-24' }] } });
    });
    const started = page.waitForRequest('**/range?view=timeline');
    await button('Inspect deficit').click();
    await started;
    expect(await selected.count()).toBe(0);
    resume();
    await selected.waitFor();
    expect(await selected.innerText()).toMatch(/Food\s+1500/);
  } finally { resume(); await page.close(); }
});


it.each([390, 1680])('holds the diary in place and shares page margins through hydration at %ipx', async width => {
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  let release;
  const hold = new Promise(resolve => { release = resolve; });
  const reads = [];
  page.on('request', request => {
    if (request.url().includes('/budget/range?')) reads.push(request.url());
  });
  try {
    await routes(page, hold);
    const position = async selector => page.locator(selector).first().boundingBox();
    const before = await position('.health-day-input__row');
    release();
    await page.locator('.health-diary-overview .highcharts-area').waitFor();
    const after = await position('.health-day-input__row');
    expect(Math.abs(before.y - after.y)).toBeLessThanOrEqual(1);
    expect(reads).toHaveLength(1);
    const diary = await position('.health-today');
    if (width >= 1680) {
      const logo = await position('.health-wordmark');
      const settings = await position('[aria-label="Health settings"]');
      expect(diary.width).toBe(1360);
      expect(Math.abs(logo.x - diary.x)).toBeLessThan(1);
      expect(Math.abs(settings.x + settings.width - diary.x - diary.width)).toBeLessThan(1);
    }
    await page.getByText('Progress', { exact: true }).first().click();
    await page.locator('[role=slider]').first().waitFor();
    const progress = await position('.health-progress');
    expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(900);
    expect(progress.width).toBe(diary.width);
    expect(progress.x).toBe(diary.x);
    expect(reads).toHaveLength(2);
    expect(reads[1]).toContain('view=timeline');
    await page.getByRole('button', { name: 'Health settings' }).click();
    await page.locator('.health-display-settings').waitFor();
    for (const selector of ['.ds-card:has(.health-display-settings)', '[aria-label="Cleanup settings"]']) {
      const section = await position(selector);
      expect(section.x).toBe(diary.x);
      expect(section.width).toBe(diary.width);
    }
  } finally { release(); await page.close(); }
});
