import { MantineProvider } from '@mantine/core';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DaysideAPI } from '@/lib/api.mjs';
import { notifySessionChange } from '@/lib/auth.js';
import NotesApp from './NotesApp.jsx';

vi.mock('@/lib/api.mjs', () => ({ DaysideAPI: vi.fn(), daysideApiResponse: vi.fn() }));
vi.mock('@/modules/Auth/LoginScreen.jsx', () => ({ default: () => <div>Sign-in form</div> }));
const logs = vi.hoisted(() => ({ info: vi.fn(), warn: vi.fn(), debug: vi.fn(), error: vi.fn() }));
vi.mock('@/lib/logging/Logger.js', () => ({ default: () => ({ child: () => logs }) }));
const httpError = (status, body) => Object.assign(new Error(`HTTP ${status}: x`), { status, ...(body ? { body } : {}) });

it('retains a failed Markdown draft and renders the note after retry', async () => {
  let saveAttempts = 0;
  DaysideAPI.mockImplementation(async (path, data, method) => {
    if (path.endsWith('/notebooks')) return { notebooks: [{ id: 'folder', title: 'Home' }] };
    if (method === 'POST') {
      if (++saveAttempts === 1) throw new Error('The notes service is unavailable');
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
  expect(await screen.findByRole('alert')).toHaveTextContent('The notes service is unavailable');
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
    const clip = { id: 'clip', title: 'A clipped article', body: 'A **distinctive phrase**.', sourceUrl: sourceUrl };
    DaysideAPI.mockImplementation(async path => {
      if (path.endsWith('/notebooks')) return { notebooks: [{ id: 'home', title: 'Home' }] };
      if (path.endsWith('/clip')) return clip;
      return { notes: path.endsWith('?q=distinctive') ? [clip] : [] };
    });
    render(<MemoryRouter><NotesApp /></MemoryRouter>);
    await screen.findByText('No notes yet');
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'distinctive' } });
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
    expect(screen.getByText(/notes service address/)).toBeVisible();
    noHttp();
  });

  it('401 asks to sign in with the sign-in form', async () => {
    DaysideAPI.mockRejectedValue(httpError(401));
    mount();
    expect(await screen.findByText('Sign in to open Notes')).toBeVisible();
    expect(screen.getByText('Sign-in form')).toBeVisible();
    noHttp();
  });

  it('in the phone app a 401 shows no form: a refused note stays as typed, and Save sends it again', async () => {
    window.dayside = { deviceId: 'phone' };
    try {
      let signedIn = false;
      DaysideAPI.mockImplementation(async (path, data, method) => {
        if (method === 'POST') { if (!signedIn) throw httpError(401); return { id: 'new', ...data }; }
        if (path.endsWith('/notebooks')) return { notebooks: [{ id: 'folder', title: 'Home' }] };
        return { notes: [] };
      });
      mount();
      await screen.findByText('No notes yet');
      fireEvent.click(screen.getByRole('button', { name: 'New note' }));
      fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'My note' } });
      fireEvent.change(screen.getByLabelText('Markdown'), { target: { value: 'Typed' } });
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      expect(await screen.findByRole('alert')).toHaveTextContent('This phone isn’t signed in yet. Try again.');
      expect(screen.getByLabelText('Markdown')).toHaveValue('Typed');
      signedIn = true;
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      expect(await screen.findByRole('heading', { name: 'My note' })).toBeVisible();
      expect(screen.queryByText('Sign-in form')).toBeNull();
    } finally { delete window.dayside; }
  });

  it('in the phone app a refused list keeps the page and reads again once the phone is signed in', async () => {
    window.dayside = { deviceId: 'phone' };
    try {
      DaysideAPI.mockRejectedValue(httpError(401));
      mount();
      expect(await screen.findByText('Reconnecting…')).toBeVisible();
      expect(screen.queryByText('Sign-in form')).toBeNull();
      DaysideAPI.mockImplementation(async path => (path.endsWith('/notebooks') ? { notebooks: [{ id: 'folder', title: 'Home' }] } : { notes: [] }));
      await act(async () => notifySessionChange());
      expect(screen.getByText('No notes yet')).toBeVisible();
    } finally { delete window.dayside; }
  });

  it('403 says in the service’s own words who may not open them, and asks no further', async () => {
    DaysideAPI.mockClear();
    DaysideAPI.mockRejectedValue(httpError(403, { error: 'These notes belong to another user' }));
    mount();
    expect(await screen.findByText('These notes belong to another user')).toBeVisible();
    expect(screen.queryByText('Reconnecting…')).toBeNull();
    noHttp();
  });

  it('503 without a missing list reconnects and recovers on its own', async () => {
    let n = 0;
    DaysideAPI.mockImplementation(async path => {
      if (path.endsWith('/notebooks')) return { notebooks: [{ id: 'f', title: 'Home' }] };
      if (++n === 1) throw httpError(503);
      return { notes: [{ id: 'a', title: 'Kept', updatedAt: 1, notebookId: 'f' }] };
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
      return { notes: [{ id: 'a', title: 'Kept', updatedAt: 1, notebookId: 'f' }] };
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

  it('an empty connected notebook list invites a first notebook', async () => {
    DaysideAPI.mockImplementation(async path => path.endsWith('/notebooks') ? { notebooks: [] } : { notes: [] });
    mount();
    expect(await screen.findByText('Start your notes')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Create Inbox and write a note' })).toBeVisible();
    noHttp();
  });
});

describe('three-pane layout, search as you type, one primary action', () => {
  const notebooks = [
    { id: 'home', title: 'Home' },
    { id: 'work', title: 'Work' },
    { id: 'recipes', title: 'Recipes', parentId: 'home' },
  ];
  const notes = [
    { id: 'n1', title: 'Groceries', notebookId: 'home', updatedAt: 3 },
    { id: 'n2', title: 'Standup', notebookId: 'work', updatedAt: 2 },
    { id: 'n3', title: 'Bread', notebookId: 'recipes', updatedAt: 1 },
  ];
  const listCalls = () => DaysideAPI.mock.calls.map(([path]) => path).filter(path => !path.endsWith('/notebooks'));
  const mount = () => render(<MemoryRouter><NotesApp /></MemoryRouter>);
  beforeEach(() => {
    DaysideAPI.mockReset();
    DaysideAPI.mockImplementation(async path => {
      if (path.endsWith('/notebooks')) return { notebooks };
      const q = new URL(path, 'http://x').searchParams.get('q');
      return { notes: q ? notes.filter(item => item.title.toLowerCase().includes(q)) : notes };
    });
  });
  afterEach(() => vi.useRealTimers());

  it('renders a notebook rail, a note list and a reader', async () => {
    mount();
    const rail = await screen.findByRole('navigation', { name: 'Notebooks' });
    const list = screen.getByRole('region', { name: 'Note list' });
    const reader = screen.getByRole('region', { name: 'Reader' });
    await within(list).findByText('Groceries');
    expect(within(rail).getByRole('button', { name: /All notes\s*3/ })).toHaveAttribute('aria-current', 'true');
    expect(within(rail).getByRole('button', { name: /Home\s*1/ })).toBeVisible();
    expect(within(rail).getByRole('button', { name: /Recipes\s*1/ })).toBeVisible();
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(within(reader).getByText('Select a note')).toBeVisible();
    expect(screen.getAllByText(/Select a note|No notes/)).toHaveLength(1);
  });

  it('filters the list from the rail', async () => {
    mount();
    const rail = await screen.findByRole('navigation', { name: 'Notebooks' });
    const list = screen.getByRole('region', { name: 'Note list' });
    await within(list).findByText('Groceries');
    fireEvent.click(within(rail).getByRole('button', { name: /Work/ }));
    expect(within(list).getByText('Standup')).toBeVisible();
    expect(within(list).queryByText('Groceries')).toBeNull();
    expect(within(list).getByRole('heading', { name: 'Work' })).toBeVisible();
  });

  it('searches as you type: one request 250 ms after the last key, with no Search button', async () => {
    mount();
    const list = screen.getByRole('region', { name: 'Note list' });
    await within(list).findByText('Groceries');
    vi.useFakeTimers();
    const box = screen.getByRole('searchbox', { name: 'Search notes' });
    expect(box.closest('form').querySelector('svg')).not.toBeNull();
    expect(screen.queryByRole('button', { name: 'Search' })).toBeNull();
    const before = listCalls().length;
    for (const value of ['a', 'ab', 'abc']) fireEvent.change(box, { target: { value } });
    await act(async () => { await vi.advanceTimersByTimeAsync(240); });
    expect(listCalls().length).toBe(before);
    await act(async () => { await vi.advanceTimersByTimeAsync(20); });
    expect(listCalls().slice(before)).toEqual(['/api/v1/notes?q=abc']);
  });

  it('focuses search on / and clears it on Escape', async () => {
    mount();
    await screen.findByText('Groceries');
    const box = screen.getByRole('searchbox', { name: 'Search notes' });
    fireEvent.keyDown(document.body, { key: '/' });
    expect(box).toHaveFocus();
    fireEvent.change(box, { target: { value: 'bread' } });
    expect(await screen.findByText('Bread')).toBeVisible();
    await waitFor(() => expect(screen.queryByText('Groceries')).toBeNull());
    fireEvent.keyDown(box, { key: 'Escape' });
    expect(box).toHaveValue('');
    expect(await screen.findByText('Groceries')).toBeVisible();
  });

  it('moves through the list with the arrow keys', async () => {
    mount();
    await screen.findByText('Groceries');
    const box = screen.getByRole('searchbox', { name: 'Search notes' });
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    expect(screen.getByRole('button', { name: /Groceries/ })).toHaveFocus();
    fireEvent.keyDown(document.activeElement, { key: 'ArrowDown' });
    expect(screen.getByRole('button', { name: /Standup/ })).toHaveFocus();
    fireEvent.keyDown(document.activeElement, { key: 'ArrowUp' });
    expect(screen.getByRole('button', { name: /Groceries/ })).toHaveFocus();
  });

  it('puts one compact primary New note button in the list header', async () => {
    mount();
    const list = screen.getByRole('region', { name: 'Note list' });
    await within(list).findByText('Groceries');
    const button = within(list).getByRole('button', { name: 'New note' });
    expect(button).toHaveClass('ds-touch--primary');
    expect(button).toHaveAttribute('data-density', 'compact');
    expect(button.querySelector('svg')).not.toBeNull();
    expect(document.querySelectorAll('.ds-touch--primary')).toHaveLength(1);
  });

  it('shows one empty message, in the reader, when there are no notes', async () => {
    DaysideAPI.mockImplementation(async path => path.endsWith('/notebooks') ? { notebooks } : { notes: [] });
    mount();
    const reader = screen.getByRole('region', { name: 'Reader' });
    expect(await within(reader).findByText('No notes yet')).toBeVisible();
    expect(screen.getAllByText(/Select a note|No notes/)).toHaveLength(1);
  });
});

/** Every disabled control on the page carries a visible reason (or shows it is busy). */
function expectDisabledHaveReasons() {
  const disabled = [...document.querySelectorAll('button:disabled, input:disabled, select:disabled, textarea:disabled')]
    .filter(control => control.getAttribute('aria-busy') !== 'true');
  for (const control of disabled) {
    const ids = control.getAttribute('aria-describedby')?.split(/\s+/) ?? [];
    const reason = ids.map(id => document.getElementById(id)?.textContent.trim()).filter(Boolean).join(' ');
    expect(reason, `${control.outerHTML} has no reason`).not.toBe('');
  }
}

describe('empty and first-run states', () => {
  const inbox = { id: 'c'.repeat(32), title: 'Inbox', parentId: null };
  const mount = (entry = '/notes') => render(<MemoryRouter initialEntries={[entry]}><NotesApp /></MemoryRouter>);
  beforeEach(() => { DaysideAPI.mockReset(); Object.values(logs).forEach(f => f.mockClear()); });

  it('with no notebooks shows one centred start message whose button makes the Inbox and opens the editor in it', async () => {
    let notebooks = [];
    DaysideAPI.mockImplementation(async (path, data, method) => {
      if (path.endsWith('/notebooks') && method === 'POST') {
        notebooks = [inbox];
        return { notebook: inbox, created: true };
      }
      if (path.endsWith('/notebooks')) return { notebooks };
      return { notes: [] };
    });
    mount();
    expect(await screen.findByText('Start your notes')).toBeVisible();
    expect(screen.getAllByText(/Start your notes|No notes yet|Select a note/)).toHaveLength(1);
    expect(screen.queryByRole('navigation', { name: 'Notebooks' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'New note' })).toBeNull();
    const start = screen.getByRole('button', { name: 'Create Inbox and write a note' });
    expect(start).toHaveClass('ds-touch--primary');
    expect(start).toHaveAttribute('data-density', 'compact');
    expect(document.querySelectorAll('.ds-touch--primary')).toHaveLength(1);
    expectDisabledHaveReasons();

    fireEvent.click(start);
    expect(await screen.findByLabelText('Title')).toHaveValue('');
    expect(screen.getByLabelText('Notebook')).toHaveValue(inbox.id);
    const posts = DaysideAPI.mock.calls.filter(([, , method]) => method === 'POST');
    expect(posts).toEqual([['/api/v1/notes/notebooks', { title: 'Inbox' }, 'POST']]);
    expect(logs.info).toHaveBeenCalledWith('notes.notebook.created', { reused: false });
    expectDisabledHaveReasons();
  });

  it('says why when the Inbox could not be made, and lets the button be pressed again', async () => {
    DaysideAPI.mockImplementation(async (path, data, method) => {
      if (method === 'POST') throw httpError(502);
      return path.endsWith('/notebooks') ? { notebooks: [] } : { notes: [] };
    });
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Create Inbox and write a note' }));
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't create the Inbox. Try again.");
    expect(screen.getByRole('button', { name: 'Create Inbox and write a note' })).toBeEnabled();
    expect(document.body.textContent).not.toMatch(/HTTP/);
  });

  it('with notebooks but no notes says "No notes yet" beside an enabled + New note', async () => {
    DaysideAPI.mockImplementation(async path => path.endsWith('/notebooks') ? { notebooks: [inbox] } : { notes: [] });
    mount();
    const reader = await screen.findByRole('region', { name: 'Reader' });
    expect(await within(reader).findByText('No notes yet')).toBeVisible();
    const button = screen.getByRole('button', { name: 'New note' });
    expect(button).toBeEnabled();
    expect(button.querySelector('svg')).not.toBeNull();
    expectDisabledHaveReasons();
    fireEvent.click(button);
    expect(screen.getByLabelText('Notebook')).toHaveValue(inbox.id);
  });

  it('gives a disabled Save its reason line, and the reason follows the draft', async () => {
    DaysideAPI.mockImplementation(async path => path.endsWith('/notebooks') ? { notebooks: [inbox] } : { notes: [] });
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'New note' }));
    const save = screen.getByRole('button', { name: 'Save' });
    expect(save).toBeDisabled();
    expect(screen.getByText('Add a title to save.')).toBeVisible();
    expectDisabledHaveReasons();
    fireEvent.change(screen.getByLabelText('Notebook'), { target: { value: '' } });
    expect(screen.getByText('Add a title and choose a notebook to save.')).toBeVisible();
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Hello' } });
    expect(screen.getByText('Choose a notebook to save.')).toBeVisible();
    expectDisabledHaveReasons();
    fireEvent.change(screen.getByLabelText('Notebook'), { target: { value: inbox.id } });
    expect(save).toBeEnabled();
    expect(screen.queryByText(/to save\.$/)).toBeNull();
  });

  it('a URL capture with no notebooks offers to make the Inbox without losing the draft', async () => {
    DaysideAPI.mockImplementation(async (path, data, method) => {
      if (method === 'POST') return { notebook: inbox, created: false };
      return path.endsWith('/notebooks') ? { notebooks: [] } : { notes: [] };
    });
    mount('/notes?new=https%3A%2F%2Fexample.org');
    expect(await screen.findByLabelText('Markdown')).toHaveValue('https://example.org');
    expect(screen.getByText('There are no notebooks yet. Create the Inbox to save.')).toBeVisible();
    expectDisabledHaveReasons();
    fireEvent.click(screen.getByRole('button', { name: 'Create Inbox' }));
    await waitFor(() => expect(screen.getByLabelText('Notebook')).toHaveValue(inbox.id));
    expect(screen.getByLabelText('Markdown')).toHaveValue('https://example.org');
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled();
    expect(logs.info).toHaveBeenCalledWith('notes.notebook.created', { reused: true });
  });

  it('keeps the rail counts from the whole list while a search is narrowing it', async () => {
    const notes = [
      { id: 'n1', title: 'Groceries', notebookId: inbox.id, updatedAt: 2 },
      { id: 'n2', title: 'Bread', notebookId: inbox.id, updatedAt: 1 },
    ];
    DaysideAPI.mockImplementation(async path => {
      if (path.endsWith('/notebooks')) return { notebooks: [inbox] };
      const q = new URL(path, 'http://x').searchParams.get('q');
      return { notes: q ? notes.filter(item => item.title.toLowerCase().includes(q)) : notes };
    });
    mount();
    const rail = await screen.findByRole('navigation', { name: 'Notebooks' });
    await screen.findByText('Groceries');
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'bread' } });
    await waitFor(() => expect(screen.queryByText('Groceries')).toBeNull());
    expect(within(rail).getByRole('button', { name: /All notes\s*2/ })).toBeVisible();
    expect(within(rail).getByRole('button', { name: /Inbox\s*2/ })).toBeVisible();
  });
});

describe('editor and reader polish', () => {
  const home = { id: 'home', title: 'Home', parentId: null };
  const longTitle = 'A very long note title that keeps going well past the width of any pane it could be shown in, on purpose';
  const note = { id: 'n1', title: longTitle, notebookId: 'home', updatedAt: 2, body: 'x'.repeat(400), sourceUrl: 'https://example.org/a' };
  const mount = () => render(<MemoryRouter><NotesApp /></MemoryRouter>);
  beforeEach(() => {
    DaysideAPI.mockReset();
    DaysideAPI.mockImplementation(async (path, data, method) => {
      if (path.endsWith('/notebooks')) return { notebooks: [home] };
      if (method === 'DELETE') return {};
      if (path.endsWith('/n1')) return note;
      return { notes: [note] };
    });
  });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  it('preserves a draft until navigation from the wordmark is confirmed', async () => {
    vi.stubGlobal('confirm', vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true));
    render(<MemoryRouter><MantineProvider><NotesApp /></MantineProvider></MemoryRouter>);
    fireEvent.click(await screen.findByRole('button', { name: 'New note' }));
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Draft' } });
    const home = screen.getByRole('button', { name: 'Dayside Notes' });
    fireEvent.click(home);
    expect(window.confirm).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('link', { current: 'page' }));
    expect(screen.getByLabelText('Title')).toHaveValue('Draft');
    fireEvent.doubleClick(home);
    expect(screen.queryByLabelText('Title')).toBeNull();
    expect(window.confirm).toHaveBeenCalledTimes(2);
  });

  it('edits with the design-system inputs under a header holding Cancel and a primary Save', async () => {
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'New note' }));
    const form = screen.getByRole('form', { name: 'New note' });
    const header = form.querySelector('header');
    expect(header.compareDocumentPosition(screen.getByLabelText('Title')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const save = within(header).getByRole('button', { name: 'Save' });
    const cancel = within(header).getByRole('button', { name: 'Cancel' });
    expect(save).toHaveClass('ds-touch--primary');
    expect(save).toHaveAttribute('data-density', 'compact');
    expect(cancel).toHaveClass('ds-touch--secondary');
    expect(cancel).toHaveAttribute('data-density', 'compact');
    expect(screen.getByLabelText('Title')).toHaveClass('ds-input');
    expect(screen.getByLabelText('Notebook')).toHaveClass('ds-select');
    const source = screen.getByLabelText('Markdown');
    expect(source.tagName).toBe('TEXTAREA');
    expect(source).toHaveClass('ds-input', 'notes-reader__source');
    // Save is the one primary while editing; New note steps back.
    expect(document.querySelectorAll('.ds-touch--primary')).toHaveLength(1);
    expectDisabledHaveReasons();
  });

  it('reads a note under a header with its title, a meta line, and Edit / Move to Trash as icon buttons', async () => {
    vi.stubGlobal('confirm', vi.fn(() => true));
    mount();
    fireEvent.click(await screen.findByRole('button', { name: new RegExp(longTitle.slice(0, 20)) }));
    const reader = screen.getByRole('region', { name: 'Reader' });
    const title = await within(reader).findByRole('heading', { name: longTitle });
    expect(title).toHaveClass('notes-reader__title');
    expect(title).toHaveAttribute('title', longTitle);
    const header = title.closest('header');
    for (const name of ['Edit', 'Move to Trash']) {
      const button = within(header).getByRole('button', { name });
      expect(button.querySelector('svg')).not.toBeNull();
      expect(button.textContent.trim()).toBe('');
      expect(button).toHaveAttribute('data-density', 'compact');
    }
    const meta = reader.querySelector('.notes-reader__meta');
    expect(meta).toHaveTextContent('Home');
    expect(within(meta).getByRole('link', { name: 'Source' })).toHaveAttribute('href', note.sourceUrl);
    expect(reader.querySelector('.notes-reader__markdown')).toHaveTextContent(note.body);

    fireEvent.click(within(header).getByRole('button', { name: 'Edit' }));
    expect(screen.getByLabelText('Title')).toHaveValue(longTitle);
    expect(screen.getByRole('form', { name: 'Edit note' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(within(reader).getByRole('button', { name: 'Move to Trash' }));
    await waitFor(() => expect(DaysideAPI.mock.calls.some(([, , method]) => method === 'DELETE')).toBe(true));
  });

  it('ellipsizes a long title in the list', async () => {
    mount();
    const list = screen.getByRole('region', { name: 'Note list' });
    const item = await within(list).findByText(longTitle);
    expect(item).toHaveClass('notes-list__item-title');
  });

  describe('on a phone', () => {
    beforeEach(() => {
      vi.spyOn(window, 'matchMedia').mockImplementation(query => ({
        matches: /max-width/.test(query), media: query, onchange: null,
        addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => false,
      }));
    });

    it('shows the list alone, with the notebooks as a selector in its header', async () => {
      mount();
      const list = screen.getByRole('region', { name: 'Note list' });
      await within(list).findByText(longTitle);
      expect(screen.queryByRole('navigation', { name: 'Notebooks' })).toBeNull();
      expect(screen.queryByRole('region', { name: 'Reader' })).toBeNull();
      expect(screen.queryByText('Select a note')).toBeNull();
      const picker = within(list.querySelector('header')).getByRole('combobox', { name: 'Show notebook' });
      expect(picker).toHaveClass('ds-select');
      expect([...picker.options].map(option => option.textContent)).toEqual(['All notes (1)', 'Home (1)']);
      fireEvent.change(picker, { target: { value: 'home' } });
      expect(picker).toHaveValue('home');
      expect(within(list).getByText(longTitle)).toBeVisible();
    });

    it('opens a note in place of the list, and Back returns to the list', async () => {
      mount();
      fireEvent.click(await screen.findByText(longTitle));
      const reader = await screen.findByRole('region', { name: 'Reader' });
      await within(reader).findByRole('heading', { name: longTitle });
      expect(screen.queryByRole('region', { name: 'Note list' })).toBeNull();
      fireEvent.click(within(reader).getByRole('button', { name: 'Back to notes' }));
      expect(await screen.findByRole('region', { name: 'Note list' })).toBeVisible();
      expect(screen.queryByRole('region', { name: 'Reader' })).toBeNull();
    });

    it('says "No notes yet" in the list when there is nothing to show', async () => {
      DaysideAPI.mockImplementation(async path => path.endsWith('/notebooks') ? { notebooks: [home] } : { notes: [] });
      mount();
      const list = screen.getByRole('region', { name: 'Note list' });
      expect(await within(list).findByText('No notes yet')).toBeVisible();
      expect(screen.getAllByText(/Select a note|No notes/)).toHaveLength(1);
    });
  });
});

it('marks the list busy, never silently disabled, while a save is running', async () => {
  let release;
  DaysideAPI.mockReset();
  DaysideAPI.mockImplementation(async (path, data, method) => {
    if (path.endsWith('/notebooks')) return { notebooks: [{ id: 'home', title: 'Home' }] };
    if (method === 'POST') return new Promise(resolve => { release = () => resolve({ id: 'new', ...data }); });
    return { notes: [{ id: 'n1', title: 'Groceries', notebookId: 'home', updatedAt: 1 }] };
  });
  render(<MemoryRouter><NotesApp /></MemoryRouter>);
  fireEvent.click(await screen.findByRole('button', { name: 'New note' }));
  fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Busy' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(screen.getByRole('button', { name: 'New note' })).toHaveAttribute('aria-busy', 'true'));
  expect(screen.getByRole('button', { name: /Groceries/ })).toHaveAttribute('aria-busy', 'true');
  expectDisabledHaveReasons();
  await act(async () => release());
});

describe('a notes service with numbered IDs and no notebooks', () => {
  // The real router and service over the stand-in store: nothing between the screen and the port is faked.
  async function station() {
    const { default: express } = await import('express');
    const { default: request } = await import('supertest');
    const { createNotesRouter } = await import('../../../../__backend/src/4_api/v1/routers/notes.mjs');
    const { createNotesAccess } = await import('../server/composition.mjs');
    const { InMemoryNoteRepository } = await import('../server/adapters/InMemoryNoteRepository.mjs');
    const store = new InMemoryNoteRepository({ notebooks: false });
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => { req.user = { sub: 'sam' }; next(); });
    app.use('/api/v1/notes', createNotesRouter({ notesFor: createNotesAccess({ personal: () => store }) }));
    DaysideAPI.mockImplementation(async (path, data, method = 'GET') => {
      const call = request(app)[method.toLowerCase()](path);
      const res = await (method === 'GET' || method === 'DELETE' ? call : call.send(data));
      if (res.status >= 400) throw Object.assign(new Error(res.body?.error ?? `HTTP ${res.status}`), { status: res.status, body: res.body });
      return res.body;
    });
    return store;
  }

  it('lists, opens, writes, saves and trashes without a notebook anywhere on the screen', async () => {
    const store = await station();
    const rope = await store.createNote({ title: 'Rope', body: 'Two **knots**', notebookId: null });
    expect(rope.id).toBe('1');
    vi.stubGlobal('confirm', () => true);
    render(<MemoryRouter><NotesApp /></MemoryRouter>);

    const list = await screen.findByRole('region', { name: 'Note list' });
    expect(await within(list).findByText('Rope')).toBeVisible();
    expect(screen.queryByRole('navigation', { name: 'Notebooks' })).toBeNull();
    expect(screen.queryByText('Start your notes')).toBeNull();

    fireEvent.click(within(list).getByText('Rope'));
    expect(await screen.findByText('knots')).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: 'New note' }));
    expect(screen.queryByLabelText('Notebook')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Create Inbox' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Sail' } });
    fireEvent.change(screen.getByLabelText('Markdown'), { target: { value: 'Blue' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('heading', { name: 'Sail' })).toBeVisible();
    expect(await store.getNote('2')).toMatchObject({ title: 'Sail', body: 'Blue', notebookId: null });
    await waitFor(() => expect(within(list).getByText('Sail')).toBeVisible());

    fireEvent.click(screen.getByRole('button', { name: /trash/i }));
    await waitFor(async () => expect((await store.listNotes()).map(note => note.title)).toEqual(['Rope']));
  });
});

describe('a note by its address', () => {
  const id = '0123456789abcdef0123456789abcdef', at = '/notes/ASNFZ4mrze';
  const list = [{ id, title: 'Eggs', notebookId: 'home' }, { id: 'other', title: 'Lemon', notebookId: 'home' }];
  const Where = () => <output aria-label="Address">{useLocation().pathname}</output>;
  const address = () => screen.getByLabelText('Address').textContent;
  const open = start => render(<MemoryRouter initialEntries={[start]}><NotesApp /><Where /></MemoryRouter>);
  beforeEach(() => {
    DaysideAPI.mockReset();
    DaysideAPI.mockImplementation(async (path, data, method) => {
      if (path.endsWith('/notebooks')) return { notebooks: [{ id: 'home', title: 'Home' }] };
      if (path.endsWith('/notes')) return method === 'POST' ? { id: 'f'.repeat(32), ...data } : { notes: list };
      const found = list.find(item => path.endsWith('/' + item.id));
      if (!found) throw httpError(404, { error: 'Note not found' });
      return { ...found, body: `About ${found.title}` };
    });
  });

  it('opens it, and choosing another changes the address', async () => {
    open(at);
    expect(await screen.findByText('About Eggs')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: /^Lemon/ }));
    expect(await screen.findByText('About Lemon')).toBeVisible();
    expect(address()).toBe('/notes/other');
    fireEvent.click(screen.getByRole('button', { name: 'New note' }));
    expect(address()).toBe('/notes');
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'New' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(address()).toBe('/notes/__________'));
    expect(screen.getByRole('heading', { name: 'New' })).toBeVisible();
  });

  it('says when there is no such note', async () => {
    open('/notes/AAAAAAAAAA');
    expect(await screen.findByRole('alert')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: /^Eggs/ }));
    expect(await screen.findByText('About Eggs')).toBeVisible();
    expect(address()).toBe(at);
  });

  it('copies its link', async () => {
    const writeText = vi.fn(async () => {});
    vi.spyOn(navigator, 'clipboard', 'get').mockReturnValue({ writeText });
    open(at);
    fireEvent.click(await screen.findByRole('button', { name: 'Copy link' }));
    expect(await screen.findByRole('button', { name: 'Link copied' })).toBeVisible();
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}${at}`);
    vi.restoreAllMocks();
  });

  it('tidies what is being written and saves nothing by itself', async () => {
    const { daysideApiResponse } = await import('@/lib/api.mjs');
    const answers = {};
    daysideApiResponse.mockImplementation((_path, { data }) => new Promise(done => { answers[data.only] = answer => done({ ok: true, json: async () => ({ title: null, body: null, ...answer }) }); }));
    open(at);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    const text = () => screen.getByLabelText('Markdown'), title = () => screen.getByLabelText('Title');
    fireEvent.change(text(), { target: { value: '\u2022 two eggs\n\u2022 a lemon\nWhisk' } });
    fireEvent.click(screen.getByRole('button', { name: 'Tidy up' }));
    // The rules' version is there before the station answers.
    await waitFor(() => expect(text()).toHaveValue('- two eggs\n- a lemon\n\nWhisk'));
    // What the person writes meanwhile stays, whatever the station answers.
    fireEvent.change(text(), { target: { value: 'Mine' } });
    await act(async () => { answers.layout({ body: '- two eggs' }); answers.title({ title: 'Two eggs' }); });
    expect(text()).toHaveValue('Mine');
    expect(title()).toHaveValue('Two eggs');
    fireEvent.click(screen.getByRole('button', { name: 'Tidy up' }));
    await waitFor(() => expect(answers.title).toBeTypeOf('function'));
    fireEvent.change(title(), { target: { value: 'My eggs' } });
    await act(async () => { answers.layout?.({ body: '## Mine' }); answers.title({ title: 'Other' }); });
    expect(title()).toHaveValue('My eggs');
    expect(DaysideAPI.mock.calls.filter(([, , method]) => method === 'PUT')).toEqual([]);
  });
});

it('retires the mounted reader and draft on confirmed owner replacement, ignoring a late save', async () => {
  const { setSessionUser } = await import('@/lib/auth.js');
  const pending = Promise.withResolvers();
  let owner = 'first';
  setSessionUser({ sub: owner }, 'test');
  DaysideAPI.mockImplementation(async (path, data, method) => {
    if (method === 'POST') return pending.promise;
    if (path.endsWith('/notebooks')) return { notebooks: [{ id: 'one', title: owner }] };
    return { notes: [{ id: 'n', title: owner + ' list' }] };
  });
  function Address() { return <output>{useLocation().pathname}</output>; }
  render(<MantineProvider><MemoryRouter initialEntries={['/notes']}><NotesApp /><Address /></MemoryRouter></MantineProvider>);
  await screen.findByText('first list');
  fireEvent.click(screen.getByText('New note'));
  fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Personal draft' } });
  fireEvent.click(screen.getByText('Save'));
  await act(async () => { owner = 'second'; setSessionUser({ sub: owner }, 'test'); });
  expect(screen.queryByDisplayValue('Personal draft')).toBeNull();
  await screen.findByText('second list');
  await act(async () => pending.resolve({ id: 'old', title: 'Personal draft' }));
  expect(screen.getByText('/notes')).toBeVisible();
});

it('clears a refused article and notebook, then rechecks before drawing the list', async () => {
  let refused = false;
  DaysideAPI.mockImplementation(async path => {
    if (refused) throw httpError(403, { error: 'Refused' });
    if (path.endsWith('/notebooks')) return { notebooks: [{ id: 'one', title: 'Private notebook' }] };
    if (path.endsWith('/entry')) return { id: 'entry', title: 'Title', body: 'Private body' };
    return { notes: [{ id: 'entry', title: 'Entry' }] };
  });
  render(<MemoryRouter initialEntries={['/notes/entry']}><NotesApp /></MemoryRouter>);
  await screen.findByText('Private body');
  refused = true;
  fireEvent.change(screen.getByLabelText('Search notes'), { target: { value: 'search' } });
  fireEvent.submit(screen.getByLabelText('Search notes').closest('form'));
  await screen.findByText('Refused');
  expect(screen.queryByText('Private notebook')).toBeNull();
  expect(screen.queryByText('Private body')).toBeNull();
  refused = false;
  fireEvent.click(screen.getByText('Check again'));
  await screen.findByText('Private body');
});

it('prevents a pending URL capture from becoming another person’s draft', async () => {
  const { setSessionUser } = await import('@/lib/auth.js');
  setSessionUser({ sub: 'one' }, 'fixture');
  const pending = Promise.withResolvers();
  DaysideAPI.mockImplementation(async path => path.endsWith('/notebooks') ? pending.promise : { notes: [] });
  render(<MemoryRouter initialEntries={['/notes?new=Old&view=all']}><NotesApp /><CaptureLocation /></MemoryRouter>);
  await act(async () => setSessionUser({ sub: 'two' }, 'fixture'));
  await act(async () => pending.resolve({ notebooks: [{ id: 'b', title: 'Inbox' }] }));
  expect(screen.queryByDisplayValue('Old')).toBeNull();
  expect(screen.getByLabelText('Current query')).toHaveTextContent(/^\?view=all$/);
});

it('stops counting a visible list when New takes its place before a delayed answer', async () => {
  const pending = Promise.withResolvers();
  DaysideAPI.mockImplementation(async path => path.endsWith('/notebooks') ? { notebooks: [{ id: 'one', title: 'Book' }] } : pending.promise);
  vi.spyOn(window, 'matchMedia').mockImplementation(query => ({
    matches: /max-width/.test(query), media: query, addEventListener() {}, removeEventListener() {},
  }));
  const now = vi.spyOn(performance, 'now').mockReturnValue(0);
  try {
    logs.info.mockClear();
    const { container } = render(<MemoryRouter initialEntries={['/notes']}><NotesApp /></MemoryRouter>);
    now.mockReturnValue(150);
    fireEvent(container.querySelector('.notes-list__results .ds-slot__body'),
      Object.assign(new Event('animationstart', { bubbles: true }), { animationName: 'ds-slot-appear' }));
    now.mockReturnValue(250);
    fireEvent.click(screen.getByText('New note'));
    expect(container.querySelector('.notes-list')).toBeNull();
    now.mockReturnValue(900);
    await act(async () => pending.resolve({ notes: [] }));
    expect(logs.info).toHaveBeenCalledWith('ui.loading.complete', expect.objectContaining({
      componentId: 'NoteList', outcome: 'empty', elapsedMs: 900, visibleMs: 100,
    }));
  } finally { vi.restoreAllMocks(); }
});
