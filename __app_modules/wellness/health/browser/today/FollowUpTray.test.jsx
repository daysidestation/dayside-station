import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { FollowUpTray } from "./FollowUpTray.jsx";
import { resetApiResourceCache } from "../../../../../frontend/src/lib/hooks/useApiResource.js";

const api = vi.fn();
vi.mock("../../../../../frontend/src/lib/api.mjs", () => ({ DaysideAPI: (...args) => api(...args) }));

const question = { id: 'q1', version: 1, status: 'open', question: 'Which fish?', entryNames: {},
  choices: [{ id: '0', label: 'Cod', repair: { updates: [], createGroups: [] } }] };
let questions;
beforeEach(() => {
  resetApiResourceCache(); api.mockReset(); questions = [];
  api.mockImplementation(async () => ({ version: 1, questions }));
});
const mount = props => render(<MantineProvider><FollowUpTray {...props} /></MantineProvider>);

describe('FollowUpTray', () => {
  it('with nothing waiting: a quiet bell, no badge, and no words on the page', async () => {
    const { container } = mount({});
    await waitFor(() => expect(api).toHaveBeenCalled());
    expect(container.querySelector('.health-followups--empty')).toBeTruthy();
    expect(container.querySelector('.health-followups__badge')).toBeNull();
    expect(screen.getByRole('button', { name: 'No follow-ups' })).toBeTruthy();
  });

  it('offers retry after a cold read failure instead of claiming all caught up', async () => {
    let available = false;
    api.mockImplementation(async () => {
      if (!available) throw Object.assign(new Error('offline'), { status: 500 });
      return { version: 1, questions: [question] };
    });
    mount({});

    fireEvent.click(await screen.findByRole('button', { name: 'Follow-up questions unavailable' }));
    expect(await screen.findByText('Follow-up questions unavailable.')).toBeTruthy();
    expect(screen.queryByText('Nothing waiting. All caught up.')).toBeNull();

    available = true;
    fireEvent.click(screen.getByRole('menuitem', { name: 'Retry follow-up questions' }));
    expect(await screen.findByRole('button', { name: '1 follow-up question' })).toBeTruthy();
  });

  it('keeps the cleanup read failure visible in an open sheet after its last reading disappears', async () => {
    api.mockRejectedValue(Object.assign(new Error('offline'), { status: 500 }));
    const view = mount({ observations: [{ id: 'o1', kind: 'weight', value: 82, unit: 'g', status: 'open' }] });

    fireEvent.click(await screen.findByRole('button', { name: '1 scale reading · Follow-up questions unavailable' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: '1 scale reading to match' }));
    expect(await screen.findByRole('dialog', { name: 'Follow-ups' })).toBeTruthy();

    view.rerender(<MantineProvider><FollowUpTray observations={[]} /></MantineProvider>);

    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
    expect(screen.queryByText('All caught up.')).toBeNull();
  });

  it('renders into the header slot it is given, not into the page', async () => {
    const slot = document.createElement('span');
    document.body.appendChild(slot);
    const { container } = mount({ target: slot });
    await waitFor(() => expect(api).toHaveBeenCalled());
    expect(slot.querySelector('.health-followups')).toBeTruthy();
    expect(container.querySelector('.health-followups')).toBeNull();
    slot.remove();
  });

  it('counts questions and scale readings on a red badge; the questions are NOT on the page', async () => {
    questions = [question, { ...question, id: 'q2' }];
    const { container } = mount({ observations: [{ id: 'o1', kind: 'weight', value: 82, unit: 'g', status: 'open' }] });
    expect(await screen.findByRole('button', { name: '2 follow-up questions · 1 scale reading' })).toBeTruthy();
    expect(container.querySelector('.health-followups__badge').textContent).toBe('3');
    expect(screen.queryByText('Which fish?')).toBeNull();
  });

  it('the bell drops down what is waiting; picking a question opens the deck ON that question', async () => {
    questions = [question, { ...question, id: 'q2', question: 'Which bread?' }];
    mount({});
    fireEvent.click(await screen.findByRole('button', { name: '2 follow-up questions' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /Which bread\?/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Follow-ups' });
    expect(dialog.textContent).toContain('Which bread?');
    expect(dialog.textContent).toContain('2 of 2');
    expect(dialog.textContent).not.toContain('Which fish?');
  });

  it('keeps the "entry changed" message after a stale answer to the LAST question', async () => {
    questions = [question];
    api.mockImplementation(async (path, body, method) => {
      if (method === 'POST') { questions = []; return { status: 'stale', outcome: { message: 'The entry changed. Please review it manually.' } }; }
      return { version: 1, questions };
    });
    mount({});
    fireEvent.click(await screen.findByRole('button', { name: '1 follow-up question' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /Which fish\?/ }));
    fireEvent.click(await screen.findByRole('button', { name: /Cod/ }));
    expect(await screen.findByText('The entry changed. Please review it manually.')).toBeTruthy();
    await waitFor(() => expect(document.querySelector('.health-followups__button')?.getAttribute('aria-label')).toBe('A follow-up needs a look'));
  });

  it('has one persistent live region carrying the summary', async () => {
    const { container } = mount({});
    await waitFor(() => expect(api).toHaveBeenCalled());
    expect(container.querySelector('.health-followups [aria-live="polite"]').textContent).toBe('No follow-ups');
  });

  it('polls the cleanup endpoint once, shared with the questions it renders', async () => {
    questions = [question];
    mount({});
    await screen.findByRole('button', { name: '1 follow-up question' });
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(api.mock.calls.filter(([path]) => String(path).endsWith('nutrition/cleanup'))).toHaveLength(1);
  });
});

describe('FollowUpTray scale matching', () => {
  const date = '2026-12-24';
  const observations = [
    { id: 'density', kind: 'density', value: 5, date, at: date + ' 17:43:00', status: 'open' },
    { id: 'bowl', kind: 'container', value: 'bowl', date, at: date + ' 17:43:30', status: 'open' },
  ];
  const entries = [
    { uuid: 'group', kind: 'group', name: 'Dinner plate' },
    { uuid: 'soup', name: 'Soup', mealTime: 'evening', grams: 243, calories: 405 },
    { uuid: 'not-saved', name: 'No', status: 'pending' },
    { uuid: 'other-day', name: 'Wrong date', date: '2026-12-23' },
  ];
  const start = async props => {
    const view = mount({ date, observations, entries, ...props });
    fireEvent.click(await screen.findByRole('button', { name: '2 scale readings' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /2 scale readings to match/ }));
    expect(await screen.findByText('Thu, Dec 24, 2026')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: /Match to food · Density level 5/ }));
    return view;
  };

  it('attaches a placement to one logged food, refreshes both resources and reports the result', async () => {
    const onChanged = vi.fn(), onObservationsChanged = vi.fn();
    const view = await start({ onChanged, onObservationsChanged });
    const picker = screen.getByRole('combobox', { name: 'Food to match' });
    expect([...picker.options].map(option => option.text)).toEqual(['Choose a logged food', 'Dinner · Soup · 243 g · 405 kcal']);
    const attach = screen.getByRole('button', { name: 'Attach' });
    expect(attach).toBeDisabled();
    fireEvent.change(picker, { target: { value: 'soup' } });
    api.mockResolvedValueOnce({ moved: ['density', 'bowl'], recomputed: null });
    fireEvent.click(attach);
    expect(await screen.findByText('2 readings attached to Soup. No nutrition changes')).toBeVisible();
    expect(api).toHaveBeenCalledWith('api/v1/health/nutrition/observations/density/pair', { entryUuid: 'soup' }, 'POST');
    expect(screen.queryByRole('button', { name: /^Dismiss / })).toBeNull();
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(onObservationsChanged).toHaveBeenCalledTimes(1);
    view.rerender(<MantineProvider><FollowUpTray date={date} observations={[]} /></MantineProvider>);
    expect(screen.getByText('2 readings attached to Soup. No nutrition changes')).toBeVisible();
  });

  it('keeps the intended target when a match fails and lets the user cancel', async () => {
    const onChanged = vi.fn();
    await start({ onChanged });
    const picker = screen.getByRole('combobox', { name: 'Food to match' });
    fireEvent.change(picker, { target: { value: 'soup' } });
    api.mockRejectedValueOnce(new Error('Reading already in use'));
    fireEvent.click(screen.getByRole('button', { name: 'Attach' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Reading already in use');
    expect(picker.value).toBe('soup');
    expect(onChanged).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /Cancel matching/ }));
    expect(screen.queryByRole('combobox')).toBeNull();
  });

  it('explains how to match if there are no logged foods, and never offers foods from another day', async () => {
    const view = await start({ entries: [] });
    expect(screen.getByText(/Log a food for Thu, Dec 24, 2026/)).toBeVisible();
    view.rerender(<MantineProvider><FollowUpTray date="2026-12-25" entries={entries} observations={observations} /></MantineProvider>);
    fireEvent.click(screen.getByRole('button', { name: /Match to food · Container/ }));
    expect(screen.getByText(/Open the food log for Thu, Dec 24, 2026/)).toBeVisible();
    expect(screen.queryByRole('combobox')).toBeNull();
  });
});
