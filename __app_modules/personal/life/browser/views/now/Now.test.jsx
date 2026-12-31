import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { LifeFeatures } from '../../hooks/useLifeFeatures.js';
import { LifeUserContext } from '../../hooks/useLifeUser.js';
import { TriageSessionView } from './triage/TriageSessionView.jsx';
import { Now } from './Now.jsx';

const api = vi.fn();
vi.mock('@/lib/api.mjs', () => ({ DaysideAPI: (...args) => api(...args) }));
vi.mock('./FocusGoals.jsx', () => ({ FocusGoals: () => <h3>In focus</h3> }));
vi.mock('@/modules/Auth/LoginScreen.jsx', () => ({
  default: ({ onLogin }) => <button onClick={onLogin}>Sign in</button>,
}));

const summary = { enrolled: true, mode: 'live', mailbox: 'reconnect_needed', mailboxName: 'Mail' };
const email = { kind: 'email', step: 'unsure', cardId: 'e1', status: 'open',
  display: { title: 'New schedule', from: { name: 'Sam' } }, choices: [{ key: 'keep', label: 'Keep' }] };
const todo = { kind: 'todo', step: 'todo', cardId: 't1', status: 'open',
  display: { title: 'Pick up tickets', source: 'Errands', due: { date: '2026-11-10', at: null, recurring: false } },
  choices: [{ key: 'drop', label: 'Drop it' }] };
const session = { cards: [email, todo], steps: [{ id: 'unsure', count: 1 }, { id: 'todo', count: 1 }], total: 2 };

function open({ flags = ['triage'], pick, onCustomize, section } = {}) {
  const entry = pick ? { pathname: '/life/now/triage', state: { triage: pick } } : '/life/now';
  return render(<MantineProvider>
    <LifeFeatures.Provider value={{ enabled: id => flags.includes(id), home: '/life/now' }}>
      <LifeUserContext.Provider value={{ username: 'amy', displayName: 'Amy' }}>
        <MemoryRouter initialEntries={[entry]}>
          <Routes>
            <Route path="/life/now" element={<Now onCustomize={onCustomize} section={section} />} />
            <Route path="/life/now/triage" element={<TriageSessionView />} />
          </Routes>
        </MemoryRouter>
      </LifeUserContext.Provider>
    </LifeFeatures.Provider>
  </MantineProvider>);
}

beforeEach(() => api.mockReset());

describe('Now', () => {
  it('holds both lists during the initial read and keeps the queue after a failed refresh', async () => {
    const initial = Promise.withResolvers();
    api.mockResolvedValueOnce(summary).mockReturnValueOnce(initial.promise)
      .mockResolvedValueOnce({ passId: 'next' }).mockResolvedValueOnce({ ...summary, mode: 'dryRun' })
      .mockRejectedValueOnce(new Error('offline'));
    const { container } = open();
    expect(container.querySelectorAll('.ds-slot--loading .life-decision')).toHaveLength(6);
    expect(screen.getByRole('heading', { name: 'Triage' })).toBeVisible();
    initial.resolve(session);
    fireEvent.click(await screen.findByRole('button', { name: 'Run triage' }));
    expect(await screen.findByText('Couldn’t refresh triage.')).toBeVisible();
    expect(screen.getByText(email.display.title)).toBeVisible();
    expect(screen.getByText(todo.display.title)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Run triage' })).toHaveAccessibleDescription(/can archive email/);
    expect(screen.getByRole('button', { name: 'Run triage' })).toBeDisabled();
    expect(container.querySelector('.ds-slot--loading')).toBeNull();
  });

  it('drops previous decisions if a refresh loses access', async () => {
    api.mockResolvedValueOnce(summary).mockResolvedValueOnce(session)
      .mockResolvedValueOnce({ passId: 'next' }).mockResolvedValueOnce(summary)
      .mockRejectedValueOnce({ status: 403, body: { error: 'forbidden' } });
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Run triage' }));
    expect(await screen.findByText('Triage unavailable.')).toBeVisible();
    expect(screen.queryByText(email.display.title)).toBeNull();
    expect(screen.queryByText(todo.display.title)).toBeNull();
  });

  it.each([
    ['inbox', 'Inbox decisions', email, todo],
    ['todos', 'To-do decisions', todo, email],
  ])('shows every pending decision in %s and opens the selected card', async (section, title, item, other) => {
    const pending = Array.from({ length: 4 }, (_, i) => ({
      ...item, cardId: 'c' + i, display: { title: 'Decision ' + (i + 1) },
    }));
    const queue = { ...session, cards: [other, ...pending, { ...item, status: 'done' }] };
    api.mockResolvedValueOnce(summary).mockResolvedValueOnce(queue)
      .mockResolvedValueOnce(summary).mockResolvedValueOnce(queue);
    open({ section, flags: ['triage', 'focus', 'goals'] });
    expect(screen.getByRole('heading', { level: 2, name: title })).toBeVisible();
    expect(await screen.findByText('4 pending')).toBeVisible();
    expect(screen.getAllByRole('link')).toHaveLength(4);
    expect(screen.queryByText(other.display.title)).toBeNull();
    expect(screen.queryByText('In focus')).toBeNull();
    expect(screen.queryByText('Run triage')).toBeNull();
    expect(Boolean(screen.queryByText(/Reconnect Mail/))).toBe(section === 'inbox');
    fireEvent.click(screen.getByRole('link', { name: 'Decision 4' }));
    expect(await screen.findByRole('button', { name: new RegExp(item.choices[0].label) })).toBeVisible();
    expect(screen.getByText('Decision 4')).toBeVisible();
  });

  it('shows an empty inbox even when a to-do needs a decision', async () => {
    api.mockResolvedValueOnce(summary).mockResolvedValueOnce({ cards: [todo] });
    open({ section: 'inbox' });
    expect(await screen.findByText('No pending email decisions.')).toBeVisible();
    expect(screen.queryByText(todo.display.title)).toBeNull();
  });

  it('opens the focus list without fetching triage', () => {
    open({ section: 'focus', flags: ['triage', 'focus', 'goals'] });
    expect(screen.getByRole('heading', { level: 2, name: 'Today’s goals' })).toBeVisible();
    expect(screen.getByText('In focus')).toBeVisible();
    expect(api).not.toHaveBeenCalled();
  });

  it('shows pending decisions only and expands the list without running triage', async () => {
    const mail = [1, 2, 3, 4].map(i => ({ ...email, cardId: 'e' + i, display: { title: 'Email ' + i } }));
    api.mockResolvedValueOnce({ ...summary, mode: 'dryRun' }).mockResolvedValueOnce({
      cards: [...mail, todo, { ...email, cardId: 'preview', dryRunAction: 'archive' }, { kind: 'recap' }],
      total: 100, done: 93,
    });
    open({ flags: ['triage', 'focus', 'goals'] });
    const inbox = within(await screen.findByRole('region', { name: 'Inbox decisions' }));
    expect(inbox.getByText('4 pending')).toBeVisible();
    expect(inbox.queryByText('Email 4')).toBeNull();
    fireEvent.click(inbox.getByRole('button', { name: /Show all 4/ }));
    expect(inbox.getByRole('link', { name: /Email 4/ })).toBeVisible();
    expect(screen.queryByText('New schedule')).toBeNull();
    expect(screen.getByText('1 pending')).toBeVisible();
    const due = new Date(2026, 10, 10).toLocaleDateString(undefined, { dateStyle: 'medium' });
    expect(screen.getByRole('link', { name: /Pick up tickets/ })).toHaveTextContent('Due ' + due);
    expect(screen.getByText(/Reconnect Mail/)).toBeVisible();
    expect(screen.getByText('In focus')).toBeVisible();
    expect(api.mock.calls.map(([url]) => url)).toEqual(['api/v1/triage/summary?username=amy', 'api/v1/triage/session?username=amy']);
  });

  it('opens the selected live decision and keeps earlier decisions in the walk', async () => {
    api.mockResolvedValueOnce(summary).mockResolvedValueOnce(session)
      .mockResolvedValueOnce(summary).mockResolvedValueOnce({ ...session, cards: [email,
        { ...todo, display: { title: 'Collect the tickets' } }] })
      .mockResolvedValue({ outcome: 'applied' });
    open();
    const link = await screen.findByRole('link', { name: /Pick up tickets/ });
    expect(link).toHaveAttribute('href', '/life/now/triage');
    fireEvent.click(link);
    expect(await screen.findByText('Collect the tickets')).toBeVisible();
    expect(screen.getByText('2 left')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: /Drop it/ }));
    expect(await screen.findByText('New schedule')).toBeVisible();
    expect(api).toHaveBeenLastCalledWith('api/v1/triage/cards/t1/answer?username=amy', { choice: 'drop' }, 'POST', undefined);
    fireEvent.click(screen.getByRole('button', { name: /Keep/ }));
    expect(await screen.findByRole('link', { name: 'Back to Now' })).toHaveAttribute('href', '/life/now');
  });

  it('surfaces real answers needing resolution even on a dry-run preview and shows timed deadlines', async () => {
    const moment = new Date(2026, 10, 10, 17, 45);
    const item = { ...todo, status: 'applying', applying: true, dryRunAction: 'close',
      display: { ...todo.display, due: { date: null, at: +moment, recurring: false } } };
    const queue = { ...session, cards: [email, item] };
    const dry = { ...summary, mode: 'dryRun' };
    api.mockResolvedValueOnce(dry).mockResolvedValueOnce(queue).mockResolvedValueOnce(dry).mockResolvedValueOnce(queue);
    open();
    const link = await screen.findByRole('link', { name: /Check outcome/ });
    expect(link).toHaveTextContent('Due ' + moment.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }));
    fireEvent.click(link);
    expect(await screen.findByText('Did this go through?')).toBeVisible();
    expect(screen.queryByRole('button', { name: /Drop it/ })).toBeNull();
  });

  it.each([{ owner: 'ben', cardId: 't1' }, { owner: 'amy', cardId: 'gone' }])(
    'ignores a stale or foreign selection $owner/$cardId', async pick => {
      api.mockResolvedValueOnce(summary).mockResolvedValueOnce(session);
      open({ pick });
      expect(await screen.findByText('New schedule')).toBeVisible();
      if (pick.owner === 'amy') expect(screen.getByText(/no longer pending/)).toBeVisible();
      expect(api).toHaveBeenCalledTimes(2);
    });

  it('keeps the dry-run warning visible when a selected decision opens before the recap', async () => {
    api.mockResolvedValueOnce({ ...summary, mode: 'dryRun' }).mockResolvedValueOnce({
      ...session, cards: [{ cardId: 'recap', kind: 'recap' }, todo],
      steps: [{ id: 'recap', count: 1 }, { id: 'todo', count: 1 }],
    });
    open({ pick: { owner: 'amy', cardId: 't1' } });
    expect(await screen.findByText('Pick up tickets')).toBeVisible();
    expect(screen.getByText(/your taps are real/)).toBeVisible();
  });

  it.each([['dryRun', /Your decisions in triage still take effect/, 'Dry run complete.'],
    ['live', /archive email, save drafts and close/, 'Triage complete.']])(
    'explains %s before the owner runs triage and reloads the queue', async (mode, message, result) => {
      api.mockResolvedValueOnce({ ...summary, mode }).mockResolvedValueOnce({ cards: [] })
        .mockResolvedValueOnce({ passId: 'new' }).mockResolvedValueOnce({ ...summary, mode }).mockResolvedValueOnce(session);
      open();
      const run = await screen.findByRole('button', { name: 'Run triage' });
      expect(run).toHaveAccessibleDescription(message);
      expect(api).toHaveBeenCalledTimes(2);
      fireEvent.click(run);
      expect(run).toBeDisabled();
      expect(await screen.findByText(result)).toBeVisible();
      expect(screen.getByText('New schedule')).toBeVisible();
      expect(api).toHaveBeenNthCalledWith(3, 'api/v1/triage/run?username=amy', {}, 'POST', undefined);
    });

  it('offers a read-only refresh after a run error', async () => {
    api.mockResolvedValueOnce(summary).mockResolvedValueOnce(session).mockRejectedValueOnce(new Error('failed'))
      .mockResolvedValueOnce(summary).mockResolvedValueOnce({ cards: [] });
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Run triage' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Refresh queue' }));
    expect(await screen.findByText(/No pending decisions/)).toBeVisible();
    expect(api.mock.calls.filter(([, , method]) => method === 'POST')).toHaveLength(1);
  });

  it('distinguishes an existing run from a new completed pass', async () => {
    api.mockResolvedValueOnce(summary).mockResolvedValueOnce(session).mockResolvedValueOnce({ skipped: 'already_running' })
      .mockResolvedValueOnce(summary).mockResolvedValueOnce(session);
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Run triage' }));
    expect(await screen.findByText('Triage is already running.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Refresh queue' })).toBeVisible();
    expect(screen.queryByText('Triage complete.')).toBeNull();
  });

  it('hides pending decisions after a refused run requires a fresh login', async () => {
    api.mockResolvedValueOnce(summary).mockResolvedValueOnce(session)
      .mockRejectedValueOnce({ status: 401, body: { error: 'login_required' } });
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Run triage' }));
    expect(await screen.findByText('Sign in to answer triage cards.')).toBeVisible();
    expect(screen.queryByText('New schedule')).toBeNull();
    expect(screen.queryByText('Start triage')).toBeNull();
  });

  it('requires owner sign-in before showing cards, with retry after a failed read', async () => {
    api.mockResolvedValueOnce(summary).mockRejectedValueOnce({ status: 403, body: { error: 'session_user_mismatch' } })
      .mockRejectedValueOnce(new Error('failed')).mockResolvedValueOnce(summary).mockResolvedValueOnce(session);
    open();
    expect(await screen.findByText(/Sign in as Amy/)).toBeVisible();
    expect(screen.queryByText('Run triage')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('New schedule')).toBeVisible();
  });

  it('does not request a session for an unenrolled member', async () => {
    api.mockResolvedValueOnce({ enrolled: false });
    open();
    expect(await screen.findByText(/isn’t set up/)).toBeVisible();
    expect(api).toHaveBeenCalledTimes(1);
  });

  it('does not access disabled modules and offers customization when empty', () => {
    const onCustomize = vi.fn();
    open({ flags: ['focus'], onCustomize });
    fireEvent.click(screen.getByRole('button', { name: 'Customize Life' }));
    expect(onCustomize).toHaveBeenCalledOnce();
    expect(screen.queryByText('In focus')).toBeNull();
    expect(api).not.toHaveBeenCalled();
  });
});
