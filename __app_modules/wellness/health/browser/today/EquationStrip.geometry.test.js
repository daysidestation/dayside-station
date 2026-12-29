// @vitest-environment node
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { chromium } from '@playwright/test';
import * as sass from 'sass';
import { fileURLToPath } from 'node:url';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MantineProvider, TextInput } from '@mantine/core';
import { DateStepper } from '@/lib/ui';
import { EntryRow } from './EntryRow.jsx';
import { PortionContext } from './usePortionDraft.js';
import { DailyBalanceChart } from '../progress/DailyBalanceChart.jsx';
import { WeekStrip } from './WeekStrip.jsx';
import { DayClosePill } from './DayClosePill.jsx';
import { EquationStrip } from './EquationStrip.jsx';

// The client-only mutation store has no server snapshot for static rendering.
vi.mock('../operations/useFoodMutation.js', () => ({ useFoodMutation: () => null }));
vi.mock('./useBudgetRange.js', () => ({
  useBudgetRange: () => ({ days, byDate: new Map(days.map(day => [day.date, day])) }),
}));

let browser;
const css = sass.compile(fileURLToPath(new URL('../health.scss', import.meta.url))).css;
beforeAll(async () => { browser = await chromium.launch({ ignoreDefaultArgs: ['--hide-scrollbars'] }); });
afterAll(async () => { await browser?.close(); });

const today = '2026-12-31';
const budget = { range: { floor: 1200, top: 1210 }, exercise: 100, maintenance: 1220,
  food: 1250, zone: 'in-range', complete: true, budget: 1210 };
const days = [500, 4100, 1200, 1500].map((food, index) => ({
  date: '2026-12-' + (28 + index), food, exercise: 0, maintenance: 2500, complete: true, declared: 'done', range: budget.range,
}));
const chart = renderToStaticMarkup(h(MantineProvider, null, h(DailyBalanceChart, { days, today })));
const diary = renderToStaticMarkup(h(MantineProvider, null,
  h('div', { className: 'health-today' },
    h(WeekStrip, { date: today, today }),
    h('div', { className: 'health-date-row' },
      h(DateStepper, { date: today, max: today }),
      h(DayClosePill, { date: today, dayStatus: { today, minCalories: 1200 } })),
    h(EquationStrip, { date: today, today, budget, baseline: { ...budget, food: 1150 },
      macroCoverage: { protein: { value: 999, covered: 1, total: 2 }, carbs: { value: 1200 }, fat: { value: 999 } },
      goals: { macroGoals: { proteinG: 1400, carbsG: 1800, fatG: 700 } } }))));

for (const width of [320, 390, 768, 800, 1024, 1280, 1440]) {
  it(`fits the week, allowances, clustered markers and macros at ${width}px`, async () => {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    try {
      await page.setContent(`<style>
        :root { --ds-success: green; --ds-space-lg: 1rem; }
        * { box-sizing: border-box; }
        body { margin: 0; min-height: 150vh; font: 16px Arial; }
        button { padding: 0; font: inherit; }
        ${css}
        .health-today { width: ${width === 320 ? '294px' : 'calc(100% - 32px)'}; }
      </style>${diary}<div class="health-today">${chart}</div>`);
      const week = page.locator('.health-weekstrip__days');
      expect(await week.locator('button').count()).toBe(7);
      expect(await week.innerText()).toContain('↓2000');
      expect(await week.innerText()).toContain('↑1600');
      for (const selector of ['.health-weekstrip__days', '.health-balance__days']) {
        const controls = page.locator(selector);
        const labels = selector === '.health-weekstrip__days'
          ? ['Low', 'Surplus', 'Deficit'] : ['Within goal', 'Over goal', 'Confirmed below floor'];
        for (const label of labels) {
          expect({ label, visible: await controls.getByText(label, { exact: true }).first().isVisible() }).toEqual({ label, visible: true });
        }
        expect(await controls.locator('button').evaluateAll(nodes =>
          nodes.every(n => n.scrollWidth <= n.clientWidth && n.scrollHeight <= n.clientHeight))).toBe(true);
      }
      expect(await week.evaluate(e => e.scrollWidth <= e.clientWidth)).toBe(true);
      expect(await page.locator('.health-today').evaluateAll(nodes => nodes.every(e => e.scrollWidth <= e.clientWidth))).toBe(true);
      expect(await week.locator('button').evaluateAll(nodes =>
        nodes.every(n => n.clientHeight >= 44 && n.scrollWidth <= n.clientWidth))).toBe(true);
      expect(await page.locator('.health-budget__allowances strong').count()).toBe(2);
      expect(await page.locator('.health-nutrition-line .health-macro-meter').count()).toBe(3);
      expect(await page.locator('.health-budget__key-item').count()).toBe(4);
      const geometry = await page.evaluate(() => {
        const math = document.querySelector('.health-equation__math').getBoundingClientRect();
        const bar = document.querySelector('.health-budget__track').getBoundingClientRect();
        const style = selector => getComputedStyle(document.querySelector(selector));
        const rects = [...document.querySelectorAll('.health-budget__allowances > div, .health-budget__goal-range-label, .health-budget__key-item, .health-macro-meter')].map(el => el.getBoundingClientRect());
        return {
          overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
          contained: rects.every(r => r.left >= math.left - 0.5 && r.right <= math.right + 0.5),
          collisions: rects.some((a, i) => rects.slice(i + 1).some(b =>
            a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom)),
          barWidth: bar.width, mathWidth: math.width,
          goalColor: style('.health-budget__goal-bracket').borderTopColor,
          baselineCursorAboveBonus: Number(style('.health-budget__cursor--baseline').zIndex) > Number(style('.health-budget__bonus').zIndex),
          macroBelowBar: document.querySelector('.health-nutrition-line').getBoundingClientRect().top > bar.bottom,
        };
      });
      expect(geometry.overflow).toBe(false);
      expect(geometry.contained).toBe(true);
      expect(geometry.collisions).toBe(false);
      expect(geometry.goalColor).toBe('rgb(0, 128, 0)');
      expect(geometry.baselineCursorAboveBonus).toBe(true);
      expect(geometry.barWidth).toBeGreaterThan(geometry.mathWidth * 0.5);
      expect(geometry.macroBelowBar).toBe(true);
      if (width < 768) expect((await page.locator('summary').boundingBox()).height).toBeGreaterThanOrEqual(44);
    } finally { await page.close(); }
  });
}

it('hides Coach starters while composing a draft and restores them when cleared', async () => {
  const page = await browser.newPage();
  try {
    await page.setContent(`<style>${css}</style><div class="health-coach">
      <div class="coach-chat__starters"><button>Start</button></div>
      <textarea class="coach-chat__input" placeholder="Ask…"></textarea></div>`);
    const starters = page.locator('.coach-chat__starters');
    expect(await starters.isVisible()).toBe(true);
    await page.fill('textarea', '@meal My question');
    expect(await starters.isVisible()).toBe(false);
    await page.fill('textarea', '');
    expect(await starters.isVisible()).toBe(true);
  } finally { await page.close(); }
});

it('keeps the meal input usable alongside four capture actions at 320px', async () => {
  const page = await browser.newPage({ viewport: { width: 320, height: 800 } });
  try {
    const field = renderToStaticMarkup(h(MantineProvider, null, h(TextInput, { placeholder: 'Add to Breakfast' })));
    await page.setContent(`<style>
      ${css}
      * { box-sizing: border-box; }
      body { width: 273px; --health-name-inset: 96px; }
      .health-meal__add-actions button { width: 44px; }
      input { width: 100%; }
    </style>
    <div class="health-meal__add-row"><div class="health-suggest"><div class="health-suggest__field">
      ${field}<span class="health-meal__add-actions">${'<button></button>'.repeat(4)}</span>
    </div></div></div>`);
    const input = await page.locator('input').boundingBox();
    expect(input.width).toBeGreaterThanOrEqual(80);
    expect(input.height).toBeGreaterThanOrEqual(44);
  } finally { await page.close(); }
});

it('keeps expanded ingredients and verified controls separate at 390px', async () => {
  const page = await browser.newPage({ viewport: { width: 390, height: 800 } });
  try {
    const row = { uuid: '1', name: 'Eggs', calories: 140, amount: 2, unit: 'lg', grams: 100, protein: 12, carbs: 1, fat: 10 };
    const dish = { uuid: '2', kind: 'group', name: 'Omelet', children: [row] };
    const rows = renderToStaticMarkup(h(MantineProvider, null,
      h(PortionContext.Provider, { value: { locked: false } },
        h(EntryRow, { row: dish, isGroup: true, expanded: true, rollupKcal: 140 }),
        h(EntryRow, { row, child: true, lastChild: true }),
        h(EntryRow, { row: { ...row, uuid: '3' } }))));
    await page.setContent(`<style>
      * { box-sizing: border-box; }
      body { margin: 0; padding: 0 16px; min-height: 150vh; font: 16px Arial; }
      button { padding: 0; font: inherit; }
      ${css}
    </style><div class="health-today"><div class="health-meal">${rows}</div></div>`);
    const child = page.locator('.health-row-line--child');
    expect(await child.locator('.health-row__macros button').count()).toBe(3);
    const plain = page.locator('.health-row-line').last();
    const before = await plain.locator('.health-row__menu').boundingBox();
    // The saved indicator is transient state after a successful Verify request.
    await plain.locator('.health-row__action').evaluate(el =>
      el.insertAdjacentHTML('afterbegin', '<span class="health-row__verified" role="status">✓</span>'));
    const after = await plain.locator('.health-row__menu').boundingBox();
    const check = await plain.locator('.health-row__verified').boundingBox();
    const kcal = await plain.locator('.health-row__kcal').boundingBox();
    expect.soft(after).toEqual(before);
    expect.soft(after.x).toBeGreaterThanOrEqual(kcal.x + kcal.width);
    expect.soft(check.x).toBeGreaterThanOrEqual(kcal.x + kcal.width);
    expect.soft(after.width).toBeGreaterThanOrEqual(44);
    expect(await child.evaluate(el => {
      const macros = el.querySelector('.health-row__macros').getBoundingClientRect();
      return [...el.querySelectorAll('.health-row-identity > *')].every(node => {
        const r = node.getBoundingClientRect();
        return r.right <= macros.left || r.bottom <= macros.top;
      });
    })).toBe(true);
  } finally { await page.close(); }
});

const stepperCss = sass.compile(fileURLToPath(new URL('../../../../../frontend/src/lib/ui/ds.scss', import.meta.url))).css;
const workflow = sass.compile(fileURLToPath(new URL('./mealWorkflow.scss', import.meta.url))).css;
for (const width of [320, 390, 460, 768, 1280]) {
  it(`holds the diary input in place through a cold day read at ${width}px`, async () => {
    const page = await browser.newPage({ viewport: { width, height: 844 } });
    try {
      const tops = [], rulers = [], summaries = [], expanded = [];
      for (const state of [
        { loading: true },
        { budget: { ...budget, food: 0, exercise: 0 } },
        { budget, macroCoverage: { protein: { value: 85 }, carbs: { value: 192 }, fat: { value: 47 } } },
        { date: '2026-12-25', budget: { ...budget, complete: true, declared: 'done' } },
        { date: '2026-12-24', budget: { ...budget, food: 0, exercise: 433, zone: 'incomplete', complete: false } },
        { date: '2026-12-21', budget: { ...budget, food: 1098, exercise: 0, zone: 'incomplete', complete: false } },
        { date: '2026-12-23', budget: { ...budget, food: 2890, exercise: 306, zone: 'past-even', complete: true } },
      ]) {
        const date = state.date ?? today;
        const html = renderToStaticMarkup(h(MantineProvider, null,
          h('div', { className: 'health-date-row' },
            h(DateStepper, { date, max: today }),
            !state.loading && h(DayClosePill, { date, dayStatus: { today, minCalories: 1200 },
              items: [{ calories: state.budget.food }] })),
          h(EquationStrip, { today, date, ...state })));
        await page.setContent(`<style>
          *{box-sizing:border-box}body{font:16px/1.55 Arial;margin:0 16px;--ds-control-height:36px;--ds-control-touch-target:44px}
          ${stepperCss}${css}${workflow}
        </style><div class="health-today health-dashboard-grid">${html}</div><input>`);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        tops.push((await page.locator('input').boundingBox()).y);
        rulers.push((await page.locator('.health-budget__track, .health-budget__placeholder span:last-child').boundingBox()).y);
        summaries.push((await page.locator('summary').boundingBox()).y);
        await page.locator('details').evaluate(el => { el.open = true; });
        expanded.push((await page.locator('input').boundingBox()).y);
      }
      for (const [slot, positions] of Object.entries({ rulers, summaries, tops, expanded })) {
        expect.soft(Math.max(...positions) - Math.min(...positions), slot + ' ' + positions.join(', ')).toBeLessThanOrEqual(1);
      }
    } finally { await page.close(); }
  });
}
