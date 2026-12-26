import { MantineProvider } from '@mantine/core';
import { it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { DailyBalanceChart } from './DailyBalanceChart.jsx';

const day = { date: '2026-12-21', food: 1450, exercise: 300, maintenance: 2000,
  range: { floor: 1200, top: 1600 }, complete: true, zone: 'in-range' };

it('exposes a signed value and opens the corresponding log', () => {
  const onSelect = vi.fn();
  render(<MantineProvider><DailyBalanceChart days={[day]} today="2026-12-26" onSelect={onSelect} /></MantineProvider>);
  const entry = screen.getByRole('button', { name: /2026-12-21.*850 kcal deficit/i });
  expect(entry.textContent).toContain('−850');
  fireEvent.click(entry);
  expect(onSelect).toHaveBeenCalledWith('2026-12-21');
});

it('distinguishes holes, open days and zero in the dated breakdown', () => {
  const days = [day, { date: '2026-12-22', error: 'missing' },
    { ...day, date: '2026-12-23', food: 2725 }, { ...day, date: '2026-12-24', food: 2300 },
    { ...day, date: '2026-12-25', complete: false }, { ...day, date: '2026-12-26' }];
  render(<MantineProvider><DailyBalanceChart days={days} today="2026-12-26" /></MantineProvider>);
  expect(screen.getByRole('button', { name: /12-22.*unavailable/i })).toBeVisible();
  expect(screen.getByRole('button', { name: /12-23.*425 kcal surplus/i })).toHaveTextContent('+425');
  expect(screen.getByRole('button', { name: /12-24.*balanced/i })).toHaveTextContent('0');
  expect(screen.getByRole('button', { name: /12-26.*in progress/i })).toHaveTextContent('In progress');
});

it('matches diary tones on day controls and names the meaning without color', () => {
  const cases = [
    [day, 'green', /within goal/i],
    [{ ...day, food: 2100 }, 'yellow', /over goal/i],
    [{ ...day, food: 2400 }, 'red', /surplus/i],
    [{ ...day, food: 2300 }, 'neutral', /balanced/i],
    [{ ...day, food: 1000 }, 'blue', /confirmed below floor/i],
    [{ ...day, food: 0, declared: 'fasting' }, 'blue', /fasted/i],
    [{ ...day, complete: false }, 'blue', /incomplete/i],
    [{ error: 'NO_WEIGHT_DATA' }, 'neutral', /no weight/i],
  ];
  const days = cases.map(([row], i) => ({ ...row, date: '2026-12-' + (10 + i) }));
  render(<MantineProvider><DailyBalanceChart days={days} today="2026-12-26" /></MantineProvider>);
  const buttons = screen.getAllByRole('button', { name: /^2026-/ });
  fireEvent.click(screen.getByText('Later days'));
  buttons.push(screen.getByRole('button', { name: /2026-12-17/ }));
  cases.forEach(([, tone, name], i) => {
    expect(buttons[i]).toHaveAttribute('data-tone', tone);
    expect(buttons[i]).toHaveAccessibleName(name);
    if (['green', 'yellow', 'blue'].includes(tone)) expect(buttons[i]).toHaveTextContent(name);
  });
});

it('pages through gaps and a leap day in the selected interval', () => {
  render(<MantineProvider><DailyBalanceChart period={{ from: '2024-02-22', to: '2024-02-29' }}
    today="2026-12-26" /></MantineProvider>);
  fireEvent.click(screen.getByText('Later days'));
  expect(screen.getByRole('button', { name: /2024-02-29.*Unavailable/ })).toBeVisible();
});
