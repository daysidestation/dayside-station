import { beforeAll, afterAll, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { render } from '@testing-library/react';
import { ActionIcon, Button, NumberInput, Select, TextInput } from '@mantine/core';
import { chromium } from 'playwright-core';
import * as sass from 'sass';
import { MealAddRow } from '../today/MealAddRow.jsx';
import { DayClosePill } from '../today/DayClosePill.jsx';
import { CoachChat } from '../CoachChat/index.jsx';
import { AppThemeProvider, DateStepper } from '@/lib/ui';
import { DayInputBar } from '../today/DayInputBar.jsx';
import { WeekStrip } from '../today/WeekStrip.jsx';
import { initialHistory } from './historyState.js';
import { HistoryExplorer } from './HistoryExplorer.jsx';
import { DashboardGrid } from '../dashboard/DashboardGrid.jsx';
import { defaultLayout } from '../dashboard/defaultLayout.js';

vi.mock('@/lib/api.mjs', () => ({ DaysideAPI: vi.fn(async () => ({ items: [] })) }));

const require = createRequire(new URL('../../../../../frontend/package.json', import.meta.url));
const css = readFileSync(require.resolve('@mantine/core/styles.css'), 'utf8') +
  [
    '../../../../../__capabilities/agent-runtime/browser/chat/AgentChatSurface.scss',
    '../../../../../frontend/src/lib/ui/ds.scss', '../health.scss', '../today/mealWorkflow.scss', './history.scss',
    '../../../../../frontend/src/lib/ui/dashboard/dashboard.scss', '../dashboard/dashboard.scss',
  ]
    .map(path => sass.compile(fileURLToPath(new URL(path, import.meta.url))).css).join('');
const today = '2026-12-26';
let browser;
beforeAll(async () => { browser = await chromium.launch(); });
afterAll(async () => { await browser?.close(); }, 60000);

for (const scheme of ['light', 'dark']) {
  it.each([390, 1280])('matches ' + scheme + ' controls at %ipx', async width => {
    const { container, unmount } = render(<AppThemeProvider pack="health" className="health-theme" forceColorScheme={scheme}>
      <DashboardGrid owner="alice" tab={defaultLayout.tabs[0]} renderTile={() => null} />
      <WeekStrip date="2026-12-21" today={today} enabled={false} />
      <div className="health-date-row"><DateStepper date={today} max={today} /><DayClosePill date={today} dayStatus={{ today }} /></div>
      <MealAddRow bucket="morning" label="Breakfast" date={today} onVoiceCapture={() => {}} />
      <div className="health-coach"><CoachChat /></div>
      <DayInputBar date={today} today={today} entries={[{ uuid: 'egg', date: today, name: 'Egg' }]} />
      <HistoryExplorer days={[{ date: today }]} weights={[]} today={today} state={{ ...initialHistory, compare: { from: today, to: today } }} />
      <form className="ds-control-row">
        <TextInput label="Unit" /><NumberInput label="Value" hideControls />
        <Select size="xs" label="Filter" data={['Any']} />
        <Button>Save</Button><Button variant="default">Default</Button><Button color="red">Delete</Button>
        <ActionIcon variant="filled" aria-label="Add">+</ActionIcon>
      </form>
    </AppThemeProvider>);
    const markup = container.innerHTML;
    unmount();
    const page = await browser.newPage({ viewport: { width, height: 844 }, hasTouch: width === 390 });
    try {
      await page.setContent(`<html data-mantine-color-scheme="${scheme}"><style>${css}</style>${markup}</html>`);
      await page.locator('details').evaluateAll(list => list.forEach(el => { el.open = true; }));
      const summary = page.getByRole('button', { name: 'Expand body composition' });
      expect((await summary.boundingBox()).height).toBeGreaterThanOrEqual(44);
      const days = page.locator('.health-weekstrip__cell');
      expect(await days.count()).toBe(7);
      for (const day of await days.all()) expect((await day.boundingBox()).height).toBeGreaterThanOrEqual(48);
      await page.keyboard.press('Tab');
      expect(await summary.evaluate(node => node.matches(':focus-visible') &&
        getComputedStyle(node).outlineStyle !== 'none')).toBe(true);
      for (const row of [
        '.health-suggest__field', '.coach-chat__composer', '.health-date-row', '.health-day-input__row',
        '.health-weekstrip__nav', '.history-explorer form', 'form.ds-control-row',
      ]) {
        const controls = page.locator(row).locator('input:visible, textarea:visible, [contenteditable=true]:visible, button:visible');
        const [input, ...buttons] = await controls.evaluateAll(list => list.map(el => el.getBoundingClientRect().toJSON()));
        expect(buttons.length, row).toBeGreaterThan(0);
        const weekNav = row === '.health-weekstrip__nav';
        expect(input.height, row).toBe(width === 390 || weekNav ? 44 : 36);
        if (weekNav) {
          for (const target of [input, ...buttons]) {
            expect(target.height, row).toBeGreaterThanOrEqual(44);
            expect(target.width, row).toBeGreaterThanOrEqual(44);
          }
        }
        for (const button of buttons) expect(Math.abs(input.height - button.height), row).toBeLessThanOrEqual(1);
      }
      // Read the actual browser colors, including Mantine's filled and disabled states.
      const ratios = await page.locator('form.ds-control-row button, .health-day-input__send, .history-context [data-active=true]').evaluateAll(nodes => {
        const luminance = rgb => rgb.match(/\d+/g).slice(0, 3).map(n => n / 255)
          .map(c => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4)
          .reduce((sum, c, i) => sum + c * [.2126, .7152, .0722][i], 0);
        return nodes.map(node => {
          const { color, backgroundColor } = getComputedStyle(node);
          const selection = node.dataset.active === 'true';
          const backdrop = selection ? getComputedStyle(node.parentElement).backgroundColor : color;
          const [a, b] = [backdrop, backgroundColor].map(luminance).sort((x, y) => y - x);
          return [selection ? 'Archive selection' : node.textContent, (a + .05) / (b + .05), selection ? 3 : 4.5];
        });
      });
      expect(ratios.some(([name]) => name === 'Archive selection')).toBe(true);
      for (const [name, ratio, minimum] of ratios) expect(ratio, name).toBeGreaterThanOrEqual(minimum);
      const composer = page.locator('.coach-chat__input');
      await composer.fill('A long question about my meal '.repeat(14));
      expect((await composer.boundingBox()).height).toBeGreaterThan(width === 390 ? 44 : 36);
    } finally { await page.close(); }
  });
}
