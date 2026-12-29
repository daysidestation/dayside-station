// @vitest-environment dayside-dom
import { AccessSessionContext } from '@/modules/Auth/useAccessSession.js';
import { defaultLayout } from './dashboard/defaultLayout.js';
import { act, render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react';
import { expect, it, vi, afterEach } from 'vitest';
import { parseChrome } from '@/lib/ui/chrome/config.js';
import source from './chrome.yml?raw';
import { MemoryRouter } from 'react-router-dom';
import { RouteLeaveGuard } from '@/lib/RouteLeaveGuard.jsx';
import StudyApp from './StudyApp.jsx';

function renderStudy() {
  return render(<MemoryRouter><RouteLeaveGuard><StudyApp /></RouteLeaveGuard></MemoryRouter>);
}

it('identifies Study in the browser and branded header', () => {
  DaysideAPI.mockResolvedValue({ lists: [] });
  renderStudy();
  expect(document.title).toBe('Study | Dayside Station');
  const title = screen.getByRole('heading', { level: 1, name: 'Dayside Study' });
  expect(title.querySelector('img').getAttribute('src')).toBe('/icon.svg');
  expect(screen.getByRole('button', { name: 'Appearance' })).toBeTruthy();
});

it('validates the bundled Study shell', () => {
  expect(parseChrome(source, 'study', [])).toMatchObject({
    name: 'Study',
    layout: { navigation: 'tabs' },
    header: { appearance: true, settings: true },
    tabs: [],
  });
});

import { DaysideAPI } from '@/lib/api.mjs';
import { watchlistPath, studyGroups, audioFor, readingFor } from './schedule.js';

const playNow = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api.mjs', async orig => ({ ...await orig(), DaysideAPI: vi.fn() }));
vi.mock('../../../media/media-library/browser/embedded.mjs', () => ({
  MediaPlaybackProvider: ({ children }) => children,
  useSessionController: () => ({ queue: { playNow } }),
  usePlayerHost: vi.fn(),
  usePlaybackPosition: () => ({}),
  EmbeddedPlaybackStatus: () => null,
  CastButton: ({ item }) => <button title={item.contentId}>Cast</button>,
}));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const edition = { version: 'nirv', contentId: 'readalong:scripture/nirv/23146',
  storageKey: 'readalong:scripture/nt/nirv/23146', readable: true, playable: true, playhead: 60 };
const chapter = { uid: 'm', title: 'Matthew 1', verseId: 23146, version: 'nirv', editions: [edition],
  waitUntil: '2027-01-04', skipAfter: '2027-01-10' };
const schedule = { today: '2027-01-05', items: [chapter], queue: ['m'] };

function mockSchedule() {
  DaysideAPI.mockImplementation(async (path, body) => {
    if (path.endsWith('/dashboard-layout')) return { owner: 'alice', household: 'home', revision: 'one', status: 'default' };
    if (path.endsWith('/catalog')) return { sources: [{ name: 'kids', title: 'Family', kind: 'scripture', paced: true },
      { name: 'personal', title: 'Personal', kind: 'scripture', paced: true }] };
    if (path === watchlistPath + '/kids') return schedule;
    if (path === watchlistPath + '/personal') return { ...schedule, items: [{ ...chapter, title: 'Luke 1' }] };
    if (path.endsWith('/progress')) return body.action === 'complete' ? { undoToken: 'secret' } : { saved: true };
    if (path.includes('/info/')) return { content: { data: [{ verse: 1, text: 'Sample' }] } };
    return {};
  });
}

it('shows both schedules and passes the exact edition to local playback and casting', async () => {
  mockSchedule();
  renderStudy();
  const family = within(await screen.findByRole('region', { name: 'Family' }));
  fireEvent.click(family.getByRole('button', { name: 'Listen' }));
  expect(playNow.mock.calls[0][0]).toMatchObject({ contentId: edition.storageKey, listId: 'kids', seconds: 60 });
  expect(family.getByRole('button', { name: 'Cast' }).title).toBe(edition.storageKey);
  expect(screen.queryByLabelText('Watchlist')).toBeNull();
  expect(await screen.findByRole('heading', { name: 'Luke 1' })).toBeTruthy();
});

it('reads the chapter and saves a bookmark, then completes and undoes that edition', async () => {
  mockSchedule();
  renderStudy();
  const family = within(await screen.findByRole('region', { name: 'Family' }));
  fireEvent.click(family.getByRole('button', { name: 'Read' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Bookmark verse 1' }));
  expect(await screen.findByText(/Verse 1 saved/)).toBeTruthy();
  const button = within(screen.getByRole('dialog')).getByRole('button', { name: 'Mark complete' });
  await waitFor(() => expect(button.disabled).toBe(false));
  fireEvent.click(button);
  fireEvent.click(await screen.findByText('Undo'));
  expect(await screen.findByText('Progress restored.')).toBeTruthy();
  expect(DaysideAPI.mock.calls.filter(call => call[2] === 'POST').map(call => call[1])).toEqual([
    { uid: 'm', version: 'nirv', action: 'bookmark', verse: 1 },
    { uid: 'm', version: 'nirv', action: 'complete' },
    { uid: 'm', version: 'nirv', action: 'undo', undoToken: 'secret' },
  ]);
});

it('counts a repeated chapter once and excludes held entries from catch-up', () => {
  const past = { ...chapter, uid: 'old', skipAfter: '2027-01-04' };
  const held = { ...past, uid: 'held', verseId: 123, hold: true };
  const groups = studyGroups({ ...schedule, items: [past, chapter, held] });
  expect(groups.missed).toEqual([]);
  expect(groups.due).toHaveLength(1);
  expect(groups.next).toBe(chapter);
  expect(groups.days).toBe(6);
});

it('only falls through to a different recording when fallback is allowed', () => {
  const silent = { version: 'other', playable: false };
  expect(audioFor(chapter, silent, 'fallback', false)).toBe(edition);
  expect(audioFor(chapter, silent, 'rotation', false)).toBeNull();
  expect(audioFor(chapter, silent, 'fallback', true)).toBeNull();
});

it('keeps the missing rotation edition visible even when an earlier edition is complete', () => {
  const unavailable = { version: 'nrsv', playable: false, readable: false, complete: false };
  const item = { ...chapter, version: null, editions: [{ ...edition, complete: true }, unavailable] };
  expect(readingFor(item)).toEqual(unavailable);
  expect(readingFor(item, 'nirv').complete).toBe(true);
});

it('refreshes both views on completion and undo without changing a second source', async () => {
  const layout = defaultLayout(['kids', 'personal', 'third']);
  layout.tabs[0].tiles.w3.list = 'kids';
  let complete = false;
  DaysideAPI.mockImplementation(async (path, body) => {
    if (path.endsWith('/dashboard-layout')) return { owner: 'alice', household: 'home', revision: 'one', status: 'custom', layout };
    if (path.endsWith('/catalog')) return { sources: ['kids', 'personal'].map(name => ({
      name, title: name, kind: 'scripture', paced: true,
    })) };
    if (path.endsWith('/kids/progress')) {
      complete = body.action === 'complete';
      return complete ? { undoToken: 'change' } : { saved: true };
    }
    if (path.endsWith('/kids')) return { ...schedule, items: [{ ...chapter, complete }] };
    if (path.endsWith('/personal')) return schedule;
    throw new Error(path);
  });
  renderStudy();
  const families = await screen.findAllByRole('region', { name: 'kids' });
  expect(families).toHaveLength(2);
  fireEvent.click(within(families[0]).getByText('Mark complete'));
  await waitFor(() => expect(screen.getAllByText('Schedule complete')).toHaveLength(2));
  fireEvent.click(screen.getByText('Undo'));
  await waitFor(() => expect(screen.getAllByText('Mark complete')).toHaveLength(3));
  expect(DaysideAPI.mock.calls.filter(([path]) => path.includes('/personal'))).toHaveLength(1);
  expect(DaysideAPI.mock.calls.filter(([path]) => path.endsWith('/kids'))).toHaveLength(3);
});

it('chooses a different medium from the same course and returns focus on dismissal', async () => {
  const source = { name: 'mixed', title: 'Mixed course', kind: 'media', paced: false };
  const audio = { title: 'Listen first', uid: 'a', contentId: 'media:first', actions: ['listen'], seconds: 78, duration: 312, available: true };
  const video = { title: 'Example', uid: 'b', contentId: 'media:second', actions: ['watch'], available: true };
  DaysideAPI.mockImplementation(async path => {
    if (path.endsWith('/dashboard-layout')) return { owner: 'alice', household: 'home', revision: 'one', status: 'default' };
    if (path.endsWith('/catalog')) return { sources: [source] };
    return { source, items: [audio, video], next: audio, total: 2 };
  });
  renderStudy();
  const trigger = await screen.findByRole('button', { name: 'Curriculum' });
  trigger.focus();
  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  await waitFor(() => expect(document.activeElement).toBe(trigger));
  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole('button', { name: /Example/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Watch' }));
  expect(playNow.mock.calls[0][0]).toMatchObject({ listId: 'mixed', contentId: 'media:second', mediaType: 'video' });
  expect(DaysideAPI.mock.calls.some(([, , method]) => method === 'POST')).toBe(false);
});

it('discards a late save after an account switch', async () => {
  const view = session => <MemoryRouter><RouteLeaveGuard>
    <AccessSessionContext.Provider value={session}><StudyApp /></AccessSessionContext.Provider>
  </RouteLeaveGuard></MemoryRouter>;
  const alice = { personId: 'alice', householdId: 'home', sessionId: 'one' };
  const bob = { personId: 'bob', householdId: 'home', sessionId: 'two' };
  let owner = alice.personId;
  let resolve;
  DaysideAPI.mockImplementation(async (path, body, method) => {
    if (method === 'PUT') return new Promise(done => { resolve = done; });
    if (path.endsWith('/dashboard-layout')) return { owner, household: 'home', revision: 'one', status: 'default' };
    if (path.endsWith('/catalog')) return { sources: [{ name: owner, title: owner, kind: 'scripture', paced: true }] };
    return schedule;
  });
  const root = render(view(alice));
  fireEvent.click(await screen.findByRole('button', { name: 'Study settings' }));
  fireEvent.click(screen.getByRole('button', { name: 'Add Watchlist' }));
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(resolve).toBeDefined();
  owner = bob.personId;
  root.rerender(view(bob));
  await screen.findByRole('button', { name: 'Edit bob' });
  await act(async () => resolve({ owner: 'alice', household: 'home', status: 'custom', revision: 'two', layout: defaultLayout(['alice']) }));
  expect(screen.queryByText('alice')).toBeNull();
  expect(screen.getByRole('button', { name: 'Edit bob' })).toBeTruthy();
});

it('keeps the open watchlists when reads get no answer, and clears them on a refusal', async () => {
  mockSchedule();
  const answer = DaysideAPI.getMockImplementation();
  renderStudy();
  await screen.findByRole('region', { name: 'Family' });
  const failWith = status => DaysideAPI.mockImplementation(async (path, ...rest) => {
    if (path.endsWith('/catalog') || path.startsWith(watchlistPath)) throw Object.assign(new Error(), { status });
    return answer(path, ...rest);
  });
  const catalogReads = () => DaysideAPI.mock.calls.filter(([path]) => path.endsWith('/catalog')).length;
  failWith(500);
  const before = catalogReads();
  await act(async () => fireEvent.focus(window));
  expect(catalogReads()).toBeGreaterThan(before);
  const family = screen.getByRole('region', { name: 'Family' });
  expect(within(family).getAllByText(/Matthew 1/).length).toBeGreaterThan(0);
  failWith(403);
  await act(async () => fireEvent.focus(window));
  expect(screen.queryByRole('region', { name: 'Family' })).toBeNull();
  expect(screen.queryByText(/Matthew 1/)).toBeNull();
});
