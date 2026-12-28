// @vitest-environment node
import { afterAll, beforeAll, expect, it } from 'vitest';
import { chromium } from '@playwright/test';

import { defaultLayout } from '../dashboard/defaultLayout.js';
import { buildHealthFixture } from './healthFixture.js';

let browser, routes;
beforeAll(async () => {
  routes = await buildHealthFixture();
  browser = await chromium.launch({ ignoreDefaultArgs: ['--hide-scrollbars'] });
}, 180000);
afterAll(async () => { await browser?.close(); }, 60000);

const widths = [320, 390, 768, 959, 960, 1024, 1280, 1440, 1920, 2560];
const diabetes = {
  id: 'diabetes', label: 'Diabetes',
  tiles: {
    glucose: { type: 'medicalTrend', metric: 'glucose', unit: 'mg/dL', days: 30 },
    a1c: { type: 'medicalTrend', metric: 'a1c', unit: '%', days: 365 },
    log: { type: 'medicalReadings', metrics: ['glucose', 'a1c'] },
  },
  rows: [{ tiles: ['glucose', 'a1c'] }, { tiles: ['log'] }],
};
const context = { userId: 'alice', dashboard: { status: 'custom', revision: 'fixture',
  layout: { ...defaultLayout, tabs: [...defaultLayout.tabs, diabetes] } } };

it.each(widths)('keeps the populated diary editable at %ipx', async width => {
  const page = await browser.newPage({ viewport: { width, height: 844 }, hasTouch: width < 600 });
  try {
    await routes(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(await page.locator('main, .health-today').evaluateAll(nodes =>
      nodes.every(e => e.scrollWidth <= e.clientWidth))).toBe(true);
    const budget = await page.locator('.health-equation').boundingBox();
    const workouts = await page.locator('.health-workouts').boundingBox();
    const grid = await page.locator('.health-dashboard-grid').boundingBox();
    if (grid.width >= 560 && grid.width < 960) {
      await page.locator('.health-activity-history .highcharts-point').first().waitFor({ state: 'attached' });
    } else {
      expect(await page.locator('.health-exercise-trend__bars span').count()).toBe(30);
    }
    if (grid.width >= 960) {
      const box = selector => page.locator(selector).boundingBox();
      const weight = await box('[data-tile-type="weight"]');
      async function checkDivider() {
        const left = await box('[data-metric="weight"]');
        const handle = await box('.health-trend-divider');
        const right = await box('.health-workouts');
        expect(handle.width).toBeGreaterThanOrEqual(44);
        expect(left.x + left.width).toBeLessThanOrEqual(handle.x + 1);
        expect(handle.x + handle.width).toBeLessThanOrEqual(right.x + 1);
      }
      await checkDivider();
      const deficit = await box('[data-metric="balance"]');
      const dates = await box('.health-weekstrip');
      expect(deficit.x).toBeLessThan(dates.x);
      expect(dates.x).toBeLessThan(budget.x);
      expect(weight.x).toBe(deficit.x);
      expect(Math.abs((weight.x + weight.width) - (dates.x + dates.width))).toBeLessThan(1);
      expect(Math.abs((await box('[data-tile-type="weight"]')).y - workouts.y)).toBeLessThan(1);
      const divider = page.getByRole('button', { name: 'Expand exercise' });
      await divider.click();
      await page.locator('.health-activity-history .highcharts-point').first().waitFor({ state: 'attached' });
      await checkDivider();
      const compact = await box('[data-tile-type="weight"]');
      expect(Math.abs((await box('[data-metric="weight"]')).height - compact.height)).toBeLessThanOrEqual(1);
      const expanded = await box('[data-tile-type="exercise"]');
      expect(Math.abs(compact.height - weight.height)).toBeLessThanOrEqual(1);
      expect(Math.abs((await box('.health-workouts')).height - expanded.height)).toBeLessThanOrEqual(1);
      expect(Math.abs(workouts.height - weight.height)).toBeLessThanOrEqual(1);
      expect(compact.x).toBe(weight.x);
      expect(expanded.width).toBeGreaterThan(compact.width * 1.9);
      expect(expanded.x).toBeLessThan(workouts.x);
      expect(Math.abs(expanded.x - compact.x - compact.width)).toBeLessThan(1);
      expect((await box('.health-workouts')).y).toBe(workouts.y);
      await page.getByRole('button', { name: 'Expand weight' }).press('Enter');
      expect((await box('[data-tile-type="weight"]')).width).toBe(weight.width);
      expect(workouts.y).toBeGreaterThanOrEqual(budget.y + budget.height - 1);
    } else {
      expect(await page.locator('.health-trend-divider').count()).toBe(0);
      if (grid.width >= 768) {
        const deficit = await page.locator('[data-tile-type="deficit"]').boundingBox();
        const dates = await page.locator('[data-tile-type="week"]').boundingBox();
        expect(deficit.y).toBe(dates.y);
        expect(Math.abs(deficit.width - dates.width)).toBeLessThan(1);
        expect(budget.y).toBeGreaterThanOrEqual(dates.y + dates.height - 1);
      }
      expect(workouts.y).toBeGreaterThanOrEqual(budget.y + budget.height - 1);
    }
    const week = page.locator('.health-weekstrip__days');
    expect(await week.locator('button').count()).toBe(7);
    expect(await week.evaluate(e => e.scrollWidth <= e.clientWidth && e.clientWidth <= 576)).toBe(true);
    expect(await page.getByRole('group', { name: 'Daily allowances' }).isVisible()).toBe(true);
    expect(await page.getByRole('button', { name: /inspect weight/i }).count()).toBe(1);
    const plots = await page.locator('.health-trend-plot').evaluateAll(nodes => nodes.map(n => n.getBoundingClientRect().top));
    if (grid.width < 768) expect(Math.abs(plots[0] - plots[1])).toBeLessThan(1);
    const surplus = week.getByText('↑2300', { exact: true });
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

    expect(await page.getByRole('button', { name: 'Expand goals' }).count()).toBe(0);
    const composition = page.getByRole('button', { name: 'Expand body composition' });
    expect((await page.locator('[data-tile-type="bodyComposition"]').boundingBox()).width).toBeCloseTo(grid.width, 0);
    await composition.press('Shift+Tab');
    await page.keyboard.press('Tab');
    expect(await composition.evaluate(node => node === document.activeElement)).toBe(true);
    await page.locator('main').evaluate(main => { main.scrollTop = main.scrollHeight; });
    await page.locator('.health-row__menu').last().click({ trial: true });
    const coach = page.getByRole('button', { name: 'Open Health Coach' });
    await coach.click();
    const input = page.locator('.coach-chat__input');
    await input.fill('A draft question');
    await input.press('Tab');
    const send = page.getByRole('button', { name: 'Send message' });
    await send.click({ trial: true });
    await page.keyboard.press('Escape');
    await coach.waitFor();
    await expect.poll(() => coach.evaluate(node => node === document.activeElement)).toBe(true);
  } finally { await page.close(); }
});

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
    await page.getByRole('button', { name: 'Inspect deficit' }).first().click();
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
    await page.getByRole('button', { name: 'Inspect deficit' }).first().click();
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


it.each(widths)('holds the diary in place and shares page margins through hydration at %ipx', async width => {
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  let release;
  const hold = new Promise(resolve => { release = resolve; });
  const reads = [];
  page.on('request', request => {
    if (request.url().includes('/budget/range?')) reads.push(request.url());
  });
  try {
    await routes(page, hold, { context });
    const position = async selector => page.locator(selector).first().boundingBox();
    const tracks = () => page.locator(
      '.health-weekstrip__days, .health-weekstrip__stats, .health-weekstrip__summary, [data-tile-type="weight"], .health-day-input__row'
    ).evaluateAll(nodes => nodes.map(node => [node.className, node.getBoundingClientRect().top]));
    const pending = await tracks();
    expect(pending).toHaveLength(5);
    const before = await position('.health-day-input__row');
    release();
    await page.locator('.health-today .highcharts-area').waitFor();
    const after = await position('.health-day-input__row');
    expect(Math.abs(before.y - after.y)).toBeLessThanOrEqual(1);
    const loaded = await tracks();
    loaded.forEach(([name, top], i) => expect(Math.abs(top - pending[i][1]), name).toBeLessThanOrEqual(1));
    expect(reads).toHaveLength(1);
    const diary = await position('.health-today');
    expect(diary.width).toBeLessThanOrEqual(1360);
    if (width >= 1440) {
      const logo = await position('.ds-chrome__header .ds-wordmark');
      const settings = await position('[aria-label="Health settings"]');
      expect(diary.width).toBe(1360);
      expect(Math.abs(logo.x - diary.x)).toBeLessThan(1);
      expect(Math.abs(settings.x + settings.width - diary.x - diary.width)).toBeLessThan(1);
    }
    await page.getByRole('button', { name: 'Inspect deficit' }).first().click();
    await page.locator('[role=slider]').first().waitFor();
    const progress = await position('[aria-label="Daily calorie balance"]');
    expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(900);
    expect(progress.width).toBe(diary.width);
    expect(progress.x).toBe(diary.x);
    expect(reads).toHaveLength(2);
    expect(reads[1]).toContain('view=timeline');
    await page.getByRole('button', { name: 'Close history' }).click();
    await page.locator('.ds-chrome__tab').getByText('Diabetes').click();
    await page.locator('.health-medical-trend').first().waitFor();
    expect(await page.locator('.health-medical-trend').count()).toBe(2);
    expect(await page.locator('.health-dashboard-grid').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const profile = page.getByRole('button', { name: 'Health settings' });
    expect(await profile.getAttribute('title')).toContain(context.userId);
    await profile.click();
    await page.locator('.health-display-settings').waitFor();
    const settings = await position('.health-settings');
    expect(settings.x).toBe(diary.x);
    expect(settings.width).toBe(diary.width);
    const preferences = await position('[aria-label="Preferences"]');
    const tools = await position('[aria-label="Cleanup settings"]');
    expect(preferences.x).toBe(diary.x);
    expect(tools.x + tools.width).toBeCloseTo(diary.x + diary.width, 0);
    expect(tools.x > preferences.x + preferences.width || tools.y > preferences.y + preferences.height).toBe(true);
    expect(await page.locator('.health-settings').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  } finally { release(); await page.close(); }
});

it('navigates the diary, respects editing, and dismisses history back to its chart', async () => {
  const page = await browser.newPage();
  try {
    await routes(page);
    const chart = page.getByRole('button', { name: 'Inspect weight' });
    await chart.waitFor();
    await page.keyboard.press('ArrowLeft');
    await page.waitForURL(/date=2026-12-25/, { timeout: 3000 });
    await page.keyboard.press('ArrowRight');
    await page.waitForURL(/date=2026-12-26/, { timeout: 3000 });
    await page.keyboard.type('Eggs');
    expect(await page.getByLabel('Log food or change this day').inputValue()).toBe('Eggs');
    await page.keyboard.press('ArrowLeft');
    expect(page.url()).toContain('date=2026-12-26');
    await chart.click();
    const close = page.getByRole('button', { name: 'Close history' });
    await close.waitFor();
    await page.keyboard.press('Escape');
    await close.waitFor({ state: 'hidden', timeout: 3000 });
    expect(await chart.evaluate(el => el === document.activeElement)).toBe(true);
  } finally { await page.close(); }
});


it.each([390, 1440])('separates custom collapsible panels at %ipx', async width => {
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  try {
    const layout = structuredClone(defaultLayout);
    const tab = layout.tabs[0];
    tab.tiles.goals = { type: 'goals', collapsible: true, collapsed: true };
    tab.rows.at(-1).tiles.unshift('goals');
    tab.phone.splice(-1, 0, { tiles: ['goals'] });
    await routes(page, null, { context: { userId: 'fixture', dashboard: { layout, status: 'custom', revision: 'fixture' } } });
    const goals = page.getByRole('button', { name: 'Expand goals' });
    await goals.press('Tab');
    expect(await page.getByRole('button', { name: 'Expand body composition' })
      .evaluate(node => node === document.activeElement)).toBe(true);
    await goals.click();
    await page.getByRole('button', { name: 'Expand body composition' }).click();
    await page.getByRole('button', { name: 'Edit goals' }).waitFor();
    const [a, b] = await page.locator('.health-dashboard-panel').evaluateAll(nodes => nodes.map(n => n.getBoundingClientRect().toJSON()));
    expect(width < 768 ? b.y - a.bottom : b.x - a.right).toBeGreaterThanOrEqual(8);
  } finally { await page.close(); }
});

it('moves diary cursors without replacing charts or requesting another timeline', async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  const reads = [];
  page.on('request', request => {
    if (/\/(weight|workouts)\?view=timeline|\/budget\/range/.test(request.url())) reads.push(request.url());
  });
  try {
    await routes(page);
    await page.getByRole('button', { name: 'Expand exercise' }).click();
    const lines = page.locator('.health-diary-cursor');
    await expect.poll(() => lines.count()).toBe(2);
    const positions = () => lines.evaluateAll(nodes => nodes.map(n => n.getBoundingClientRect().x));
    const before = await positions();
    const originals = await page.locator('.health-diary-chart svg.highcharts-root').elementHandles();
    const count = reads.length;
    await page.keyboard.press('ArrowLeft');
    await page.waitForURL(/date=2026-12-25/);
    await expect.poll(async () => (await positions()).filter((x, i) => x < before[i]).length).toBe(2);
    for (const node of originals) expect(await node.evaluate(n => n.isConnected)).toBe(true);
    expect(reads).toHaveLength(count);
  } finally { await page.close(); }
});

it('keeps pulse candles inside the compact chart and preserves the chosen metric when widened', async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  try {
    await routes(page);
    await page.route('**/workouts?*metric=heartRate', route => route.fulfill({ json: {
      through: '2026-12-26', first: '2026-09-28', metric: 'heartRate', archive: [],
      recent: Array.from({ length: 90 }, (_, i) => ({
        date: new Date(Date.UTC(2026, 11, i - 63)).toISOString().slice(0, 10),
        heartRate: { low: 80, mean: 120, high: 145, sd: 10, minutes: 20 },
      })),
    } }));
    await page.getByRole('button', { name: 'Exercise metric, Minutes' }).click();
    await page.getByRole('menuitem', { name: 'Heart rate' }).click();
    const bars = page.locator('.health-exercise-trend__bars');
    await bars.locator('svg').first().waitFor();
    expect(await bars.locator('svg').count()).toBe(30);
    expect(await bars.evaluate(el => el.scrollHeight <= el.clientHeight + 4)).toBe(true);
    await page.getByRole('button', { name: 'Expand exercise' }).click();
    await page.locator('.health-activity-history .highcharts-boxplot-series').first().waitFor({ state: 'attached' });
    expect(await page.getByRole('button', { name: 'Exercise metric, Heart rate' }).count()).toBe(1);
  } finally { await page.close(); }
});

it('returns to the current profile settings when Back closes the goal editor', async () => {
  const page = await browser.newPage();
  try {
    await routes(page, null, { context });
    await page.getByRole('button', { name: 'Health settings' }).click();
    await page.getByRole('button', { name: 'Edit goals' }).click();
    const dialog = page.getByRole('dialog', { name: 'Edit goals' });
    await dialog.waitFor();
    await page.goBack();
    await dialog.waitFor({ state: 'hidden' });
    expect(page.url()).toContain('/health/settings');
    expect(await page.getByRole('button', { name: 'Edit goals' }).isVisible()).toBe(true);
  } finally { await page.close(); }
});

const exerciseMetrics = [
  ['heartRate', 'Heart rate', '120 bpm'], ['effort', 'Relative effort', 'pts'],
  ['calories', 'Calories', 'kcal'], ['miles', 'Miles', 'mi'],
];

async function holdMetric(page, metric, status = 200) {
  const requested = Promise.withResolvers();
  const pending = Promise.withResolvers();
  const value = metric === 'heartRate' ? { low: 80, mean: 120, high: 145, sd: 10, minutes: 20 }
    : metric === 'miles' ? 4.3 : 345;
  const json = { through: '2026-12-26', first: '2026-09-28', metric, archive: [],
    recent: Array.from({ length: 90 }, (_, i) => ({
      date: new Date(Date.UTC(2026, 11, i - 63)).toISOString().slice(0, 10),
      [metric]: i % 5 ? value : null,
    })) };
  await page.route('**/workouts?*metric=' + metric, async route => {
    requested.resolve();
    await pending.promise;
    await route.fulfill({ status, json: status === 200 ? json : { error: 'Unavailable' } });
  });
  return { requested: requested.promise, release: pending.resolve };
}

async function exerciseBoxes(page, compact) {
  return page.evaluate(compact => {
    const box = selector => document.querySelector(selector)?.getBoundingClientRect();
    const scroll = document.querySelector('main').scrollTop + window.scrollY;
    const plot = box(compact ? '.health-exercise-trend__bars' : '.health-activity-history .health-trend-plot');
    return {
      plotTop: plot.top + scroll, plotHeight: plot.height,
      panelBottom: box('.health-workouts').bottom + scroll,
      inputTop: box('.health-day-input__row').top + scroll,
      keyTop: box(compact ? '.health-exercise-trend__dates' : '.health-activity-key')?.top + scroll,
      ...(compact ? { captionHeight: box('.health-exercise-trend__caption').height }
        : { streakLeft: box('.health-activity-summary > span:last-child').left }),
    };
  }, compact);
}

function expectStable(baseline, sample) {
  for (const name of Object.keys(baseline)) {
    expect(Math.abs(sample[name] - baseline[name]), name).toBeLessThanOrEqual(1);
  }
}

async function openExercise(page, compact) {
  await routes(page);
  const expand = page.getByRole('button', { name: 'Expand exercise' });
  if (!compact && await expand.count()) await expand.click();
  const caption = page.locator(compact ? '.health-exercise-trend__caption' : '.health-activity-summary');
  await caption.locator('strong').first().waitFor();
  if (!compact) await page.locator('.health-activity-history .highcharts-point').first().waitFor({ state: 'attached' });
  return caption;
}

async function selectExercise(page, name, keyboard = false) {
  const activate = locator => keyboard ? locator.press('Enter') : locator.click();
  await activate(page.locator('.health-exercise-metric'));
  const item = page.getByRole('menuitem', { name, exact: true });
  await activate(item);
  await item.waitFor({ state: 'hidden' });
}

async function checkExerciseMetrics(width, compact, theme, zoom) {
  const page = await browser.newPage({ viewport: { width, height: 960 }, hasTouch: width < 600 });
  try {
    const caption = await openExercise(page, compact);
    if (theme) {
      await page.getByRole('button', { name: 'Appearance' }).click();
      await page.getByRole('menuitem', { name: theme, exact: true }).click();
      await page.addStyleTag({ content: 'html { font-size: ' + zoom + '% !important; }' });
    }
    // Allow the font-size change and ResizeObserver layout to settle before measuring.
    await page.evaluate(async () => {
      await document.fonts.ready;
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    const minutes = await caption.innerText();
    const baseline = await exerciseBoxes(page, compact);
    for (const [metric, name, unit] of exerciseMetrics) {
      const held = await holdMetric(page, metric);
      await selectExercise(page, name, Boolean(theme));
      await held.requested;
      expect(await caption.locator('strong').allTextContents()).toEqual(compact ? [] : ['—', '—', ...(metric === 'heartRate' ? [] : ['—']), '—']);
      const pending = await exerciseBoxes(page, compact);
      held.release();
      await caption.locator('strong').first().filter({ hasText: unit }).waitFor();
      const ready = await exerciseBoxes(page, compact);
      expect(await caption.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
      if (!compact) expect(await page.locator('.health-activity-key').count()).toBe(1);
      await selectExercise(page, 'Minutes', Boolean(theme));
      await expect.poll(() => caption.innerText()).toBe(minutes);
      for (const sample of [pending, ready, await exerciseBoxes(page, compact)]) expectStable(baseline, sample);
    }
  } finally { await page.close(); }
}

it.each([768, 1024, 1440])('holds exercise history while changing metrics at %ipx', width => checkExerciseMetrics(width, false));

it.each([
  ['Light', 100, 320], ['Dark', 125, 320], ['Dark', 100, 1024], ['Light', 125, 1024],
])('holds exercise tracks with keyboard in %s at %i percent text size and %ipx', (theme, zoom, width) =>
  checkExerciseMetrics(width, width === 320, theme, zoom));

it('ignores a late pulse response after switching to miles', async () => {
  const page = await browser.newPage();
  try {
    const caption = await openExercise(page, false);
    // Simulate a transport that still delivers a response after cancellation.
    await page.evaluate(() => {
      const fetch = window.fetch;
      window.fetch = (url, options) => fetch(url, String(url).includes('metric=heartRate')
        ? { ...options, signal: null } : options);
    });
    const pulse = await holdMetric(page, 'heartRate');
    const miles = await holdMetric(page, 'miles');
    await selectExercise(page, 'Heart rate');
    await pulse.requested;
    await selectExercise(page, 'Miles');
    await miles.requested;
    miles.release();
    await caption.locator('strong').first().filter({ hasText: 'mi' }).waitFor();
    const finished = page.waitForEvent('requestfinished', request => request.url().includes('metric=heartRate'));
    pulse.release();
    await finished;
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    expect(await caption.innerText()).toContain('mi');
    expect(await page.locator('.health-activity-key').innerText()).not.toContain('bpm');
  } finally { await page.close(); }
});

it.each([320, 390, 1024, 1440])('holds compact exercise tracks at %ipx', width => checkExerciseMetrics(width, true));

it.each([320, 1440])('keeps Retry and no readings inside exercise at %ipx', async width => {
  const compact = width === 320;
  const page = await browser.newPage({ viewport: { width, height: 960 }, hasTouch: compact });
  try {
    const caption = await openExercise(page, compact);
    const baseline = await exerciseBoxes(page, compact);
    const panel = page.locator('.health-workouts');
    // Keep failing through the resource hook's automatic transient retries.
    const failed = await holdMetric(page, 'effort', 503);
    await selectExercise(page, 'Relative effort');
    await failed.requested;
    failed.release();
    const retry = panel.getByRole('button', { name: /Retry/ });
    await retry.waitFor({ timeout: 9000 });
    if (compact) expect((await retry.boundingBox()).height).toBeGreaterThanOrEqual(44);
    expectStable(baseline, await exerciseBoxes(page, compact));
    await page.route('**/workouts?*metric=effort', route => route.fulfill({ json: {
      through: '2026-12-26', first: null, metric: 'effort', archive: [], recent: [],
    } }), { times: 1 });
    await retry.click();
    await panel.getByText(/No readings/).first().waitFor();
    expectStable(baseline, await exerciseBoxes(page, compact));
    const miles = await holdMetric(page, 'miles');
    await selectExercise(page, 'Miles');
    await miles.requested;
    miles.release();
    await caption.locator('strong').first().filter({ hasText: 'mi' }).waitFor();
    expectStable(baseline, await exerciseBoxes(page, compact));
  } finally { await page.close(); }
});
