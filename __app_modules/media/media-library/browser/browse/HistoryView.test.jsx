// History (job 6): plays in sittings, grouped by day; a sitting opens to
// Play again and its items with the full verbs; an app's sitting has no Play again.
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, fireEvent, within, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';

const apiMock = vi.fn();
vi.mock("../../../../../frontend/src/lib/api.mjs", () => ({ normalizeImageUrl: (url) => url,
  DaysideAPI: (...args) => apiMock(...args),
  DaysideMediaPath: (path) => path,
}));
const dispatch = vi.fn(); const dispatchLeafVerb = vi.fn();
const playContainerAsQueue = vi.fn();
const playItemsAsQueue = vi.fn(() => 'local');
const addContainerToQueue = vi.fn();
vi.mock("../search/useContentDispatch.js", () => ({
  useContentDispatch: () => ({ dispatch, dispatchLeafVerb, playContainerAsQueue, playItemsAsQueue, addContainerToQueue }),
}));
vi.mock("../shell/NavProvider.jsx", () => ({ useNav: () => ({ push: vi.fn() }) }));
vi.mock("../logging/mediaLog.js", () => {
  const stub = new Proxy({}, { get: (t, k) => (t[k] ??= vi.fn()) });
  return { default: stub, mediaLog: stub };
});

import { HistoryView } from "./HistoryView.jsx";
import { setToken } from '../../../../../frontend/src/lib/auth.js';
import mediaLog from "../logging/mediaLog.js";
import { invalidateApiResources, resetApiResourceCache } from "../../../../../frontend/src/lib/hooks/useApiResource.js";
import {
  groupByDay, sittingWhereLine, sittingTimes, sittingTitle, sittingMore, itemTitle, spanLabel, countLabel, sittingPlayTarget,
  clockLabel, sittingDate, partOfDay, groupByPart, describedRow, describedSitting, sittingLookupId,
  itemWindow, sharedCover, sharedFrom, sittingEnd, itemFrom, playStart, placeWords, sittingDevices, playedOn,
} from "./historyModel.js";

const HISTORY = 'api/v1/media/household/history?days=14&limit=60';

function localAt(daysAgo, hour, minute) {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo, hour, minute).toISOString();
}

const carSongs = Array.from({ length: 20 }, (_, i) => ({
  contentId: `plex:song${i}`, title: `Song ${i}`, thumbnail: i < 3 ? `/thumb/${i}.jpg` : null, type: 'track',
  startedAt: localAt(0, 8, 28 + i * 2),
}));
const carSitting = {
  id: `fleet:test-phone|${carSongs[0].startedAt}`, deviceId: 'fleet:test-phone', screenId: 'test-phone', kind: 'ambient',
  surface: 'car', launchedFrom: null, origin: null, startedAt: carSongs[0].startedAt, lastStartedAt: carSongs[19].startedAt,
  count: 20, label: 'In the car', audience: [], items: carSongs,
};
const pianoSitting = {
  id: 'browser:test-piano|x', deviceId: 'browser:test-piano', screenId: null, kind: 'app', surface: 'piano',
  launchedFrom: { kind: 'course', id: 'plex:course', name: 'Course A' }, origin: null,
  startedAt: localAt(1, 16, 10), lastStartedAt: localAt(1, 16, 40), count: 2, label: 'Piano lesson · Person A',
  audience: [{ id: 'user-a', name: 'Person A' }],
  items: [
    { contentId: 'plex:lesson1', title: 'Lesson 1', thumbnail: null, type: 'episode', startedAt: localAt(1, 16, 10) },
    { contentId: 'plex:lesson2', title: 'Lesson 2', thumbnail: null, type: 'episode', startedAt: localAt(1, 16, 40) },
  ],
};
const filmSitting = {
  id: 'fleet:test-tv|y', deviceId: 'fleet:test-tv', screenId: 'test-tv', kind: 'media', surface: 'media',
  launchedFrom: null, origin: null, startedAt: localAt(9, 19, 5), lastStartedAt: localAt(9, 19, 5), count: 1, label: 'Film A',
  audience: [], items: [{ contentId: 'plex:film', title: 'Film A', thumbnail: '/thumb/film.jpg', type: 'movie', startedAt: localAt(9, 19, 5) }],
};

let historyAnswer;
beforeEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  resetApiResourceCache();
  historyAnswer = () => Promise.resolve({ sittings: [carSitting, pianoSitting, filmSitting], degraded: false });
  apiMock.mockImplementation((path, body, method) => {
    if (method && method !== 'GET') return Promise.resolve({ ok: true });
    if (path.startsWith(HISTORY)) return historyAnswer(path);
    if (path === 'api/v1/media/household/favourites') return Promise.resolve({ items: [] });
    return Promise.reject(new Error(path));
  });
});

const renderView = () => render(<MantineProvider><HistoryView /></MantineProvider>);

describe('HistoryView', () => {
  it('groups sittings by day: Today, Yesterday, then dates', async () => {
    renderView();
    await screen.findByTestId('history-sitting-0');
    const headings = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(headings[0]).toBe('Today');
    expect(headings[1]).toBe('Yesterday');
    expect(headings[2]).not.toMatch(/Today|Yesterday/);
    expect(headings).toHaveLength(3);
    // The log is written in an effect, which can land after the rows are in the page.
    await waitFor(() => expect(mediaLog.historyShown)
      .toHaveBeenCalledWith(expect.objectContaining({ sittings: 3, days: 3, degraded: false })));
  });

  it('another person signs in: what the first was shown is gone at once, open or opened again', async () => {
    const { unmount } = renderView();
    await screen.findByTestId('history-sitting-0');
    historyAnswer = () => new Promise(() => {});
    act(() => setToken('for-the-second'));
    expect(screen.queryByTestId('history-sitting-0')).toBeNull();
    unmount();
    renderView();
    expect(screen.queryByTestId('history-sitting-0')).toBeNull();
    localStorage.clear();
  });

  it('twenty car songs are one row that opens to its songs', async () => {
    renderView();
    const row = await screen.findByTestId('history-sitting-0');
    expect(within(row).getByTestId('history-sitting-0-label')).toHaveTextContent('In the car');
    expect(within(row).getByTestId('history-sitting-0-line')).toHaveTextContent(/^Test Phone · 20 songs$/);
    // The times have their own column: the start, and under it the start of the last play.
    const time = within(row).getByTestId('history-sitting-0-time');
    expect([...time.children].map((el) => el.textContent)).toEqual(['8:28 AM', 'to 9:06']);
    // One picture stands for the sitting; its items show their own once it is open.
    expect(row.querySelectorAll('.history-picture')).toHaveLength(1);
    expect(screen.queryByTestId('history-sitting-0-items')).not.toBeInTheDocument();

    fireEvent.click(within(row).getByTestId('history-sitting-0-toggle'));
    const items = await screen.findByTestId('history-sitting-0-items');
    // Eight at a time: the rest are a press away (see the long sitting's test).
    expect(within(items).getAllByRole('listitem')).toHaveLength(8);
    expect(within(items).getByTestId('history-sitting-0-item-7')).toHaveTextContent('Song 7');
    expect(mediaLog.historySittingOpened).toHaveBeenCalledWith(expect.objectContaining({ kind: 'ambient', count: 20, position: 0 }));

    fireEvent.click(within(row).getByTestId('history-sitting-0-toggle'));
    expect(screen.queryByTestId('history-sitting-0-items')).not.toBeInTheDocument();
  });

  it('an item in an opened sitting has the full verbs, its play saying it came from History', async () => {
    renderView();
    fireEvent.click(await screen.findByTestId('history-sitting-0-toggle'));
    fireEvent.click(await screen.findByTestId('history-sitting-0-item-1-more'));
    fireEvent.click(await screen.findByTestId('history-sitting-0-item-1-verb-playNow'));
    expect(dispatchLeafVerb).toHaveBeenCalledWith('playNow', 'plex:song1', expect.objectContaining({ id: 'plex:song1' }),
      { entry: { point: 'history', position: 1 } });
  });

  it('an opened app sitting has no Play again; a media sitting does, and its people show as photos', async () => {
    renderView();
    const piano = await screen.findByTestId('history-sitting-1');
    expect(within(piano).getByTestId('history-sitting-1-label')).toHaveTextContent('Piano lesson · Person A');
    // A browser nobody named says that it is one.
    expect(within(piano).getByTestId('history-sitting-1-line')).toHaveTextContent(/^A browser · 2 episodes$/);
    fireEvent.click(within(piano).getByTestId('history-sitting-1-toggle'));
    await screen.findByTestId('history-sitting-1-items');
    expect(within(piano).queryByTestId('history-sitting-1-play')).not.toBeInTheDocument();
    const face = within(piano).getByTestId('history-faces').querySelector('img');
    expect(face).toHaveAttribute('src', '/static/img/users/user-a');
    expect(face).toHaveAttribute('alt', 'Person A');

    const film = screen.getByTestId('history-sitting-2');
    expect(within(film).getByTestId('history-sitting-2-line')).toHaveTextContent(/^Test TV · Film$/);
    expect(within(film).getByTestId('history-sitting-2-time')).toHaveTextContent(/^7:05 PM$/);
    // Play again is in the opened sitting, not on every row.
    expect(within(film).queryByTestId('history-sitting-2-play')).not.toBeInTheDocument();
    fireEvent.click(within(film).getByTestId('history-sitting-2-toggle'));
    expect(within(film).getByTestId('history-sitting-2-play')).toHaveTextContent('Play again');
    fireEvent.click(within(film).getByTestId('history-sitting-2-play'));
    expect(dispatchLeafVerb).toHaveBeenCalledWith('playNow', 'plex:film', expect.objectContaining({ id: 'plex:film' }),
      { entry: { point: 'history', position: 2 }, startAt: 0 });
  });

  it('a sitting of one item opens in place to Play again and Details, with no list repeating it and no third control', async () => {
    renderView();
    const film = await screen.findByTestId('history-sitting-2');
    fireEvent.click(within(film).getByTestId('history-sitting-2-toggle'));
    expect(within(film).queryAllByRole('listitem')).toHaveLength(0);
    expect(within(film).getByTestId('history-sitting-2-item-0-open')).toHaveTextContent('Details');
    // The item's own page has the verbs under More: in place there are two controls, not three.
    expect(within(film).queryByTestId('history-sitting-2-item-0-more')).not.toBeInTheDocument();
  });

  it('beside the list a sitting of one item also has the full verbs', async () => {
    const before = window.matchMedia;
    window.matchMedia = (query) => ({
      matches: query === '(min-width: 1100px)', media: query, onchange: null,
      addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
    });
    try {
      renderView();
      fireEvent.click(await screen.findByTestId('history-sitting-2-toggle'));
      const pane = screen.getByTestId('history-pane');
      expect(within(pane).getByTestId('history-sitting-2-item-0-open')).toHaveTextContent('Details');
      fireEvent.click(within(pane).getByTestId('history-sitting-2-item-0-more'));
      fireEvent.click(await screen.findByTestId('history-sitting-2-item-0-verb-playNow'));
      expect(dispatchLeafVerb).toHaveBeenCalledWith('playNow', 'plex:film', expect.objectContaining({ id: 'plex:film' }),
        { entry: { point: 'history', position: 0 } });
    } finally {
      window.matchMedia = before;
    }
  });

  it('an app\'s sitting of one item has nothing to play again: in place its row opens the item, beside the list Details is its one button', async () => {
    const lesson = { ...pianoSitting, count: 1, items: [pianoSitting.items[0]] };
    historyAnswer = () => Promise.resolve({ sittings: [lesson], degraded: false });
    const { unmount } = renderView();
    const toggle = await screen.findByTestId('history-sitting-0-toggle');
    expect(toggle).not.toHaveAttribute('aria-expanded');
    fireEvent.click(toggle);
    expect(dispatch).toHaveBeenCalledWith('plex:lesson1', expect.objectContaining({ id: 'plex:lesson1' }), { via: 'history' });
    expect(screen.getByTestId('history-sitting-0')).toHaveAttribute('data-open', 'false');
    expect(screen.queryByTestId('history-sitting-0-item-0-open')).not.toBeInTheDocument();
    expect(mediaLog.historySittingOpened).toHaveBeenCalledWith(expect.objectContaining({ kind: 'app', direct: true }));
    unmount();

    const before = window.matchMedia;
    window.matchMedia = (query) => ({
      matches: query === '(min-width: 1100px)', media: query, onchange: null,
      addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
    });
    try {
      renderView();
      const pane = await screen.findByTestId('history-pane');
      expect(within(pane).queryByTestId('history-sitting-0-play')).not.toBeInTheDocument();
      const details = within(pane).getByTestId('history-sitting-0-item-0-open');
      expect(details).toHaveTextContent('Details');
      expect(details.className).toMatch(/ds-touch--primary/);
    } finally {
      window.matchMedia = before;
    }
  });

  it('a long sitting shows eight items at a time, and a line under them moves on and back', async () => {
    renderView();
    fireEvent.click(await screen.findByTestId('history-sitting-0-toggle'));
    const row = screen.getByTestId('history-sitting-0');
    expect(within(row).getAllByRole('listitem')).toHaveLength(8);
    expect(within(row).queryByTestId('history-sitting-0-back')).not.toBeInTheDocument();
    const next = within(row).getByTestId('history-sitting-0-rest');
    expect(next).toHaveTextContent('9–16 of 20 songs');
    // When the last song began is beside the line: the last rows are not in sight.
    expect(next.parentElement).toHaveTextContent('to 9:06 AM');
    fireEvent.click(next);
    expect(within(row).getAllByRole('listitem')).toHaveLength(8);
    expect(within(row).getByTestId('history-sitting-0-item-8')).toHaveTextContent('Song 8');
    expect(within(row).queryByTestId('history-sitting-0-item-0')).not.toBeInTheDocument();
    fireEvent.click(within(row).getByTestId('history-sitting-0-rest'));
    // The last window holds what is left, and only leads back.
    expect(within(row).getAllByRole('listitem')).toHaveLength(4);
    expect(within(row).queryByTestId('history-sitting-0-rest')).not.toBeInTheDocument();
    expect(within(row).getByTestId('history-sitting-0-back')).toHaveTextContent('9–16');
    fireEvent.click(within(row).getByTestId('history-sitting-0-back'));
    expect(within(row).getByTestId('history-sitting-0-item-8')).toBeInTheDocument();
    // Play again still replays the whole sitting, not the window.
    fireEvent.click(within(row).getByTestId('history-sitting-0-play'));
    expect(playItemsAsQueue.mock.calls[0][0]).toHaveLength(20);
  });

  it('a sitting whose items share one cover opens as a numbered track list with no picture on a row', async () => {
    const album = { ...carSitting, id: 'fleet:test-speaker|a', label: 'Music', surface: 'speaker', count: 4,
      items: carSongs.slice(0, 4).map((song, i) => ({ ...song, thumbnail: i < 3 ? '/thumb/album.jpg' : null, grandparentTitle: i < 3 ? 'Band A' : undefined })) };
    expect(sharedCover(album)).toBe('/thumb/album.jpg');
    expect(sharedFrom(album)).toBe('Band A');
    expect(sharedCover(carSitting)).toBe(null);
    expect(sharedCover(filmSitting)).toBe(null);
    historyAnswer = () => Promise.resolve({ sittings: [album], degraded: false });
    renderView();
    fireEvent.click(await screen.findByTestId('history-sitting-0-toggle'));
    const row = screen.getByTestId('history-sitting-0');
    const items = within(row).getByTestId('history-sitting-0-items');
    expect(items).toHaveAttribute('data-tracks', 'true');
    expect(items.querySelectorAll('img')).toHaveLength(0);
    expect([...items.querySelectorAll('.history-item-no')].map((el) => el.textContent)).toEqual(['1', '2', '3', '4']);
    const first = within(row).getByTestId('history-sitting-0-item-0');
    expect(first.querySelector('.history-time')).toHaveTextContent(clockLabel(carSongs[0].startedAt));
    // Who they are all by is said once, beside Play again, not on every row.
    expect(first).not.toHaveTextContent('Band A');
    expect(within(row).getByTestId('history-sitting-0-about')).toHaveTextContent('Band A');
    // The cover is on the sitting's own row, once.
    expect(row.querySelectorAll('img')).toHaveLength(1);
  });

  it('the car sitting\'s Play again replays its own songs as one queue, in played order', async () => {
    renderView();
    fireEvent.click(await screen.findByTestId('history-sitting-0-toggle'));
    fireEvent.click(within(await screen.findByTestId('history-sitting-0')).getByTestId('history-sitting-0-play'));
    expect(playItemsAsQueue).toHaveBeenCalledTimes(1);
    const [items, opts] = playItemsAsQueue.mock.calls[0];
    expect(items.map((i) => i.id)).toEqual(carSongs.map((s) => s.contentId));
    expect(items.every((i) => i.itemType === 'leaf')).toBe(true);
    expect(opts).toEqual({ entry: { point: 'history', position: 0 }, startAt: 0 });
    expect(dispatchLeafVerb).not.toHaveBeenCalled();
  });

  it('an FHE sitting replays the clips it played, never the list id', async () => {
    const fhe = {
      id: 'fleet:test-tv|f', deviceId: 'fleet:test-tv', kind: 'occasion', surface: 'screen-menu',
      launchedFrom: { kind: 'list', id: 'menu:fhe', name: 'Family Home Evening' }, origin: null,
      startedAt: localAt(0, 19, 0), lastStartedAt: localAt(0, 19, 20), count: 2, label: 'Family Home Evening', audience: [],
      items: [
        { contentId: 'plex:clip2', title: 'Clip B', thumbnail: null, type: 'clip', startedAt: localAt(0, 19, 0) },
        { contentId: 'plex:clip1', title: 'Clip A', thumbnail: null, type: 'clip', startedAt: localAt(0, 19, 20) },
      ],
    };
    historyAnswer = () => Promise.resolve({ sittings: [fhe], degraded: false });
    renderView();
    fireEvent.click(await screen.findByTestId('history-sitting-0-toggle'));
    fireEvent.click(await screen.findByTestId('history-sitting-0-play'));
    expect(playItemsAsQueue.mock.calls[0][0].map((i) => i.id)).toEqual(['plex:clip2', 'plex:clip1']);
    const sent = JSON.stringify([playItemsAsQueue.mock.calls, playContainerAsQueue.mock.calls, dispatchLeafVerb.mock.calls, dispatch.mock.calls]);
    expect(sent).not.toContain('menu:fhe');
  });

  it('a show\'s sitting left in the middle of an episode resumes that one; else all of it plays again, in order', async () => {
    const ep = (n, minute) => ({ contentId: `plex:ep${n}`, title: `Episode ${n}`, thumbnail: null, type: 'episode',
      startedAt: localAt(0, 18, minute), parentId: 'plex:s1', grandparentId: 'plex:show' });
    const show = {
      id: 'fleet:test-tv|s', deviceId: 'fleet:test-tv', kind: 'media', surface: 'media', launchedFrom: null, origin: null,
      startedAt: localAt(0, 18, 0), lastStartedAt: localAt(0, 18, 50), count: 3, label: 'Show A', audience: [],
      items: [ep(1, 0), ep(2, 25), ep(3, 50)],
    };
    const left = { ...show, items: [ep(1, 0), ep(2, 25), { ...ep(3, 50), place: { playhead: 600, duration: 1200, finished: false } }] };
    historyAnswer = () => Promise.resolve({ sittings: [left], degraded: false });
    const { unmount } = renderView();
    fireEvent.click(await screen.findByTestId('history-sitting-0-toggle'));
    fireEvent.click(await screen.findByTestId('history-sitting-0-play'));
    expect(playItemsAsQueue).not.toHaveBeenCalled();
    expect(dispatchLeafVerb).toHaveBeenCalledWith('playNow', 'plex:ep3', expect.objectContaining({ id: 'plex:ep3', itemType: 'leaf' }),
      { entry: { point: 'history', position: 0 }, startAt: 600 });
    unmount();
    resetApiResourceCache();
    historyAnswer = () => Promise.resolve({ sittings: [show], degraded: false });
    renderView();
    fireEvent.click(await screen.findByTestId('history-sitting-0-toggle'));
    fireEvent.click(await screen.findByTestId('history-sitting-0-play'));
    expect(playItemsAsQueue.mock.calls[0][0].map((i) => i.id)).toEqual(['plex:ep1', 'plex:ep2', 'plex:ep3']);
  });

  it('a book is gone on with and listened to again', async () => {
    const at = (place) => ({ ...filmSitting, label: 'Book A', items: [{ ...filmSitting.items[0], title: 'Book A', type: 'audiobook', place }] });
    for (const [playhead, words, name] of [[2400, 'Continue', 'Continue Book A'], [0, 'Listen again', 'Listen to Book A again']]) {
      resetApiResourceCache();
      historyAnswer = () => Promise.resolve({ sittings: [at({ playhead, duration: 3000, finished: false })], degraded: false });
      const { unmount } = renderView();
      fireEvent.click(await screen.findByTestId('history-sitting-0-toggle'));
      expect(screen.getByTestId('history-sitting-0-play')).toHaveTextContent(words);
      expect(screen.getByTestId('history-sitting-0-play')).toHaveAccessibleName(name);
      unmount();
    }
  });

  it('something left unfinished is resumed where it was left; something finished is played again from the start', async () => {
    const at = (place) => ({ ...filmSitting, items: [{ ...filmSitting.items[0], place }] });
    historyAnswer = () => Promise.resolve({ sittings: [at({ playhead: 2400, duration: 3000, finished: false })], degraded: false });
    const { unmount } = renderView();
    fireEvent.click(await screen.findByTestId('history-sitting-0-toggle'));
    expect(screen.getByTestId('history-sitting-0-line')).toHaveTextContent('Stopped 10 min before the end');
    expect(screen.getByTestId('history-sitting-0-play')).toHaveTextContent('Resume');
    expect(screen.getByTestId('history-sitting-0-play')).toHaveAccessibleName('Resume Film A');
    fireEvent.click(screen.getByTestId('history-sitting-0-play'));
    expect(dispatchLeafVerb).toHaveBeenLastCalledWith('playNow', 'plex:film', expect.anything(), { entry: { point: 'history', position: 0 }, startAt: 2400 });
    unmount();
    resetApiResourceCache();
    historyAnswer = () => Promise.resolve({ sittings: [at({ playhead: 2990, duration: 3000, finished: true })], degraded: false });
    renderView();
    fireEvent.click(await screen.findByTestId('history-sitting-0-toggle'));
    expect(screen.getByTestId('history-sitting-0-line')).toHaveTextContent('Finished');
    expect(screen.getByTestId('history-sitting-0-play')).toHaveTextContent('Play again');
    fireEvent.click(screen.getByTestId('history-sitting-0-play'));
    expect(dispatchLeafVerb).toHaveBeenLastCalledWith('playNow', 'plex:film', expect.anything(), { entry: { point: 'history', position: 0 }, startAt: 0 });
  });

  it('a device chosen shows only what played on it, with no empty days, and asks the server nothing', async () => {
    renderView();
    await screen.findByTestId('history-sitting-0');
    const filter = screen.getByRole('combobox', { name: 'Played on' });
    expect(within(filter).getAllByRole('option').map((option) => option.textContent)).toEqual(['Every device', 'Test Phone', 'Test TV', 'A browser']);
    const asked = () => apiMock.mock.calls.filter(([path]) => path === HISTORY).length;
    const before = asked();
    fireEvent.change(filter, { target: { value: 'Test TV' } });
    expect(screen.getAllByTestId(/^history-sitting-\d+$/)).toHaveLength(1);
    expect(screen.getByTestId('history-sitting-0-label')).toHaveTextContent('Film A');
    expect(screen.queryByRole('heading', { name: 'Today' })).toBeNull();
    fireEvent.change(filter, { target: { value: 'A browser' } });
    expect(screen.getByTestId('history-sitting-0-line')).toHaveTextContent('A browser');
    fireEvent.change(filter, { target: { value: '' } });
    expect(screen.getAllByTestId(/^history-sitting-\d+$/)).toHaveLength(3);
    expect(asked()).toBe(before);
  });

  it('a chosen device that has gone from the list says so by name, and stays chosen', async () => {
    renderView();
    await screen.findByTestId('history-sitting-0');
    fireEvent.change(screen.getByRole('combobox', { name: 'Played on' }), { target: { value: 'Test TV' } });
    historyAnswer = () => Promise.resolve({ sittings: [carSitting, pianoSitting], degraded: false });
    act(() => invalidateApiResources((path) => path === HISTORY));
    expect(await screen.findByTestId('history-empty')).toHaveTextContent('Nothing played on Test TV in the last 14 days.');
    expect(screen.getByRole('combobox', { name: 'Played on' })).toHaveValue('Test TV');
  });

  it('when the server had more than it sent, a chosen device is asked for by itself', async () => {
    const kitchen = { ...filmSitting, id: 'fleet:test-kitchen|z', deviceId: 'fleet:test-kitchen', label: 'Film B', items: [{ ...filmSitting.items[0], title: 'Film B', contentId: 'plex:film-b' }] };
    let answer;
    const asked = [];
    historyAnswer = (path) => {
      asked.push(path);
      return path === HISTORY ? Promise.resolve({ sittings: [carSitting, filmSitting], devices: ['fleet:test-phone', 'fleet:test-tv', 'fleet:test-kitchen'], more: true, degraded: false })
        : new Promise((resolve) => { answer = resolve; });
    };
    renderView();
    await screen.findByTestId('history-sitting-0');
    fireEvent.change(screen.getByRole('combobox', { name: 'Played on' }), { target: { value: 'Test Kitchen' } });
    expect(await screen.findByTestId('history-loading')).toBeInTheDocument();
    expect(screen.queryByTestId('history-empty')).toBeNull();
    expect(asked.at(-1)).toBe(`${HISTORY}&devices=fleet%3Atest-kitchen`);
    await act(async () => answer({ sittings: [kitchen], devices: ['fleet:test-kitchen'], more: false, degraded: false }));
    expect(screen.getByTestId('history-sitting-0-label')).toHaveTextContent('Film B');
    // Another device's newest are shown while the rest of them are read.
    fireEvent.change(screen.getByRole('combobox', { name: 'Played on' }), { target: { value: 'Test TV' } });
    expect(screen.getByTestId('history-sitting-0-label')).toHaveTextContent('Film A');
    expect(asked.at(-1)).toBe(`${HISTORY}&devices=fleet%3Atest-tv`);
  });

  it('an item that is on a device now says so', async () => {
    const on = (now) => ({ ...filmSitting, items: [{ ...filmSitting.items[0], now, place: { playhead: 2400, duration: 3000, finished: false } }] });
    historyAnswer = () => Promise.resolve({ sittings: [on('playing')], degraded: false });
    const { unmount } = renderView();
    expect(await screen.findByTestId('history-sitting-0-line')).toHaveTextContent(/Playing now$/);
    unmount();
    resetApiResourceCache();
    historyAnswer = () => Promise.resolve({ sittings: [on('paused')], degraded: false });
    renderView();
    expect(await screen.findByTestId('history-sitting-0-line')).toHaveTextContent(/Paused now$/);
  });

  it('one device is no choice: no filter, and its place is kept while the list is read', async () => {
    historyAnswer = () => Promise.resolve({ sittings: [filmSitting], degraded: false });
    renderView();
    expect(document.querySelector('.history-head .history-filter')).toHaveAttribute('aria-hidden', 'true');
    await screen.findByTestId('history-sitting-0');
    expect(screen.queryByRole('combobox', { name: 'Played on' })).toBeNull();
  });

  it('a mixed media sitting (a film and an episode) replays both as a queue', async () => {
    const mixed = {
      id: 'fleet:test-tv|m', deviceId: 'fleet:test-tv', kind: 'media', surface: 'media', launchedFrom: null, origin: null,
      startedAt: localAt(0, 13, 0), lastStartedAt: localAt(0, 13, 40), count: 2, label: 'Film A', audience: [],
      items: [
        { contentId: 'plex:film', title: 'Film A', thumbnail: null, type: 'movie', startedAt: localAt(0, 13, 0) },
        { contentId: 'plex:ep9', title: 'Episode 9', thumbnail: null, type: 'episode', startedAt: localAt(0, 13, 40), grandparentId: 'plex:show' },
      ],
    };
    historyAnswer = () => Promise.resolve({ sittings: [mixed], degraded: false });
    renderView();
    fireEvent.click(await screen.findByTestId('history-sitting-0-toggle'));
    fireEvent.click(await screen.findByTestId('history-sitting-0-play'));
    expect(playItemsAsQueue.mock.calls[0][0].map((i) => i.id)).toEqual(['plex:film', 'plex:ep9']);
  });

  it('days and times are the household\'s, not this browser\'s', async () => {
    const before = process.env.TZ;
    process.env.TZ = 'America/Los_Angeles';
    try {
      // 10:30 UTC is 2:30 AM in the browser's zone and 12:30 AM the next day in the household's (UTC+14).
      const now = new Date();
      const utcDay = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 2, 10, 30)).toISOString();
      const householdDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Pacific/Kiritimati', year: 'numeric', month: '2-digit', day: '2-digit' })
        .format(new Date(utcDay));
      const film = { ...filmSitting, startedAt: utcDay, lastStartedAt: utcDay, localTime: `${householdDate} 00:30:00`,
        items: [{ ...filmSitting.items[0], startedAt: utcDay }] };
      historyAnswer = () => Promise.resolve({ sittings: [film], tz: 'Pacific/Kiritimati', degraded: false });
      renderView();
      const row = await screen.findByTestId('history-sitting-0');
      expect(within(row).getByTestId('history-sitting-0-time')).toHaveTextContent(/^12:30 AM$/);
      // The day heading is the household date of `localTime`, a day after the browser's date for this start.
      expect(screen.getByTestId(`history-day-${householdDate}`)).toBeInTheDocument();
    } finally {
      process.env.TZ = before;
    }
  });

  it('reads once more, about 10 s later, when the answer was degraded; never twice', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      historyAnswer = () => Promise.resolve({ sittings: [filmSitting], degraded: true });
      renderView();
      await screen.findByTestId('history-sitting-0');
      const reads = () => apiMock.mock.calls.filter((c) => c[0] === HISTORY).length;
      expect(reads()).toBe(1);
      await vi.advanceTimersByTimeAsync(10_500);
      await waitFor(() => expect(reads()).toBe(2));
      await vi.advanceTimersByTimeAsync(30_000);
      expect(reads()).toBe(2);
      expect(mediaLog.householdDegradedReload).toHaveBeenCalledWith(expect.objectContaining({ resource: HISTORY }));
    } finally {
      vi.useRealTimers();
    }
  });

  it('says what will show up here when nothing has played', async () => {
    historyAnswer = () => Promise.resolve({ sittings: [], degraded: false });
    renderView();
    expect(await screen.findByTestId('history-empty')).toHaveTextContent('Things played on any device will show up here.');
  });

  it.each([[401, /^Sign in to see historySign in$/], [403, /^This browser can’t see history$/]])('a refused read (%s) is not a failed one', async (status, said) => {
    historyAnswer = () => Promise.reject(Object.assign(new Error('no'), { status }));
    renderView();
    expect(within(await screen.findByTestId('history-error')).getByRole('alert')).toHaveTextContent(said);
  });

  it('a failed read keeps the space with Retry, and Retry reads again', async () => {
    historyAnswer = () => Promise.reject(new Error('HTTP 500: boom'));
    renderView();
    const error = await screen.findByTestId('history-error');
    expect(error).toHaveTextContent('Couldn’t load history');
    expect(error).not.toHaveTextContent('boom');
    expect(error.querySelectorAll('.history-sitting')).not.toHaveLength(0);
    expect(screen.queryByTestId('history-empty')).toBeNull();
    historyAnswer = () => Promise.resolve({ sittings: [filmSitting], degraded: false });
    fireEvent.click(within(error).getByRole('button', { name: 'Retry' }));
    expect(await screen.findByTestId('history-sitting-0')).toHaveTextContent('Film A');
  });

  it('holds the shape of a day while the first read is in flight, under the heading of the page', async () => {
    let resolve;
    historyAnswer = () => new Promise((r) => { resolve = r; });
    renderView();
    const slot = screen.getByTestId('history-loading');
    expect(screen.getByRole('heading', { name: 'History' })).toBeInTheDocument();
    expect(slot.querySelectorAll('.history-sitting-main .history-picture')).toHaveLength(8);
    expect(slot.querySelectorAll('button, a')).toHaveLength(0);
    resolve({ sittings: [], degraded: false });
    await screen.findByTestId('history-empty');
  });

  it('rows from before play contexts (null kind, no title, no label) read as words', async () => {
    const old = {
      id: 'fleet:test-tv|z', deviceId: 'fleet:test-tv', kind: null, surface: null, launchedFrom: null, origin: 'test-tv',
      startedAt: localAt(2, 10, 0), lastStartedAt: localAt(2, 10, 30), count: 2, label: null, audience: undefined,
      items: [
        { contentId: 'plex:1', title: null, thumbnail: null, type: null, startedAt: localAt(2, 10, 0) },
        { contentId: 'plex:2', title: 'plex:2', thumbnail: null, type: null, startedAt: localAt(2, 10, 30) },
      ],
    };
    historyAnswer = () => Promise.resolve({ sittings: [old, { bogus: true }], degraded: true });
    renderView();
    const row = await screen.findByTestId('history-sitting-0');
    fireEvent.click(within(row).getByTestId('history-sitting-0-toggle'));
    await screen.findByTestId('history-sitting-0-items');
    expect(row).toHaveTextContent('Something played');
    expect(row).toHaveTextContent('2 plays');
    expect(screen.getByTestId('history-view').textContent).not.toMatch(/undefined|null|NaN/);
    expect(within(row).queryByTestId('history-sitting-0-play')).not.toBeInTheDocument();
  });

  it('a picture that will not load gives way to the icon for the sitting\'s kind', async () => {
    renderView();
    const film = await screen.findByTestId('history-sitting-2');
    fireEvent.error(film.querySelector('.history-picture img'));
    expect(film.querySelector('.history-picture img')).toBeNull();
    expect(film.querySelector('.history-picture svg')).not.toBeNull();
  });

  it('every sitting\'s picture has one frame, and an opened sitting\'s items one of their own', async () => {
    const art = (shape) => ({ thumbnail: `/thumb/${shape}.jpg`, art: { url: `/thumb/${shape}.jpg`, shape } });
    historyAnswer = () => Promise.resolve({ degraded: false, sittings: [
      { ...filmSitting, items: [{ ...filmSitting.items[0], ...art('tall') }] },
      { ...carSitting, items: carSongs.slice(0, 3).map((song, i) => ({ ...song, ...art('square'), thumbnail: `/thumb/s${i}.jpg` })) },
    ] });
    renderView();
    const rows = await screen.findAllByTestId(/^history-sitting-\d+-toggle$/);
    const frames = rows.map((row) => row.querySelector('.art-frame'));
    expect(frames.map((f) => f.getAttribute('data-art-frame'))).toEqual(['square', 'square']);
    expect(frames[0].closest('[data-art-mix]')).toHaveAttribute('data-art-mix', 'mixed');
    fireEvent.click(rows.find((row) => row.textContent.includes('In the car')));
    expect(document.querySelector('.history-set')).toHaveAttribute('data-art-mix', 'uniform');
  });

  it('a picture that has not loaded yet shows the kind\'s icon, never a blank square', async () => {
    renderView();
    const film = await screen.findByTestId('history-sitting-2');
    const picture = film.querySelector('.history-picture');
    expect(picture.querySelector('svg')).not.toBeNull();
    fireEvent.load(picture.querySelector('img'));
    expect(picture.querySelector('svg')).toBeNull();
  });

  it('on a wide screen a failure keeps the space of the pane too, with one message and one Retry', async () => {
    const before = window.matchMedia;
    window.matchMedia = (query) => ({ matches: true, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
    try {
      apiMock.mockRejectedValue(new Error('down'));
      renderView();
      await screen.findByTestId('history-error');
      expect(document.querySelector('.history-pane')).not.toBeNull();
      expect(screen.getAllByRole('alert')).toHaveLength(1);
      expect(screen.getAllByRole('button', { name: 'Retry' })).toHaveLength(1);
    } finally { window.matchMedia = before; }
  });

  it('on a wide screen the newest sitting is open beside the list, and a press moves the pane to another', async () => {
    const before = window.matchMedia;
    window.matchMedia = (query) => ({
      matches: query === '(min-width: 1100px)', media: query, onchange: null,
      addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
    });
    try {
      renderView();
      const pane = await screen.findByTestId('history-pane');
      expect(within(pane).getByRole('heading', { level: 2 })).toHaveTextContent('In the car');
      expect(within(pane).getAllByRole('listitem')).toHaveLength(8);
      expect(screen.getByTestId('history-sitting-0')).toHaveAttribute('data-open', 'true');
      // Shown, not chosen: nothing is logged until someone opens a sitting.
      expect(mediaLog.historySittingOpened).not.toHaveBeenCalled();
      // The row itself does not grow: its items are in the pane only.
      expect(within(screen.getByTestId('history-sitting-0')).queryByTestId('history-sitting-0-items')).not.toBeInTheDocument();

      fireEvent.click(screen.getByTestId('history-sitting-2-toggle'));
      expect(within(screen.getByTestId('history-pane')).getByRole('heading', { level: 2 })).toHaveTextContent('Film A');
      expect(mediaLog.historySittingOpened).toHaveBeenCalledWith(expect.objectContaining({ kind: 'media', position: 2 }));
      // A second press leaves it open: the pane is never empty.
      fireEvent.click(screen.getByTestId('history-sitting-2-toggle'));
      expect(screen.getByTestId('history-sitting-2')).toHaveAttribute('data-open', 'true');
      fireEvent.click(within(screen.getByTestId('history-pane')).getByTestId('history-sitting-2-play'));
      expect(dispatchLeafVerb).toHaveBeenCalledWith('playNow', 'plex:film', expect.objectContaining({ id: 'plex:film' }),
        { entry: { point: 'history', position: 2 }, startAt: 0 });
    } finally {
      window.matchMedia = before;
    }
  });

  it('on a phone the newest day is always headed by its part, and the shape before it holds that line', async () => {
    const before = window.matchMedia;
    window.matchMedia = (query) => ({ matches: query === '(max-width: 767px)', media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
    try {
      let answer;
      historyAnswer = () => new Promise((resolve) => { answer = resolve; });
      renderView();
      expect((await screen.findByTestId('history-loading')).querySelectorAll('.history-part')).toHaveLength(1);
      await act(async () => answer({ sittings: [carSitting, pianoSitting], degraded: false }));
      expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['Morning']);
    } finally { window.matchMedia = before; }
  });

  it('on a phone a day is headed by its parts, and an opened sitting\'s items carry their time in the support line', async () => {
    const before = window.matchMedia;
    window.matchMedia = (query) => ({
      matches: query === '(max-width: 767px)', media: query, onchange: null,
      addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
    });
    try {
      const evening = { ...filmSitting, id: 'fleet:test-tv|today', startedAt: localAt(0, 19, 5), lastStartedAt: localAt(0, 19, 5),
        items: [{ ...filmSitting.items[0], startedAt: localAt(0, 19, 5) }] };
      historyAnswer = () => Promise.resolve({ sittings: [evening, carSitting, pianoSitting], degraded: false });
      renderView();
      await screen.findByTestId('history-sitting-0');
      const today = screen.getAllByRole('region')[0];
      // Today ran through an evening and a morning: two headings, newest first. Yesterday had one part: none.
      expect(within(today).getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['Evening', 'Morning']);
      expect(screen.getAllByRole('heading', { level: 3 })).toHaveLength(2);
      // Positions still count down the whole list.
      expect(screen.getByTestId('history-sitting-1')).toHaveTextContent('In the car');
      expect(screen.getByTestId('history-sitting-2')).toHaveTextContent('Piano lesson');

      fireEvent.click(screen.getByTestId('history-sitting-1-toggle'));
      const first = await screen.findByTestId('history-sitting-1-item-0');
      expect(first.querySelector('.history-time')).toBeNull();
      expect(first.querySelector('.history-meta')).toHaveTextContent(clockLabel(carSongs[0].startedAt));
    } finally {
      window.matchMedia = before;
    }
  });

  it('on a phone a run of music named by its first song says only where it played; opened, the count is beside Play again', async () => {
    const before = window.matchMedia;
    window.matchMedia = (query) => ({
      matches: query === '(max-width: 767px)', media: query, onchange: null,
      addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
    });
    try {
      const music = { ...carSitting, id: 'fleet:test-phone|m', label: 'Music', surface: 'speaker', count: 3, items: carSongs.slice(0, 3) };
      historyAnswer = () => Promise.resolve({ sittings: [music], degraded: false });
      renderView();
      const row = await screen.findByTestId('history-sitting-0');
      expect(within(row).getByTestId('history-sitting-0-label')).toHaveTextContent('Song 0');
      expect(row).toHaveTextContent('+2');
      expect(within(row).getByTestId('history-sitting-0-line')).toHaveTextContent(/^Test Phone$/);
      fireEvent.click(within(row).getByTestId('history-sitting-0-toggle'));
      expect(within(row).getByTestId('history-sitting-0-about')).toHaveTextContent(/^3 songs$/);
    } finally {
      window.matchMedia = before;
    }
  });

  it('an item\'s picture that will not load gives way to the icon for its sitting\'s kind', async () => {
    renderView();
    fireEvent.click(await screen.findByTestId('history-sitting-0-toggle'));
    const first = await screen.findByTestId('history-sitting-0-item-0');
    fireEvent.error(first.querySelector('.history-item-thumb img'));
    expect(first.querySelector('.history-item-thumb img')).toBeNull();
    expect(first.querySelector('.history-item-thumb svg')).not.toBeNull();
    // An item with no picture has the icon from the start, never an empty square.
    expect(screen.getByTestId('history-sitting-0-item-5').querySelector('.history-item-thumb svg')).not.toBeNull();
  });
});

describe('historyModel', () => {
  it('a sitting belongs to the part of the day it started in, in the household\'s zone', () => {
    const at = (h) => ({ startedAt: `2026-12-01T${String(h).padStart(2, '0')}:30:00Z` });
    expect([23, 21, 20, 17, 16, 12, 11, 5, 4, 0].map((h) => partOfDay(at(h), 'UTC').label)).toEqual(
      ['Night', 'Night', 'Evening', 'Evening', 'Afternoon', 'Afternoon', 'Morning', 'Morning', 'Early morning', 'Early morning']);
    expect(partOfDay(at(10), 'Pacific/Kiritimati').label).toBe('Early morning'); // 12:30 AM there
    expect(partOfDay({}, 'UTC')).toBe(null);
    const parts = groupByPart([at(22), at(21), at(18), {}, at(9)], 'UTC');
    expect(parts.map((part) => [part.label, part.sittings.length])).toEqual([['Night', 2], ['Evening', 2], ['Morning', 1]]);
    expect(groupByPart(null, 'UTC')).toEqual([]);
  });
  it('spans read as one clock when they share a half of the day, two when they cross it', () => {
    const at = (h, m) => new Date(2026, 11, 1, h, m).toISOString();
    expect(spanLabel(at(8, 28), at(9, 8))).toBe('8:28 to 9:08 AM');
    expect(spanLabel(at(11, 40), at(12, 10))).toBe('11:40 AM to 12:10 PM');
    expect(spanLabel(at(8, 28), at(8, 28))).toBe('8:28 AM');
    expect(spanLabel(null, null)).toBe(null);
  });
  it('counts by the kind of item, else "plays"', () => {
    expect(countLabel({ count: 1, items: [{ type: 'track' }] })).toBe('1 song');
    expect(countLabel({ count: 3, items: [{ type: 'episode' }] })).toBe('3 episodes');
    expect(countLabel({ count: 2, items: [{ type: 'track' }, { type: 'movie' }] })).toBe('2 plays');
    expect(countLabel({ count: 2, items: [{ type: null }, {}] })).toBe('2 plays');
    // An item with no kind does not hide what the rest are; a file name says what it is.
    expect(countLabel({ count: 6, items: [{ type: 'video' }, { type: null }] })).toBe('6 videos');
    expect(countLabel({ count: 2, items: [{ type: null, title: '2020-12-18 15.57.16.mp4' }, { title: 'clip.MOV' }] })).toBe('2 videos');
  });
  it('a recording known only by its file name reads as words, never the file name', () => {
    expect(itemTitle({ contentId: 'immich:a', title: '2022-12-24 Christmas Message.mp4' })).toBe('Christmas Message');
    expect(itemTitle({ contentId: 'immich:b', title: '2020-12-18 15.57.16.mp4' })).toBe('Dec 18, 2020, 3:57 PM');
    expect(itemTitle({ contentId: 'files:news/20261222.mp4', title: '20261222' })).toBe('Dec 22, 2026');
    expect(itemTitle({ contentId: 'plex:1', title: '2001: A Space Odyssey' })).toBe('2001: A Space Odyssey');
    expect(itemTitle({ contentId: 'plex:2', title: '1986 - The Nativity - Luke II' })).toBe('1986 - The Nativity - Luke II');
    expect(itemTitle({ contentId: 'plex:3', title: 'plex:3', type: 'track' })).toMatch(/^Untitled/);
  });
  it('background music is named by its first song, a nameless list by the words of its key', () => {
    const songs = [{ contentId: 'plex:1', title: 'Song A', type: 'track' }, { contentId: 'plex:2', title: 'Song B', type: 'track' }];
    const music = { kind: 'ambient', label: 'Music', count: 5, items: songs };
    expect(sittingTitle(music)).toBe('Song A');
    expect(sittingMore(music)).toBe(4);
    expect(sittingTitle({ kind: 'ambient', label: 'In the car', count: 2, items: songs })).toBe('In the car');
    expect(sittingMore({ kind: 'ambient', label: 'In the car', count: 2, items: songs })).toBe(0);
    expect(sittingTitle({ kind: 'ambient', label: 'Music', count: 1, items: [{ contentId: 'plex:9', title: '', type: 'track' }] })).toBe('Music');
    const list = (id) => ({ kind: 'occasion', label: 'A household list', launchedFrom: { kind: 'query', id, name: null }, items: [] });
    expect(sittingTitle(list('query:christmas-lookback-long'))).toBe('Christmas lookback long');
    expect(sittingTitle(list('plex:12345'))).toBe('A household list');
    expect(sittingTitle({ kind: 'occasion', label: 'Family Home Evening', launchedFrom: { id: 'menu:fhe' }, items: [] })).toBe('Family Home Evening');
  });
  it('the time column: the start, then "to" the last play\'s start, with its half of the day only when that differs', () => {
    const at = (h, m) => new Date(2026, 11, 1, h, m).toISOString();
    expect(sittingTimes({ startedAt: at(8, 28), lastStartedAt: at(9, 8) })).toEqual({ start: '8:28 AM', end: 'to 9:08' });
    expect(sittingTimes({ startedAt: at(11, 58), lastStartedAt: at(13, 50) })).toEqual({ start: '11:58 AM', end: 'to 1:50 PM' });
    expect(sittingTimes({ startedAt: at(8, 28), lastStartedAt: at(8, 28) })).toEqual({ start: '8:28 AM', end: null });
    expect(sittingTimes({ startedAt: 'nope' })).toBe(null);
  });
  it('a day reads down the clock by when each sitting started, and Today carries its date', () => {
    const now = new Date(2026, 11, 1, 23, 0);
    const at = (h) => new Date(2026, 11, 1, h, 0).toISOString();
    // The server orders by the last play; a long sitting that began earlier comes first there.
    const [day] = groupByDay([{ id: 'long', startedAt: at(8), items: [] }, { id: 'late', startedAt: at(10), items: [] }], { now });
    expect(day.sittings.map((s) => s.id)).toEqual(['late', 'long']);
    expect(day).toMatchObject({ label: 'Today', date: 'Tuesday, December 1' });
  });
  it('the support line: one item says what it is or who it is from, never the name twice', () => {
    const nameFor = (id) => (id.startsWith('browser:') ? 'a browser' : 'Test TV');
    const song = { contentId: 'plex:1', title: 'Song A', type: 'track', grandparentTitle: 'Band A' };
    expect(sittingWhereLine({ deviceId: 'fleet:tv', kind: 'ambient', label: 'Music', count: 1, items: [song] }, nameFor)).toBe('Test TV · Band A');
    expect(sittingWhereLine({ deviceId: 'fleet:tv', kind: 'app', label: 'Workout', count: 1, items: [song] }, nameFor)).toBe('Test TV · Song A');
    expect(sittingWhereLine({ deviceId: 'browser:x', kind: 'app', label: 'Workout', count: 1, items: [song] }, nameFor)).toBe('A browser · Song A');
  });
  it('a sitting with no start reads under "Earlier"; no screen name leaves the screen out', () => {
    expect(groupByDay([{ startedAt: 'nope', items: [] }])[0].label).toBe('Earlier');
    expect(sittingWhereLine({ count: 1, label: 'Film A', startedAt: null, items: [{ contentId: 'x', title: 'Film A' }] }, () => null)).toBe('');
  });
  it('one item says its place in the series, or its kind, and how far it got when that is known', () => {
    const one = (item, label = item.title) => sittingWhereLine({ deviceId: 'fleet:tv', kind: 'media', label, count: 1, items: [{ contentId: 'plex:1', ...item }] }, () => 'Test TV');
    const place = { playhead: 2400, duration: 3000, finished: false };
    expect(one({ title: 'Film A', type: 'movie', place })).toBe('Test TV · Film · Stopped 10 min before the end');
    expect(one({ title: 'Film A', type: 'movie', place: { playhead: 2990, duration: 3000, finished: true } })).toBe('Test TV · Film · Finished');
    expect(sittingWhereLine({ deviceId: 'fleet:tv', kind: 'media', label: 'Film A', count: 1, items: [{ contentId: 'plex:1', title: 'Film A', type: 'movie', place: { ...place, deviceId: 'fleet:den' } }] },
      (id) => (id === 'fleet:den' ? 'Den TV' : 'Test TV'))).toBe('Test TV · Film · Stopped 10 min before the end on Den TV');
    expect(one({ title: 'Film A', type: 'movie' })).toBe('Test TV · Film');
    expect(one({ title: 'The Pilot', type: 'episode', parentIndex: 2, itemIndex: 4, grandparentTitle: 'Show A' }, 'Show A')).toBe('Test TV · S2 E4 · The Pilot');
  });
  it('a play starts where it was left when it was left, and at the start when it was finished or nothing is known', () => {
    expect(playStart({ place: { playhead: 1200, duration: 3000, finished: false } })).toEqual({ startAt: 1200 });
    expect(playStart({ place: { playhead: 2990, duration: 3000, finished: true } })).toEqual({ startAt: 0 });
    expect(playStart({ place: { playhead: 0, duration: 3000, finished: false } })).toEqual({ startAt: 0 });
    expect(playStart({})).toEqual({ startAt: 0 });
    // A chapter starts at itself: its place is in the whole recording.
    const chapter = { contentId: 'plex:9#4', title: 'Carol', type: 'movie', segment: { start: 928, end: 1100 }, place: { playhead: 1000, duration: 5000, finished: false } };
    expect(sittingPlayTarget({ kind: 'media', items: [chapter] })).toMatchObject({ mode: 'continue', item: { id: 'plex:9#4', segment: chapter.segment }, start: { startAt: 0 } });
    expect(sittingPlayTarget({ kind: 'occasion', items: [chapter, { contentId: 'plex:2' }] })).toMatchObject({ mode: 'queue', items: [{ segment: chapter.segment }, { id: 'plex:2' }] });
  });
  it('a place on this browser or on one nobody named reads as part of the sentence', () => {
    const on = (name) => placeWords({ place: { playhead: 2400, duration: 3000, finished: false, deviceId: 'browser:x' } }, () => name);
    expect(on('This browser')).toBe('Stopped 10 min before the end on this browser');
    expect(on('A browser')).toBe('Stopped 10 min before the end on a browser');
    expect(on(null)).toBe('Stopped 10 min before the end');
  });
  it('how far it got, in words', () => {
    const at = (playhead, duration = 9000) => placeWords({ place: { playhead, duration, finished: false } });
    expect(at(8400)).toBe('Stopped 10 min before the end');
    expect(at(600)).toBe('Stopped 2 h 20 min before the end');
    expect(at(1800)).toBe('Stopped 2 h before the end');
    expect(at(8980)).toBe('Stopped under a minute before the end');
    expect(at(600, 0)).toBeNull();
    expect(at(0)).toBeNull();
    expect(placeWords(null)).toBeNull();
  });
  it('what ran beside a workout, or was one chapter of a longer video, was not stopped before an end', () => {
    const place = { playhead: 2400, duration: 9000, finished: false };
    const beside = { contentId: 'plex:1', title: 'Racing', type: 'episode', parentIndex: 2, itemIndex: 13, place };
    const workout = { deviceId: 'fleet:tv', kind: 'app', surface: 'fitness', label: 'Workout', count: 1, items: [beside] };
    expect(sittingWhereLine(workout, () => 'Test TV')).toBe('Test TV · S2 E13 · Racing');
    expect(sittingWhereLine({ ...workout, items: [{ ...beside, now: 'playing' }] }, () => 'Test TV')).toBe('Test TV · S2 E13 · Racing · Playing now');
    // A lesson is watched for itself.
    expect(sittingWhereLine({ ...workout, surface: 'piano', label: 'Piano lesson' }, () => 'Test TV')).toContain('Stopped 1 h 50 min before the end');
    expect(placeWords({ contentId: 'plex:778418#20', place })).toBeNull();
    expect(placeWords({ contentId: 'plex:778418#20', place: { ...place, finished: true } })).toBeNull();
    expect(placeWords({ contentId: 'plex:778418#20', now: 'paused', place })).toBe('Paused now');
  });
  it('the devices of a list: each name once, in the alphabet, a browser nobody named last', () => {
    const nameFor = (id) => ({ 'fleet:tv': 'Test TV', 'fleet:tv-old': 'Test TV', 'browser:me': 'this device', 'fleet:den': 'Den TV' }[id] ?? 'a browser');
    const named = playedOn(nameFor, 'This browser');
    const list = ['browser:x', 'fleet:tv', 'browser:me', 'fleet:tv-old', 'browser:y', 'fleet:den', null];
    expect(sittingDevices(list, named)).toEqual(['Den TV', 'Test TV', 'This browser', 'A browser']);
  });
  it('▶ replays the items an occasion, album or playlist sitting played, never its list id', () => {
    const occasion = { kind: 'occasion', count: 2, label: 'Family Home Evening', launchedFrom: { kind: 'list', id: 'menu:fhe', name: 'Family Home Evening' },
      items: [{ contentId: 'plex:1', title: 'Clip', type: 'clip' }, { contentId: 'plex:2', title: 'Clip 2', type: 'clip' }] };
    expect(sittingPlayTarget(occasion)).toMatchObject({ mode: 'queue', items: [{ id: 'plex:1', itemType: 'leaf' }, { id: 'plex:2', itemType: 'leaf' }] });
    const album = { ...occasion, kind: 'ambient', launchedFrom: { kind: 'album', id: 'plex:album', name: 'Album' } };
    expect(sittingPlayTarget(album).items.map((i) => i.id)).toEqual(['plex:1', 'plex:2']);
    expect(JSON.stringify([sittingPlayTarget(occasion), sittingPlayTarget(album)])).not.toMatch(/menu:fhe|plex:album/);
    expect(sittingPlayTarget({ ...occasion, kind: 'scheduled' })).toBe(null);
    expect(sittingPlayTarget({ ...occasion, kind: 'app' })).toBe(null);
  });
  it('episodes of one show in an occasion still replay as played, not as the show', () => {
    const ep = (n) => ({ contentId: `plex:${n}`, title: `E${n}`, type: 'episode', grandparentId: 'plex:show', startedAt: `2026-12-01T1${n}:00:00Z` });
    expect(sittingPlayTarget({ kind: 'occasion', count: 2, items: [ep(1), ep(2)] }).mode).toBe('queue');
    const open = { playhead: 600, duration: 1200, finished: false };
    expect(sittingPlayTarget({ kind: 'media', count: 2, items: [ep(1), { ...ep(2), place: open }] })).toMatchObject({ mode: 'continue', item: { id: 'plex:2' } });
    // One that came round again was the last: it is the one left open, and it plays twice.
    const played = ['plex:1', 'plex:2', 'plex:1'];
    expect(sittingPlayTarget({ kind: 'media', count: 2, played, items: [{ ...ep(1), place: open }, ep(2)] })).toMatchObject({ mode: 'continue', item: { id: 'plex:1' }, start: { startAt: 600 } });
    expect(sittingPlayTarget({ kind: 'media', count: 2, played, items: [ep(1), ep(2)] }).items.map((i) => i.id)).toEqual(played);
    expect(sittingPlayTarget({ kind: 'media', count: 2, items: [ep(1), { ...ep(2), grandparentId: 'plex:other' }] }).mode).toBe('queue');
  });
  it('a sitting of more than 50 items replays the first 50', () => {
    const items = Array.from({ length: 60 }, (_, i) => ({ contentId: `plex:${i}`, title: `S${i}`, type: 'track' }));
    expect(sittingPlayTarget({ kind: 'ambient', count: 60, items }).items).toHaveLength(50);
  });
  it('times and days read in the household\'s zone', () => {
    expect(clockLabel('2026-12-01T10:30:00Z', 'Pacific/Kiritimati')).toBe('12:30 AM');
    expect(clockLabel('2026-12-01T10:30:00Z', 'UTC')).toBe('10:30 AM');
    expect(spanLabel('2026-12-01T10:30:00Z', '2026-12-01T11:10:00Z', 'Pacific/Kiritimati')).toBe('12:30 to 1:10 AM');
    const now = new Date('2026-12-02T12:00:00Z'); // Dec 3, 2:00 AM in the household's zone
    const days = groupByDay([{ startedAt: '2026-12-01T10:30:00Z', localTime: '2026-12-02 00:30:00', items: [] }], { tz: 'Pacific/Kiritimati', now });
    expect(days[0]).toMatchObject({ key: '2026-12-02', label: 'Yesterday' });
    expect(sittingDate({ startedAt: '2026-12-01T10:30:00Z' }, 'Pacific/Kiritimati')).toBe('2026-12-02');
    expect(sittingDate({ startedAt: '2026-12-01T10:30:00Z' }, 'UTC')).toBe('2026-12-01');
  });
  it('an opened sitting looks up the items the history read left undescribed: full name, picture, album', async () => {
    vi.stubGlobal('IntersectionObserver', undefined); // nothing to watch with: every row counts as in view
    const info = { 'api/v1/info/plex/song5': { contentId: 'plex:song5', title: 'Song 5, the whole name', thumbnail: '/thumb/5.jpg', type: 'track', metadata: { grandparentTitle: 'Band A' } } };
    apiMock.mockImplementation((path) => {
      if (path === HISTORY) return historyAnswer();
      if (path === 'api/v1/media/household/favourites') return Promise.resolve({ items: [] });
      return info[path] ? Promise.resolve(info[path]) : Promise.reject(new Error(path));
    });
    renderView();
    // Closed, none of its songs is looked up: the sitting has a picture of its own.
    await screen.findByTestId('history-sitting-0');
    expect(apiMock.mock.calls.some((c) => String(c[0]).startsWith('api/v1/info/plex/song'))).toBe(false);
    fireEvent.click(screen.getByTestId('history-sitting-0-toggle'));
    const item = await screen.findByTestId('history-sitting-0-item-5');
    await waitFor(() => expect(item).toHaveTextContent('Song 5, the whole name'));
    expect(item).toHaveTextContent('Band A');
    expect(item.querySelector('.history-item-thumb img')).toHaveAttribute('src', '/thumb/5.jpg');
    // An item the history read described is not read again; one whose lookup fails keeps its stored name.
    const asked = apiMock.mock.calls.map((c) => c[0]);
    expect(asked).not.toContain('api/v1/info/plex/song0');
    expect(asked).toContain('api/v1/info/plex/song6');
    expect(screen.getByTestId('history-sitting-0-item-6')).toHaveTextContent('Song 6');
    // The verbs act on the item as described.
    fireEvent.click(screen.getByTestId('history-sitting-0-item-5-more'));
    fireEvent.click(await screen.findByTestId('history-sitting-0-item-5-verb-playNow'));
    expect(dispatchLeafVerb).toHaveBeenCalledWith('playNow', 'plex:song5', expect.objectContaining({ title: 'Song 5, the whole name' }), expect.anything());
  });
  it('a row the catalog could not name is looked up, and never shows its id', async () => {
    const at = localAt(0, 15, 16);
    const unnamed = { id: 'fleet:test-tv|u', deviceId: 'fleet:test-tv', screenId: 'test-tv', kind: 'media', surface: null, launchedFrom: null,
      startedAt: at, lastStartedAt: at, count: 1, label: 'Ab12Cd34', audience: [],
      items: [{ contentId: 'youtube:Ab12Cd34', title: 'Ab12Cd34', thumbnail: null, type: null, startedAt: at }] };
    expect(sittingTitle(unnamed)).toBe('Untitled');
    expect(sittingLookupId(unnamed)).toBe('youtube:Ab12Cd34');
    expect(sittingLookupId(filmSitting)).toBe(null);
    const info = { contentId: 'youtube:Ab12Cd34', title: 'A video with a name', thumbnail: '/thumb/v.jpg' };
    expect(sittingTitle(describedSitting(unnamed, info))).toBe('A video with a name');
    expect(describedSitting(unnamed, null)).toBe(unnamed);
    vi.stubGlobal('IntersectionObserver', undefined);
    historyAnswer = () => Promise.resolve({ sittings: [unnamed], degraded: false });
    apiMock.mockImplementation((path) => (path === HISTORY ? historyAnswer()
      : path === 'api/v1/info/youtube/Ab12Cd34' ? Promise.resolve(info)
        : path === 'api/v1/media/household/favourites' ? Promise.resolve({ items: [] }) : Promise.reject(new Error(path))));
    renderView();
    const row = await screen.findByTestId('history-sitting-0');
    await waitFor(() => expect(within(row).getByTestId('history-sitting-0-label')).toHaveTextContent('A video with a name'));
    expect(row.querySelector('.history-picture img')).toHaveAttribute('src', '/thumb/v.jpg');
    expect(row).not.toHaveTextContent('Ab12Cd34');
  });
  it('a long sitting is read eight items at a time; a short one whole', () => {
    const rows = Array.from({ length: 35 }, (_, i) => i);
    const sitting = { items: carSongs, count: 35 };
    expect(itemWindow(sitting, rows.slice(0, 10))).toEqual({ rows: rows.slice(0, 10), start: 0, next: null, back: null });
    expect(itemWindow(sitting, rows)).toMatchObject({ rows: rows.slice(0, 8), start: 0, back: null, next: { start: 8, label: '9–16 of 35 songs' } });
    expect(itemWindow(sitting, rows, 8)).toMatchObject({ rows: rows.slice(8, 16), back: { start: 0, label: '1–8' }, next: { start: 16, label: '17–24 of 35 songs' } });
    expect(itemWindow(sitting, rows, 32)).toMatchObject({ rows: [32, 33, 34], next: null, back: { start: 24, label: '25–32' } });
    // A start past the end, or not on a window's edge, lands on a real window.
    expect(itemWindow(sitting, rows, 99).start).toBe(32);
    expect(itemWindow(sitting, rows, 11).start).toBe(8);
    // A last window of one item is named by its number alone.
    expect(itemWindow(sitting, rows.slice(0, 25), 8).next.label).toBe('17–24 of 25 songs');
    expect(itemWindow(sitting, rows.slice(0, 25), 16).next.label).toBe('25 of 25 songs');
    expect(sittingEnd({ startedAt: '2026-12-01T10:30:00Z', lastStartedAt: '2026-12-01T11:10:00Z' }, 'UTC')).toBe('to 11:10 AM');
    expect(sittingEnd({ startedAt: '2026-12-01T10:30:00Z', lastStartedAt: '2026-12-01T10:30:20Z' }, 'UTC')).toBe(null);
    expect(itemFrom({ title: 'Song', grandparentTitle: ' Band A ', parentTitle: 'Album' })).toBe('Band A');
    expect(itemFrom({ title: 'Song', grandparentTitle: 'Song', parentTitle: 'Album' })).toBe('Album');
    expect(itemFrom({ title: 'Song' })).toBe(null);
    // Covers that differ, or items by different people: no shared cover, no shared name.
    const two = { items: [{ contentId: 'a:1', thumbnail: '/c.jpg', grandparentTitle: 'A' }, { contentId: 'a:2', thumbnail: '/c.jpg', grandparentTitle: 'B' }] };
    expect(sharedCover(two)).toBe('/c.jpg');
    expect(sharedFrom(two)).toBe(null);
  });
  it('a catalog read fills only what the history read left out, and never another item\'s', () => {
    const row = { contentId: 'plex:1', title: 'Nocturnes: No. 10 in A flat Op', thumbnail: null, type: 'track', startedAt: 'x' };
    const info = { contentId: 'plex:1', title: 'Nocturnes: No. 10 in A flat Op. 32 No. 2', thumbnail: '/t.jpg', type: 'track', metadata: { grandparentTitle: 'Label A' } };
    expect(describedRow(row, info)).toMatchObject({ title: 'Nocturnes: No. 10 in A flat Op. 32 No. 2', thumbnail: '/t.jpg', grandparentTitle: 'Label A', startedAt: 'x' });
    expect(describedRow({ ...row, thumbnail: '/own.jpg' }, info).thumbnail).toBe('/own.jpg');
    // The shape comes with the picture it belongs to.
    expect(describedRow(row, { ...info, art: { url: '/t.jpg', shape: 'square' } }).art).toEqual({ url: '/t.jpg', shape: 'square' });
    expect(describedRow(row, { ...info, contentId: 'plex:2' })).toBe(row);
    expect(describedRow(row, null)).toBe(row);
    expect(describedRow(row, { contentId: 'plex:1' })).toMatchObject({ title: row.title, thumbnail: null });
  });
});
