// @vitest-environment dayside-dom
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react';
import { expect, it, vi, afterEach } from 'vitest';
import { parseChrome } from '@/lib/ui/chrome/config.js';
import source from './chrome.yml?raw';
import StudyApp from './StudyApp.jsx';

it('identifies Study in the browser and branded header', () => {
  DaysideAPI.mockResolvedValue({ lists: [] });
  render(<StudyApp />);
  expect(document.title).toBe('Study | Dayside Station');
  const title = screen.getByRole('heading', { level: 1, name: 'Dayside Study' });
  expect(title.querySelector('img').getAttribute('src')).toBe('/icon.svg');
  expect(screen.getByRole('button', { name: 'Appearance' })).toBeTruthy();
});

it('validates the bundled Study shell', () => {
  expect(parseChrome(source, 'study', [])).toMatchObject({
    name: 'Study',
    layout: { navigation: 'none' },
    header: { appearance: true },
    tabs: [],
  });
});

import { DaysideAPI } from '@/lib/api.mjs';
import { watchlistPath, studyGroups, audioFor, readingFor } from './schedule.js';

const playNow = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api.mjs', async orig => ({ ...await orig(), DaysideAPI: vi.fn() }));
vi.mock('../../../media/media/browser/embedded.mjs', () => ({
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
    if (path === watchlistPath) return { lists: [{ name: 'kids', title: 'Family' }, { name: 'personal', title: 'Personal' }] };
    if (path === watchlistPath + '/kids') return schedule;
    if (path === watchlistPath + '/personal') return { ...schedule, items: [{ ...chapter, title: 'Luke 1' }] };
    if (path.endsWith('/progress')) return body.action === 'complete' ? { undoToken: 'secret' } : { saved: true };
    if (path.includes('/info/')) return { content: { data: [{ verse: 1, text: 'Sample' }] } };
    return {};
  });
}

it('switches schedules and passes the exact edition to local playback and casting', async () => {
  mockSchedule();
  render(<StudyApp />);
  fireEvent.click(await screen.findByRole('button', { name: 'Listen' }));
  expect(playNow.mock.calls[0][0]).toMatchObject({ contentId: edition.storageKey, listId: 'kids', seconds: 60 });
  expect(screen.getByRole('button', { name: 'Cast' }).title).toBe(edition.storageKey);
  fireEvent.change(screen.getByLabelText('Watchlist'), { target: { value: 'personal' } });
  expect(await screen.findByRole('heading', { name: 'Luke 1' })).toBeTruthy();
});

it('reads the chapter and saves a bookmark, then completes and undoes that edition', async () => {
  mockSchedule();
  render(<StudyApp />);
  fireEvent.click(await screen.findByRole('button', { name: 'Read' }));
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
