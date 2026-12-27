import { useReducer } from 'react';
import { expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { HistoryPlot } from './HistoryPlot.jsx';
import { HistoryExplorer } from './HistoryExplorer.jsx';
import { historyReducer, initialHistory } from './historyState.js';

const day = (date, food, exercise = 0) => ({
  date, food, exercise, maintenance: 2000, range: { floor: 1200, top: 1600 },
  complete: true, declared: food === 0 ? 'fasting' : 'done',
});

function renderExplorer({ first = '2011-01-01', today = '2026-12-26' } = {}) {
  const open = vi.fn();
  const days = [day(first, 1600), day('2016-05-01', 1800), day('2026-12-20', 0),
    day('2026-12-22', 2300, 300), { ...day('2026-12-23', 800), complete: false, declared: null }, day('2026-12-24', 4450, 150)];
  const weights = [{ date: '2026-12-24', measurement: 180, avg: 181 },
    { date: '2026-12-25', measurement: null, avg: 180.5 }];
  function Harness() {
    const [state, dispatch] = useReducer(historyReducer, initialHistory);
    return <HistoryExplorer {...{ days, weights, today, state, dispatch }} onOpenDay={open} />;
  }
  render(<MantineProvider><Harness /></MantineProvider>);
  return open;
}

const click = name => fireEvent.click(screen.getByRole('button', { name }));
const selected = () => screen.getByLabelText('Selected period');
const compare = () => fireEvent.click(screen.getByRole('tab', { name: 'Compare' }));
const comparison = () => screen.getByLabelText('Comparison');
const enter = (name, value) => fireEvent.change(screen.getByLabelText(name), { target: { value } });

it('magnifies a period and returns with the same comparison', () => {
  renderExplorer();
  click('Inspect 2012');
  compare();
  click('Zoom in');
  expect(comparison().querySelector('[title]')?.title).toContain('2010-12-31 – 2011-12-31');
  expect(screen.getByRole('button', { name: 'Inspect February 2012' })).toBeInTheDocument();
  click('Wider');
  expect(selected().querySelector('[title]')?.title).toContain('2012-12-31');
  expect(comparison()).toHaveTextContent('2011');
});

it('clips Monday weeks to a leap month and opens a day exactly once', () => {
  const open = renderExplorer();
  click('Inspect 2012');
  click('Zoom in');
  click('Inspect February 2012');
  click('Zoom in');
  expect(selected().querySelector('[title]')?.title).toContain('2012-02-27 – 2012-02-29');
  click('Zoom in');
  const plot = screen.getByRole('slider');
  fireEvent.keyDown(plot, { key: 'ArrowLeft' });
  expect(selected().querySelector('[title]')?.title).toContain('2012-02-28');
  fireEvent.keyDown(plot, { key: 'Enter' });
  expect(open).toHaveBeenCalledExactlyOnceWith('2012-02-28');
  fireEvent.keyDown(plot, { key: 'Escape' });
  expect(selected().querySelector('[title]')?.title).toContain('2012-02-27 – 2012-02-29');
});

it('moves all four tracks together and distinguishes gaps, even days and fasting', () => {
  renderExplorer({ first: '2026-12-16' });
  const plot = screen.getByRole('slider');
  plot.getBoundingClientRect = () => ({ left: 10, width: 110 });
  fireEvent.mouseMove(plot, { clientX: 95 });
  expect(selected().querySelector('[title]').title).toBe('2026-12-24');
  for (const value of [ '180.0 lb', '181.0 lb', '+2300 kcal/day', '150 kcal/day', '1/1 usable']) {
    expect(selected()).toHaveTextContent(value);
  }
  fireEvent.mouseLeave(plot);
  click('Inspect 2026-12-25');
  expect(selected()).toHaveTextContent('No weigh-ins');
  expect(selected()).toHaveTextContent('0/1 usable');
  click('Inspect 2026-12-22');
  expect(selected()).toHaveTextContent('Even');
  click('Inspect 2026-12-20');
  expect(selected()).toHaveTextContent('Fasted');
  expect(selected()).toHaveTextContent('−2000 kcal/day');
});

it('compares custom dates without creating differences across missing sources', () => {
  renderExplorer();
  compare();
  enter('A from', '2026-12-20');
  enter('A to', '2026-12-24');
  enter('B from', '2016-01-01');
  enter('B to', '2016-12-31');
  click('Compare ranges');
  expect(selected()).toHaveTextContent('3/5');
  expect(comparison()).toHaveTextContent('1/366');
  expect(comparison().querySelector('tbody td:last-child')).toHaveTextContent('+300');
  click('Inspect 2026-12-25');
  expect(comparison()).toHaveTextContent('No comparable values');
});

it('clamps leap day and preserves the previous inclusive span across month boundaries', () => {
  renderExplorer({ today: '2024-02-29' });
  compare();
  click('Last year');
  expect(comparison().querySelector('[title]')?.title).toContain('2023-02-28');
  compare();
  enter('A from', '2024-02-01');
  enter('A to', '2024-02-29');
  click('Compare ranges');
  click('Previous period');
  expect(comparison().querySelector('[title]')?.title).toContain('2024-01-03 – 2024-01-31');
});

it('pans between neighboring weeks without replacing comparison or full archive focus', () => {
  renderExplorer();
  click('Inspect 2012');
  click('Zoom in');
  click('Inspect February 2012');
  click('Zoom in');
  compare();
  click('Previous');
  expect(selected().querySelector('[title]')?.title).toContain('2012-02-20 – 2012-02-26');
  expect(comparison().querySelector('[title]')?.title).toContain('2012-02-24 – 2012-02-26');
  click('Next');
  expect(selected().querySelector('[title]')?.title).toContain('2012-02-27 – 2012-02-29');
  click('Reset');
  expect(selected().querySelector('[title]')?.title).toContain('2026-12-26');
  expect(screen.queryByLabelText('Comparison')).toBeNull();
});

it('keeps a touch scrub in the chart and only opens a day on a fresh tap', () => {
  const open = renderExplorer({ first: '2026-12-16' });
  const plot = screen.getByRole('slider');
  plot.getBoundingClientRect = () => ({ left: 10, width: 110 });
  // The test DOM lacks a PointerEvent constructor.
  const touch = (type, clientX) => fireEvent(plot, Object.assign(
    new MouseEvent(type, { bubbles: true, clientX }), { pointerType: 'touch' },
  ));
  touch('pointerdown', 25);
  touch('pointermove', 95);
  touch('pointerup', 95);
  fireEvent.click(plot, { clientX: 95, detail: 1 });
  expect(open).not.toHaveBeenCalled();
  expect(selected().querySelector('[title]')?.title).toContain('2026-12-24');
  touch('pointerdown', 25);
  touch('pointerup', 25);
  fireEvent.click(plot, { clientX: 25, detail: 1 });
  expect(open).toHaveBeenCalledExactlyOnceWith('2026-12-17');
});

it('marks incomplete daily coverage blue without attributing usable calories', () => {
  renderExplorer({ first: '2026-12-16' });
  click('Inspect 2026-12-23');
  expect(selected()).toHaveTextContent('Incomplete');
  expect(selected()).toHaveTextContent('0/1 usable');
  const columns = screen.getByRole('slider').querySelectorAll('svg > g');
  expect(columns[7].querySelector('rect')).toHaveAttribute('fill', 'var(--ds-info)');
  expect(columns[1].querySelector('rect')).toHaveAttribute('fill', 'var(--ds-border)');
});

it('pans across a leap month boundary with both buttons and arrows', () => {
  renderExplorer();
  click('Inspect 2012');
  click('Zoom in');
  click('Inspect February 2012');
  click('Zoom in');
  click('Zoom in');
  compare();
  click('Last year');
  click('Next');
  expect(selected().querySelector('[title]')?.title).toContain('2012-03-01');
  fireEvent.keyDown(screen.getByRole('slider'), { key: 'ArrowLeft' });
  expect(selected().querySelector('[title]')?.title).toContain('2012-02-29');
  expect(comparison().querySelector('[title]')?.title).toContain('2011-02-28');
  click('Wider');
  expect(selected().querySelector('[title]')?.title).toContain('2012-02-27 – 2012-02-29');
});

it('aligns Enter and Open day with a custom selection outside the zoom window', () => {
  const open = renderExplorer();
  click('Inspect 2012');
  click('Zoom in');
  click('Inspect February 2012');
  click('Zoom in');
  compare();
  enter('A from', '2026-12-24');
  enter('A to', '2026-12-24');
  click('Compare ranges');
  expect(selected().querySelector('[title]')?.title).toContain('2026-12-24');
  const plot = screen.getByRole('slider');
  expect(plot).toHaveAttribute('aria-valuetext', '2026-12-24 to 2026-12-24');
  fireEvent.keyDown(plot, { key: 'Enter' });
  click('Open day');
  expect(open.mock.calls).toEqual([['2026-12-24'], ['2026-12-24']]);
});

it('gives a custom day inside a year an exact activation target', () => {
  const open = renderExplorer();
  compare();
  enter('A from', '2012-02-29');
  enter('A to', '2012-02-29');
  click('Compare ranges');
  const plot = screen.getByRole('slider');
  expect(plot).toHaveAttribute('aria-valuetext', '2012-02-29 to 2012-02-29');
  fireEvent.keyDown(plot, { key: 'Enter' });
  expect(open).toHaveBeenCalledExactlyOnceWith('2012-02-29');
});

it('allows zooming after setting A to the entire focus range', () => {
  renderExplorer();
  click('Inspect 2012');
  click('Zoom in');
  compare();
  enter('A from', '2012-01-01');
  enter('A to', '2012-12-31');
  click('Compare ranges');
  click('Zoom in');
  expect(screen.getByRole('slider')).toHaveAttribute('aria-valuemax', '12');
});

it('marks zero exercise on the baseline and draws a bar only for positive exercise', () => {
  const periods = [0, 1, 1000, null].map((exerciseMean, index) => {
    const date = '2026-12-0' + (index + 1);
    return { from: date, to: date, unit: 'day', span: 1, tones: {}, mean: null, exerciseMean };
  });
  render(<HistoryPlot periods={periods} selected={0} />);
  const columns = screen.getByRole('slider').querySelectorAll('svg > g');
  const bar = 'rect[fill="var(--ds-info)"]';
  expect(columns[0].querySelector('line[y1="232"][y2="232"]')).toBeTruthy();
  expect(columns[0].querySelector(bar)).toBeNull();
  expect(columns[1].querySelector(bar)).toHaveAttribute('height', '2');
  expect(columns[2].querySelector(bar)).toHaveAttribute('height', '42');
  expect(columns[3].querySelector('line, ' + bar)).toBeNull();
});

it('browses measured weight alone and distinguishes steady periods from missing days', () => {
  const weights = [{ date: '2012-01-01', measurement: 150 }, { date: '2012-02-01', measurement: 150 },
    { date: '2026-12-25', measurement: 160 }];
  function WeightHarness() {
    const [state, dispatch] = useReducer(historyReducer, initialHistory);
    return <HistoryExplorer weightOnly days={[]} weights={weights} today="2026-12-26"
      state={state} dispatch={dispatch} onOpenDay={vi.fn()} />;
  }
  render(<MantineProvider><WeightHarness /></MantineProvider>);
  fireEvent.click(screen.getByText('Browse periods'));
  const table = screen.getByRole('table', { name: 'Weight by period' });
  expect(table.querySelector('tbody tr[data-selected]')).toHaveTextContent('No weigh-ins');
  click('Inspect 2012');
  expect(selected()).toHaveTextContent('150.0 lb');
  expect(selected()).toHaveTextContent('0.0 lb');
  compare();
  expect(comparison()).toHaveTextContent('Average');
  expect(document.body.textContent).not.toMatch(/kcal|Food|Exercise|goal status|calorie/i);
});
