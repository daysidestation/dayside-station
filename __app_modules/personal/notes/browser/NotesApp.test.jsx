import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DaysideAPI } from '@/lib/api.mjs';
import NotesApp from './NotesApp.jsx';

vi.mock('@/lib/api.mjs', () => ({ DaysideAPI: vi.fn() }));
vi.mock('@/modules/Auth/LoginScreen.jsx', () => ({ default: () => <div>Sign-in form</div> }));
const logs = vi.hoisted(() => ({ info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() }));
vi.mock('@/lib/logging/Logger.js', () => ({ default: () => ({ child: () => logs }) }));
const httpError = (status, body) => Object.assign(new Error(`HTTP ${status}: x`), { status, ...(body ? { body } : {}) });

it('retains a failed Markdown draft and renders the note after retry', async () => {
  let saveAttempts = 0;
  DaysideAPI.mockImplementation(async (path, data, method) => {
    if (path.endsWith('/notebooks')) return { notebooks: [{ id: 'folder', title: 'Home' }] };
    if (method === 'POST') {
      if (++saveAttempts === 1) throw new Error('Joplin is unavailable');
      return { id: 'new', ...data };
    }
    return { notes: [] };
  });
  render(<MemoryRouter><NotesApp /></MemoryRouter>);

  await screen.findByText('No notes yet');
  fireEvent.click(screen.getByRole('button', { name: 'New note' }));
  fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'My note' } });
  fireEvent.change(screen.getByLabelText('Markdown'), { target: { value: '**Saved Markdown**' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Joplin is unavailable');
  expect(screen.getByLabelText('Markdown')).toHaveValue('**Saved Markdown**');

  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(await screen.findByRole('heading', { name: 'My note' })).toBeVisible();
  expect(screen.getByText('Saved Markdown').tagName).toBe('STRONG');
});

function CaptureLocation() {
  return <output aria-label="Current query">{useLocation().search}</output>;
}

it('seeds one Inbox draft from the URL after an authorized retry and saves only on demand', async () => {
  DaysideAPI.mockClear();
  let notebookReads = 0;
  DaysideAPI.mockImplementation(async (path, data, method) => {
    if (path.endsWith('/notebooks')) {
      if (++notebookReads === 1) throw new Error('Offline');
      return { notebooks: [{ id: 'home', title: 'Home' }, { id: 'inbox', title: 'Inbox' }] };
    }
    if (method === 'POST') return { ...data, id: 'saved' };
    return { notes: [] };
  });
  render(<MemoryRouter initialEntries={['/notes?new=%20A%2BB%20%26%20caf%C3%A9%0Ahttps%3A%2F%2Fexample.org%20&view=all']}>
    <NotesApp /><CaptureLocation />
  </MemoryRouter>);

  expect(await screen.findByText('Reconnecting…')).toBeVisible();
  expect(screen.getByLabelText('Current query')).toHaveTextContent('new=');
  expect(await screen.findByLabelText('Title', {}, { timeout: 4000 })).toHaveValue('A+B & café');
  expect(screen.getByLabelText('Markdown').value).toBe(' A+B & café\nhttps://example.org ');
  expect(screen.getByLabelText('Notebook')).toHaveValue('inbox');
  expect(screen.getByLabelText('Current query')).toHaveTextContent(/^\?view=all$/);
  expect(DaysideAPI.mock.calls.filter(([, , method]) => method === 'POST')).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(await screen.findByRole('heading', { name: 'A+B & café' })).toBeVisible();
  expect(DaysideAPI.mock.calls.filter(([, , method]) => method === 'POST')).toHaveLength(1);
});

it.each([[[]], [[{ id: 'a', title: 'Inbox' }, { id: 'b', title: 'Inbox' }]]])(
  'requires a notebook choice for a URL capture without a unique Inbox (%j)',
  async notebooks => {
    DaysideAPI.mockClear();
    DaysideAPI.mockImplementation(async path => path.endsWith('/notebooks')
      ? { notebooks } : { notes: [] });
    render(<MemoryRouter initialEntries={['/notes?new=https%3A%2F%2Fexample.org']}>
      <NotesApp />
    </MemoryRouter>);
    expect(await screen.findByLabelText('Markdown')).toHaveValue('https://example.org');
    expect(screen.getByLabelText('Notebook')).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(DaysideAPI.mock.calls.every(([path]) => path.startsWith('/api/v1/notes'))).toBe(true);
  },
);

it.each(['/notes', '/notes?new=%20%09'])('leaves the editor closed for %s', async path => {
  DaysideAPI.mockImplementation(async url => url.endsWith('/notebooks')
    ? { notebooks: [{ id: 'inbox', title: 'Inbox' }] } : { notes: [] });
  render(<MemoryRouter initialEntries={[path]}><NotesApp /></MemoryRouter>);
  await screen.findByText('No notes yet');
  expect(screen.queryByLabelText('Markdown')).toBeNull();
});

it.each(['https://example.org/article', 'file:///article', undefined])(
  'opens a matching clip from search and shows only web sources (%s)',
  async sourceUrl => {
    const clip = { id: 'clip', title: 'A clipped article', body: 'A **distinctive phrase**.', source_url: sourceUrl };
    DaysideAPI.mockImplementation(async path => {
      if (path.endsWith('/notebooks')) return { notebooks: [] };
      if (path.endsWith('/clip')) return clip;
      return { notes: path.endsWith('?q=distinctive') ? [clip] : [] };
    });
    render(<MemoryRouter><NotesApp /></MemoryRouter>);
    await screen.findByText('No notes yet');
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'distinctive' } });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    fireEvent.click(await screen.findByRole('button', { name: clip.title }));
    expect(await screen.findByText('distinctive phrase')).toBeVisible();
    if (sourceUrl?.startsWith('https:')) {
      expect(screen.getByRole('link', { name: 'Source' })).toHaveAttribute('href', sourceUrl);
    } else {
      expect(screen.queryByRole('link', { name: 'Source' })).toBeNull();
    }
  },
);

describe('load failures never show a raw error', () => {
  beforeEach(() => { vi.useFakeTimers({ shouldAdvanceTime: true }); DaysideAPI.mockReset(); Object.values(logs).forEach(f => f.mockClear()); });
  afterEach(() => vi.useRealTimers());
  const mount = () => render(<MemoryRouter><NotesApp /></MemoryRouter>);
  const noHttp = () => expect(document.body.textContent).not.toMatch(/HTTP|failed to load/);

  it('503 not configured shows a calm setup state', async () => {
    DaysideAPI.mockRejectedValue(httpError(503, { missing: ['data_api_url', 'data_api_token'] }));
    mount();
    expect(await screen.findByText("Notes isn't connected yet")).toBeVisible();
    expect(screen.getByText(/Joplin address/)).toBeVisible();
    noHttp();
  });

  it('401 asks to sign in with the sign-in form', async () => {
    DaysideAPI.mockRejectedValue(httpError(401));
    mount();
    expect(await screen.findByText('Sign in to open Notes')).toBeVisible();
    expect(screen.getByText('Sign-in form')).toBeVisible();
    noHttp();
  });

  it('503 without a missing list reconnects and recovers on its own', async () => {
    let n = 0;
    DaysideAPI.mockImplementation(async path => {
      if (path.endsWith('/notebooks')) return { notebooks: [{ id: 'f', title: 'Home' }] };
      if (++n === 1) throw httpError(503);
      return { notes: [{ id: 'a', title: 'Kept', updated_time: 1, parent_id: 'f' }] };
    });
    mount();
    expect(await screen.findByText('Reconnecting…')).toBeVisible();
    noHttp();
    expect(logs.warn).toHaveBeenCalledWith('notes.load.failed', { status: 503, attempt: 1 });
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(await screen.findByText('Kept')).toBeVisible();
    expect(logs.info).toHaveBeenCalledWith('notes.load.recovered', { attempts: 1 });
  });

  it('keeps showing earlier notes while reconnecting', async () => {
    let fail = false;
    DaysideAPI.mockImplementation(async (path, d, method) => {
      if (path.endsWith('/notebooks')) return { notebooks: [{ id: 'f', title: 'Home' }] };
      if (fail) throw httpError(502);
      return { notes: [{ id: 'a', title: 'Kept', updated_time: 1, parent_id: 'f' }] };
    });
    mount();
    await screen.findByText('Kept');
    fail = true;
    fireEvent.change(screen.getByLabelText('Search notes'), { target: { value: 'x' } });
    fireEvent.submit(screen.getByLabelText('Search notes').closest('form'));
    expect(await screen.findByText('Reconnecting…')).toBeVisible();
    expect(screen.getByText('Kept')).toBeVisible();
    noHttp();
  });

  it('backs off 2, 4, 8 then 30 seconds', async () => {
    DaysideAPI.mockRejectedValue(new TypeError('Failed to fetch'));
    mount();
    await screen.findByText('Reconnecting…');
    const calls = () => DaysideAPI.mock.calls.filter(([p]) => !p.endsWith('/notebooks')).length;
    expect(calls()).toBe(1);
    for (const [ms, total] of [[2000, 2], [4000, 3], [8000, 4], [30000, 5], [30000, 6]]) {
      await act(async () => { await vi.advanceTimersByTimeAsync(ms - 1000); });
      expect(calls()).toBe(total - 1);
      await act(async () => { await vi.advanceTimersByTimeAsync(1100); });
      expect(calls()).toBe(total);
    }
  });

  it('an empty connected notebook list invites a first note', async () => {
    DaysideAPI.mockImplementation(async path => path.endsWith('/notebooks') ? { notebooks: [] } : { notes: [] });
    mount();
    expect(await screen.findByText('No notes yet')).toBeVisible();
    expect(screen.getByRole('button', { name: 'New note' })).toBeVisible();
    noHttp();
  });
});

it.each(['Read Later', 'Journal'])('opens a private %s draft without adding a query or posting', async collection => {
  DaysideAPI.mockClear();
  DaysideAPI.mockImplementation(async path => path.endsWith('/notebooks')
    ? { notebooks: [{ id: 'inbox', title: 'Inbox' }, { id: 'chosen', title: collection }] }
    : { notes: [] });
  render(<MemoryRouter initialEntries={['/share']}>
    <NotesApp capture={{ text: 'A thought', collection }} /><CaptureLocation />
  </MemoryRouter>);
  expect(await screen.findByLabelText('Markdown')).toHaveValue('A thought');
  expect(screen.getByLabelText('Notebook')).toHaveValue('chosen');
  expect(screen.getByLabelText('Current query').textContent).not.toContain('thought');
  expect(DaysideAPI.mock.calls.some(([, , method]) => method === 'POST')).toBe(false);
});
