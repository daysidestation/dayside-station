import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createEvent, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { resetApiResourceCache } from '../../../../../frontend/src/lib/hooks/useApiResource.js';

const dispatchLeafVerb = vi.fn();
const queuePlayNow = vi.fn();
const pop = vi.fn();
const navPush = vi.fn();
let backDestination = 'Catalog';
const nameEntry = vi.fn();
let contentState;
const apiMock = vi.fn(() => Promise.resolve({ items: [] }));
vi.mock("../../../../../frontend/src/lib/api.mjs", () => ({ normalizeImageUrl: (url) => url, DaysideAPI: (...args) => apiMock(...args) }));
// "Keep on Phone": a phone in the roster only when a test puts one there.
let devicesOverride = null;
vi.mock("../fleet/useDevices.js", async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, useDevices: () => (devicesOverride ? { devices: devicesOverride, loading: false, error: null, refresh: () => {} } : real.useDevices()) };
});
vi.mock("./useContentInfo.js", () => ({
  useContentInfo: () => contentState,
}));
vi.mock("../search/useContentDispatch.js", () => ({ useContentDispatch: () => ({ dispatchLeafVerb }) }));
vi.mock("../controller/useSessionController.js", () => ({
  useSessionController: () => ({ queue: { playNow: queuePlayNow, playNext: vi.fn(), addUpNext: vi.fn(), add: vi.fn() } }),
}));
let readOn;
vi.mock("../habits/useReadDestination.js", () => ({ useReadDestination: ({ verb = 'Read' } = {}) => ({ screens: [], ...readOn, label: readOn.label.replace(/^Read/, verb) }) }));
vi.mock("../cast/CastButton.jsx", () => ({ CastButton: () => null }));
vi.mock("../shell/NavProvider.jsx", () => ({ useNav: () => ({ view: 'item', params: { contentId: 'plex:404' }, pop, push: navPush, backDestination, nameEntry }) }));
vi.mock("../logging/mediaLog.js", () => {
  const stub = new Proxy({}, { get: (target, key) => { if (!(key in target)) target[key] = vi.fn(); return target[key]; } });
  return { default: stub, mediaLog: stub };
});
import mediaLog from "../logging/mediaLog.js";
vi.mock("../actions/ItemDestinationPicker.jsx", () => ({
  ItemDestinationPicker: ({ action }) => (action ? <div data-testid="picker-open" data-kind={action.kind} /> : null),
}));

// Owner ruling 2026-11-26: everything past row 1 sits behind More ⋯.
const openMore = () => { fireEvent.click(screen.getByTestId('detail-more')); return screen.getByTestId('detail-more-menu'); };
const pickMore = (testId) => { openMore(); fireEvent.click(screen.getByTestId(testId)); };
// The Play control's ▾: the destination list for this one play.
const pickDestination = (rowId) => {
  fireEvent.click(screen.getByTestId('detail-play-choose'));
  fireEvent.click(screen.getByTestId(`detail-play-choose-list-row-${rowId}`));
};

import { DetailView } from "./DetailView.jsx";
import { resetShelfSummaries } from "./shelfSummaries.js";
import { PhoneKeepsProvider } from "../cast/usePhoneKeeps.jsx";
import { FleetContext } from "../fleet/FleetProvider.jsx";
import { habitsStore } from "../habits/mediaHabits.js";
import { habitsStore as seedHabits } from "../habits/mediaHabits.js";
import { resetPreparedStarts } from "../cast/usePrepareStart.js";

// These tests describe a browser that has chosen to watch here: with nothing
// chosen, a film's ▶ asks where (Play on…) instead — see habits/playDestination.js.
beforeEach(() => { seedHabits().recordScreen('video', []); });

beforeEach(() => {
  vi.clearAllMocks();
  resetApiResourceCache();
  resetPreparedStarts();
  contentState = { info: { title: 'Episode 3', type: 'episode', thumbnail: 'episode.jpg' }, loading: false, error: null };
  backDestination = 'Catalog';
  readOn = { elsewhere: false, label: 'Read' };
  apiMock.mockReset();
  apiMock.mockImplementation(() => Promise.resolve({ items: [] }));
  devicesOverride = null;
});

describe('DetailView PLAY names the resume point (owner-approved 2026-11-27)', () => {
  it('reads Resume … · 26:00 when there is a saved spot; From the start in More plays from 0', async () => {
    contentState.info = { title: 'Arrival', type: 'movie', duration: 6000 };
    apiMock.mockImplementation((url) => Promise.resolve(String(url).includes('carry-on')
      ? { items: [{ contentId: 'plex:55854', playhead: 1560, duration: 6000, finished: false }] }
      : { items: [] }));
    render(<MantineProvider><DetailView contentId="plex:55854" /></MantineProvider>);
    await waitFor(() => expect(screen.getByTestId('detail-play-now')).toHaveTextContent('Resume here · 26:00'));
    pickMore('detail-from-start');
    expect(dispatchLeafVerb).toHaveBeenCalledWith('playNow', 'plex:55854', expect.objectContaining({ id: 'plex:55854' }), { entry: { point: 'details' }, startAt: 0 });
  });
  it('a place from before a finish is never PLAY’s; More offers it by its device', async () => {
    contentState.info = { title: 'Arrival', type: 'movie', duration: 6000 };
    const spot = { deviceId: 'fleet:den-tv', playhead: 2400, duration: 6000, lastPlayed: '2026-11-01 20:00:00', open: true, beforeFinish: true };
    const lastPlace = { playhead: 5950, percent: 99, finished: true, lastPlayed: '2026-11-02 20:00:00', playedOn: { deviceId: 'fleet:attic-tv' } };
    apiMock.mockImplementation((url) => Promise.resolve(String(url).includes('carry-on')
      ? { items: [{ contentId: 'plex:55854', playhead: 2400, duration: 6000, finished: false, playedOn: { deviceId: 'fleet:den-tv' }, spots: [spot], lastPlace }] }
      : { items: [] }));
    render(<MantineProvider><DetailView contentId="plex:55854" /></MantineProvider>);
    openMore();
    await waitFor(() => expect(screen.getByTestId('detail-from-earlier')).toHaveTextContent(/^From 40:00 on /));
    expect(screen.getByTestId('detail-play-now')).toHaveTextContent('Play here');
    fireEvent.click(screen.getByTestId('detail-from-earlier'));
    expect(dispatchLeafVerb).toHaveBeenCalledWith('playNow', 'plex:55854', expect.objectContaining({ id: 'plex:55854' }), { entry: { point: 'details' }, startAt: 2400 });
  });
  it('without a saved spot PLAY says Play and More has no From the start', () => {
    contentState.info = { title: 'Arrival', type: 'movie', duration: 6000 };
    render(<MantineProvider><DetailView contentId="plex:55854" /></MantineProvider>);
    expect(screen.getByTestId('detail-play-now')).toHaveTextContent('Play here');
    openMore();
    expect(screen.queryByTestId('detail-from-start')).toBeNull();
  });
});

describe('DetailView parent chip (browse headers 2026-11-27)', () => {
  it('a book track shows its author as a linked chip; one tap opens the author page', () => {
    contentState.info = {
      title: 'Is God a Mathematician?', type: 'track', duration: 32681,
      metadata: { type: 'track', librarySectionTitle: 'Audiobooks', artist: 'Mario Livio', artistId: '196996', album: 'Is God a Mathematician?', albumId: '505133' },
    };
    render(<MantineProvider><DetailView contentId="plex:505134" /></MantineProvider>);
    const chip = screen.getByTestId('detail-parent');
    expect(chip).toHaveTextContent('Author');
    expect(chip).toHaveTextContent('Mario Livio');
    fireEvent.click(chip);
    expect(navPush).toHaveBeenCalledWith('catalog', { path: 'plex/196996', label: 'Mario Livio' });
    expect(mediaLog.parentOpened).toHaveBeenCalledWith({ from: 'plex:505134', to: 'plex:196996', surface: 'detail' });
  });
  it('when ▶ itself asks where, PLAY opens the destination list and plays nothing', async () => {
    localStorage.clear();
    localStorage.setItem('media-app.cast-target', JSON.stringify({ targetIds: [], here: false }));
    contentState.info = { title: 'Arrival', type: 'movie', metadata: { type: 'movie' } };
    render(<MantineProvider><DetailView contentId="plex:55854" /></MantineProvider>);
    expect(screen.getByTestId('detail-play-now')).toHaveTextContent('Play on…');
    await waitFor(() => expect(screen.getByTestId('detail-play-now')).not.toBeDisabled());
    fireEvent.click(screen.getByTestId('detail-play-now'));
    expect(screen.getByTestId('detail-play-choose-list')).toBeInTheDocument();
    expect(dispatchLeafVerb).not.toHaveBeenCalled();
  });
  it('a film has no parent chip', () => {
    contentState.info = { title: 'Arrival', type: 'movie', metadata: { type: 'movie' } };
    render(<MantineProvider><DetailView contentId="plex:55854" /></MantineProvider>);
    expect(screen.queryByTestId('detail-parent')).toBeNull();
  });
  it('a long summary is clamped with More, which shows it all', () => {
    contentState.info = { title: 'Arrival', type: 'movie', metadata: { type: 'movie', summary: 'A linguist. '.repeat(40) } };
    render(<MantineProvider><DetailView contentId="plex:55854" /></MantineProvider>);
    const more = screen.getByTestId('detail-summary-more');
    expect(more).toHaveTextContent('Show more');
    fireEvent.click(more);
    expect(more).toHaveTextContent('Show less');
  });
  it("a single item's facts are a table beside the words, under Details; a collection's stay under the words", () => {
    contentState.info = { title: 'Arrival', type: 'movie', metadata: { type: 'movie', studio: 'Example Films' } };
    const { unmount } = render(<MantineProvider><DetailView contentId="plex:55854" /></MantineProvider>);
    const table = screen.getByTestId('detail-facts-table').closest('.detail-facts');
    expect(table).toHaveClass('detail-facts--table');
    expect(table.closest('.detail-aside')).not.toBeNull();
    expect(table).toHaveTextContent('Details');
    unmount();
    contentState.info = { title: 'Show', type: 'show', itemType: 'container', metadata: { type: 'show', studio: 'Example Films' } };
    render(<MantineProvider><DetailView contentId="plex:1" /></MantineProvider>);
    const pairs = screen.getByTestId('detail-facts-table').closest('.detail-facts');
    expect(pairs).not.toHaveClass('detail-facts--table');
    expect(pairs.closest('.detail-main')).not.toBeNull();
  });
  it('the facts are label and value pairs; on a phone they fold to one line that Details opens', () => {
    contentState.info = { title: 'Arrival', type: 'movie', metadata: { type: 'movie', rating: 8, studio: 'Example Films', contentRating: 'PG-13' } };
    render(<MantineProvider><DetailView contentId="plex:55854" /></MantineProvider>);
    expect(screen.getByTestId('detail-fact-studio')).toHaveTextContent('Example Films');
    const toggle = screen.getByTestId('detail-facts-toggle');
    expect(toggle).toHaveTextContent('PG-13 · 8 out of 10 · Example Films');
    expect(toggle).toHaveTextContent('Details');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(toggle).toHaveTextContent('DetailsLess');
    expect(toggle).not.toHaveTextContent('Example Films');
    expect(screen.getByTestId('detail-facts-table').closest('.detail-facts')).toHaveAttribute('data-open');
  });
});

describe('DetailView in the server\'s words', () => {
  const lesson = {
    title: 'Rhythm', type: 'episode', duration: 720, metadata: { type: 'episode', grandparentTitle: 'Great Lessons', grandparentId: '11' },
    terms: { kind: 'course', unit: 'lesson', units: 'lessons', collection: 'course', collections: 'courses', parent: 'course', ordinal: 'Lesson 2 of 31', roles: { maker: 'Presenter' } },
    relations: {
      tree: [{ role: 'parent', kind: 'season', id: 'plex:12', title: 'How to Listen' }, { role: 'grandparent', kind: 'show', id: 'plex:11', title: 'Great Lessons' }],
      credits: [{ role: 'maker', label: 'Presenter', name: 'Ada Quill' }, { role: 'maker', label: 'Presenter', name: 'Mara Fenwick', id: 'plex:77' }],
    },
  };
  it('says the kind, the place and the makers, and links each thing it is in', () => {
    contentState.info = lesson;
    render(<MantineProvider><DetailView contentId="plex:13" /></MantineProvider>);
    expect(screen.getByTestId('detail-facts')).toHaveTextContent(/^Lesson · 12 min$/);
    expect(screen.getByTestId('detail-place')).toHaveTextContent(/^How to Listen · Lesson 2 of 31$/);
    expect(screen.getByTestId('detail-person')).toHaveTextContent(/^Presenter: Ada Quill & Mara Fenwick$/);
    expect(screen.queryByRole('button', { name: 'Ada Quill' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Course: How to Listen' }));
    expect(navPush).toHaveBeenLastCalledWith('catalog', { path: 'plex/12', label: 'How to Listen' });
    fireEvent.click(screen.getByRole('button', { name: 'Show: Great Lessons' }));
    expect(navPush).toHaveBeenLastCalledWith('catalog', { path: 'plex/11', label: 'Great Lessons' });
    fireEvent.click(screen.getByRole('button', { name: 'Mara Fenwick' }));
    expect(navPush).toHaveBeenLastCalledWith('catalog', { path: 'plex/77', label: 'Mara Fenwick' });
  });
  it('says a track\'s artist and album once; without relations the facts line still has them', () => {
    const track = { title: 'Lantern', type: 'track', duration: 180, metadata: { type: 'track', artist: 'Ada Quill', album: 'Night Songs' }, terms: { kind: 'music', unit: 'track', collection: 'album', ordinal: 'Track 3 of 12' } };
    contentState.info = { ...track, relations: { tree: [{ role: 'parent', kind: 'album', id: 'plex:2', title: 'Night Songs' }], credits: [{ role: 'maker', label: 'Artist', name: 'Ada Quill' }] } };
    const { unmount } = render(<MantineProvider><DetailView contentId="plex:3" /></MantineProvider>);
    expect(screen.getByTestId('detail-facts')).toHaveTextContent(/^Song · 3 min$/);
    unmount();
    contentState.info = { ...track, relations: { tree: [], credits: [] } };
    render(<MantineProvider><DetailView contentId="plex:3" /></MantineProvider>);
    expect(screen.getByTestId('detail-facts')).toHaveTextContent('Song · Ada Quill — Night Songs · 3 min');
  });
  it('an episode\'s show is said once, by its link', () => {
    contentState.info = { title: 'The Kite', type: 'episode', duration: 720, metadata: { type: 'episode' },
      terms: { kind: 'show', unit: 'episode', units: 'episodes', collection: 'show', parent: 'season', ordinal: 'S1 E3' },
      relations: { tree: [{ role: 'parent', kind: 'season', id: 'plex:12', title: 'Season 1' }, { role: 'grandparent', kind: 'show', id: 'plex:11', title: 'Harbor Lane' }], credits: [] } };
    render(<MantineProvider><DetailView contentId="plex:13" /></MantineProvider>);
    expect(screen.getByTestId('detail-place')).toHaveTextContent(/^S1 E3$/);
    expect(screen.getByRole('button', { name: 'Show: Harbor Lane' })).toBeInTheDocument();
  });
  it('without words there is no place and no person line', () => {
    const { terms: _t, relations: _r, ...bare } = lesson;
    contentState.info = bare;
    render(<MantineProvider><DetailView contentId="plex:13" /></MantineProvider>);
    expect(screen.queryByTestId('detail-place')).toBeNull();
    expect(screen.queryByTestId('detail-person')).toBeNull();
    expect(screen.getByTestId('detail-parent')).toHaveTextContent('Great Lessons');
  });
});

describe('DetailView facts (FIND.8a/AC2)', () => {
  it('states the kind and the length in words, and the summary as the description', () => {
    contentState.info = { title: 'Arrival', type: 'movie', duration: 6983, metadata: { type: 'movie', librarySectionTitle: 'Movies', summary: 'Linguist meets aliens.' } };
    render(<MantineProvider><DetailView contentId="plex:55854" /></MantineProvider>);
    expect(screen.getByTestId('detail-facts')).toHaveTextContent('Film · 1 hr 56 min');
    expect(screen.getByText('Linguist meets aliens.')).toBeVisible();
  });
  it('knows how far anyone has got on a page opened straight to the item (lists not loaded yet)', async () => {
    contentState.info = { title: 'Arrival', type: 'movie', duration: 6000 };
    apiMock.mockImplementation((url) => Promise.resolve(String(url).includes('carry-on')
      ? { items: [{ contentId: 'plex:55854', playhead: 1560, duration: 6000, finished: false }] }
      : { items: [] }));
    render(<MantineProvider><DetailView contentId="plex:55854" /></MantineProvider>);
    await waitFor(() => expect(screen.getByTestId('detail-progress')).toHaveTextContent(/min left/));
  });
  it('says how many items a collection holds instead of a length', () => {
    contentState.info = { title: 'Show', type: 'show', childCount: 12 };
    render(<MantineProvider><DetailView contentId="plex:9" /></MantineProvider>);
    expect(screen.getByTestId('detail-facts')).toHaveTextContent('TV Show · 12 episodes');
  });
});

describe('DetailView Play Now', () => {
  const film = 'plex:55854';
  const householdReads = ({ carryOn = [], recent = [] }) => {
    const finish = {};
    const read = (name, items) => (items ? Promise.resolve({ items }) : new Promise((resolve) => { finish[name] = (late) => resolve({ items: late }); }));
    const carry = read('carryOn', carryOn); const latest = read('recent', recent);
    apiMock.mockImplementation((path) => {
      if (path === 'api/v1/media/household/carry-on?limit=12') return carry;
      if (path === 'api/v1/media/household/recent?limit=24') return latest;
      return Promise.resolve({ items: [] });
    });
    contentState.info = { title: 'Arrival', type: 'movie', duration: 3600 };
    return finish;
  };
  const spot = (playhead) => [{ contentId: film, playhead, duration: 3600 }];
  const words = (button) => { const seen = button.cloneNode(true); seen.querySelectorAll('[aria-hidden="true"]').forEach((n) => n.remove()); return seen.textContent; };

  it.each([
    ['an audiobook', { type: 'track', duration: 3600, metadata: { librarySectionTitle: 'Audiobooks' } }, { playhead: 960, duration: 3600, partIndex: 3, partCount: 8, remainingSec: 21780 }, 'detail-play-now', 'Continue here · 16:00', 'Part 3 of 8 · 6 h 3 min left'],
    ['a magazine', { type: 'issue', mediaType: 'document', format: 'readable_paged' }, { playhead: 41, duration: 212 }, 'detail-read', 'Continue reading', 'Page 41 of 212'],
  ])('%s goes on by its own verb and counts its own way', async (_what, info, place, button, label, progress) => {
    const finish = householdReads({ carryOn: null, recent: [] });
    contentState.info = { title: 'Dune', ...info };
    render(<MantineProvider><DetailView contentId={film} /></MantineProvider>);
    expect(words(screen.getByTestId(button))).toBe(info.mediaType ? 'Read' : 'Listen here');
    await act(async () => { finish.carryOn([{ contentId: film, ...place }]); });
    await waitFor(() => expect(screen.getByTestId('detail-progress')).toHaveTextContent(progress));
    expect(words(screen.getByTestId(button))).toBe(label);
  });

  it('a photo set is viewed, never played', () => {
    householdReads({});
    contentState.info = { title: 'Lake', type: 'album', itemType: 'container', source: 'immich' };
    render(<MantineProvider><DetailView contentId="immich:album:1" /></MantineProvider>);
    expect(words(screen.getByTestId('detail-play-now'))).toBe('View here');
  });

  it('Play is enabled and labelled before the household reads answer', async () => {
    householdReads({ carryOn: null, recent: null });
    render(<MantineProvider><DetailView contentId={film} /></MantineProvider>);
    const play = screen.getByTestId('detail-play-now');
    expect(play).toBeEnabled();
    expect(play).not.toHaveAttribute('data-loading');
    expect(words(play)).toBe('Play here');
    await act(async () => {});
  });

  it('a press before the saved place is known shows as starting at once, and starts there when it comes', async () => {
    const finish = householdReads({ carryOn: null, recent: null });
    render(<MantineProvider><DetailView contentId={film} /></MantineProvider>);
    const play = screen.getByTestId('detail-play-now');
    fireEvent.click(play);
    expect(play).toHaveAttribute('data-busy');
    fireEvent.click(play);
    expect(dispatchLeafVerb).not.toHaveBeenCalled();
    await act(async () => { finish.carryOn(spot(2400)); finish.recent([]); });
    expect(dispatchLeafVerb.mock.calls).toEqual([['playNow', film, expect.any(Object), { entry: { point: 'details' }, startAt: 2400 }]]);
    expect(play).not.toHaveAttribute('data-busy');
  });

  it('two devices with places of their own: an early press asks which', async () => {
    const finish = householdReads({ carryOn: null, recent: [] });
    render(<MantineProvider><DetailView contentId={film} /></MantineProvider>);
    fireEvent.click(screen.getByTestId('detail-play-now'));
    const open = (deviceId, playhead, lastPlayed) => ({ deviceId, playhead, duration: 3600, lastPlayed, open: true });
    await act(async () => {
      finish.carryOn([{ contentId: film, playhead: 600, duration: 3600, spots: [open('fleet:den-tv', 2400, '2026-11-20 20:00:00'), open('fleet:attic-tv', 600, '2026-11-21 20:00:00')] }]);
    });
    expect(dispatchLeafVerb).not.toHaveBeenCalled();
    expect(mediaLog.spotChoiceShown).toHaveBeenCalledWith({ contentId: film, spots: 2 });
  });

  it('waits 1.5 s at most, then the playback resolver decides', async () => {
    vi.useFakeTimers();
    try {
      householdReads({ carryOn: null, recent: null });
      render(<MantineProvider><DetailView contentId={film} /></MantineProvider>);
      fireEvent.click(screen.getByTestId('detail-play-now'));
      await act(async () => { await vi.advanceTimersByTimeAsync(1400); });
      expect(dispatchLeafVerb).not.toHaveBeenCalled();
      await act(async () => { await vi.advanceTimersByTimeAsync(200); });
      // No place named, and not the beginning either: that would be startAt 0.
      expect(dispatchLeafVerb.mock.calls).toEqual([['playNow', film, expect.any(Object), { entry: { point: 'details' } }]]);
    } finally { vi.useRealTimers(); }
  });

  it('a press is not lost when the page is left before the place is known', async () => {
    householdReads({ carryOn: null, recent: null });
    const { unmount } = render(<MantineProvider><DetailView contentId={film} /></MantineProvider>);
    fireEvent.click(screen.getByTestId('detail-play-now'));
    unmount();
    expect(dispatchLeafVerb.mock.calls).toEqual([['playNow', film, expect.any(Object), { entry: { point: 'details' } }]]);
  });

  it.each([
    ['the recent list', [], 1440, '36 min left', '24:00'],
    ['the carry-on list first', spot(2460), 2460, '19 min left', '41:00'],
  ])('the label becomes Resume in place when the spot arrives, from %s', async (_case, carryOn, startAt, progress, time) => {
    const finish = householdReads({ carryOn: null, recent: spot(1440) });
    render(<MantineProvider><DetailView contentId={film} /></MantineProvider>);
    const play = screen.getByTestId('detail-play-now');
    await act(async () => {});
    expect(words(play)).toBe('Play here');
    expect(screen.queryByTestId('detail-progress')).toBeNull();
    await act(async () => { finish.carryOn(carryOn); });
    expect(screen.getByTestId('detail-play-now')).toBe(play);
    expect(words(play)).toBe(`Resume here · ${time}`);
    expect(screen.getByTestId('detail-progress')).toHaveTextContent(progress);
    fireEvent.click(play);
    expect(dispatchLeafVerb).toHaveBeenCalledWith('playNow', film, expect.any(Object), { entry: { point: 'details' }, startAt });
  });

  it('a list that takes longer than 1.5 s no longer holds back the place the other one knows', async () => {
    vi.useFakeTimers();
    try {
      householdReads({ carryOn: null, recent: spot(1440) });
      render(<MantineProvider><DetailView contentId={film} /></MantineProvider>);
      const play = screen.getByTestId('detail-play-now');
      await act(async () => { await vi.advanceTimersByTimeAsync(1400); });
      expect(words(play)).toBe('Play here');
      await act(async () => { await vi.advanceTimersByTimeAsync(200); });
      expect(words(play)).toBe('Resume here · 24:00');
    } finally { vi.useRealTimers(); }
  });

  it('lets the playback resolver start the item when both household reads fail', async () => {
    apiMock.mockImplementation(path => path.includes('/household/')
      ? Promise.reject(new Error('History unavailable')) : Promise.resolve({ items: [] }));
    render(<MantineProvider><DetailView contentId="plex:685088" /></MantineProvider>);
    const play = screen.getByTestId('detail-play-now');
    await waitFor(() => expect(play).toBeEnabled());
    fireEvent.click(play);
    expect(dispatchLeafVerb).toHaveBeenCalledWith('playNow', 'plex:685088', expect.any(Object), { entry: { point: 'details' } });
  });

  // A browser activates a focused button on Enter keydown unless that keydown
  // is default-prevented — so "plays" here means "the keydown was let through".
  const enterDown = (el, init = {}) => {
    const event = createEvent.keyDown(el, { key: 'Enter', ...init });
    fireEvent(el, event);
    return event.defaultPrevented;
  };

  it('opened from search (focusPlay) lands on PLAY; its activation plays', async () => {
    render(<MantineProvider><DetailView contentId="plex:685088" focusPlay /></MantineProvider>);
    const play = screen.getByTestId('detail-play-now');
    await waitFor(() => expect(document.activeElement).toBe(play));
    expect(play).toHaveTextContent('Play here');
    // The second Enter is the focused button's own activation (a click).
    fireEvent.click(document.activeElement);
    expect(dispatchLeafVerb).toHaveBeenCalledWith('playNow', 'plex:685088', expect.any(Object), { entry: { point: 'details' } });
  });

  it('the ring on PLAY waits for a key when the page took the focus', async () => {
    fireEvent.pointerDown(document.body);
    render(<MantineProvider><DetailView contentId="plex:685088" focusPlay /></MantineProvider>);
    const play = screen.getByTestId('detail-play-now');
    await waitFor(() => expect(document.activeElement).toBe(play));
    expect(play).toHaveAttribute('data-arrival-focus');
    fireEvent.keyDown(play, { key: 'Shift' });
    expect(play).not.toHaveAttribute('data-arrival-focus');
  });

  it('a held Enter never plays: an auto-repeat Enter on PLAY is ignored, a first press is not', async () => {
    render(<MantineProvider><DetailView contentId="plex:685088" focusPlay /></MantineProvider>);
    const play = screen.getByTestId('detail-play-now');
    await waitFor(() => expect(document.activeElement).toBe(play));
    // The Enter that opened the page is still held: auto-repeat lands on PLAY.
    expect(enterDown(play, { repeat: true })).toBe(true);
    // The person released it in the search box (no keyup here): their first
    // deliberate Enter on PLAY is let through.
    expect(enterDown(play)).toBe(false);
    expect(dispatchLeafVerb).not.toHaveBeenCalled();
  });

  it('without focusPlay a first Enter on PLAY is let through', () => {
    render(<MantineProvider><DetailView contentId="plex:685088" /></MantineProvider>);
    expect(enterDown(screen.getByTestId('detail-play-now'))).toBe(false);
  });

  it('without focusPlay the page does not take focus', async () => {
    render(<MantineProvider><DetailView contentId="plex:685088" /></MantineProvider>);
    const play = screen.getByTestId('detail-play-now');
    await waitFor(() => expect(play).toBeEnabled());
    expect(document.activeElement).not.toBe(play);
  });

  it('names where its one primary Play goes: here, when nothing is aimed or learned', () => {
    render(<MantineProvider><DetailView contentId="plex:685088" /></MantineProvider>);
    expect(screen.getByTestId('detail-play-now')).toHaveTextContent('Play here');
    // One Play control: no separate Play here or Play on… buttons.
    expect(screen.queryByTestId('detail-play-here')).toBeNull();
    expect(screen.queryByTestId('detail-play-on')).toBeNull();
    expect(screen.getByTestId('detail-play-now')).toBeVisible();
    openMore();
    expect(screen.getByTestId('detail-play-next')).toHaveTextContent(/^Play Next$/);
    expect(screen.getByTestId('detail-up-next')).toHaveTextContent(/^Play First$/);
    expect(screen.getByTestId('detail-add')).toHaveTextContent(/^Add to Queue$/);
  });
  it('plays on the screen this browser learned for films; its ▾ offers This device for this one play', async () => {
    habitsStore().recordScreen('video', ['office-tv']);
    const fleet = { statesKnown: true, devices: [{ id: 'office-tv', name: 'Office Screen', type: 'linux-pc', content_control: { type: 'websocket' } }], identity: { deviceId: 'browser:me' } };
    render(<MantineProvider><FleetContext.Provider value={fleet}><DetailView contentId="plex:685088" /></FleetContext.Provider></MantineProvider>);
    expect(screen.getByTestId('detail-play-now')).toHaveAccessibleName('Play on Office Screen · Not reporting');
    // Said on a line of its own, so the words do not change when the device's answer comes.
    expect(screen.getByTestId('detail-play-now-note')).toHaveTextContent('Not reporting');
    expect(screen.getByTestId('detail-play-now').querySelector('.detail-play-words')).toHaveTextContent(/^Play on Office Screen$/);
    pickDestination('local');
    await waitFor(() => expect(dispatchLeafVerb).toHaveBeenLastCalledWith('playNow', 'plex:685088', expect.objectContaining({ id: 'plex:685088' }), { entry: { point: 'details' }, targetIds: [] }));
  });
  it('offers explicit Shuffle for a collection, under More', () => {
    contentState.info = { title: 'Album', type: 'album' };
    render(<MantineProvider><DetailView contentId="plex:album" /></MantineProvider>);
    openMore();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Shuffle' }));
    expect(dispatchLeafVerb).toHaveBeenLastCalledWith('shuffle', 'plex:album', expect.objectContaining({ type: 'album' }), { entry: { point: 'details' } });
  });
  it('routes Next, First and Add through the displayed destination', () => {
    render(<MantineProvider><DetailView contentId="plex:685088" /></MantineProvider>);
    for (const [testId, verb] of [['detail-play-next', 'playNext'], ['detail-up-next', 'playFirst'], ['detail-add', 'add']]) {
      pickMore(testId);
      expect(dispatchLeafVerb).toHaveBeenLastCalledWith(verb, 'plex:685088', expect.objectContaining({ title: 'Episode 3' }), { entry: { point: 'details' } });
    }
  });
  it('says its title for the page opened from it', () => {
    render(<MantineProvider><DetailView contentId="plex:685088" /></MantineProvider>);
    expect(nameEntry).toHaveBeenCalledWith('Episode 3');
  });
  it('one without a title goes by the name its heading shows', () => {
    contentState.info = { type: 'movie' };
    render(<MantineProvider><DetailView contentId="plex:685088" /></MantineProvider>);
    const { textContent } = screen.getByRole('heading', { level: 1 });
    expect(textContent).toMatch(/^Untitled/);
    expect(nameEntry).toHaveBeenLastCalledWith(textContent);
  });
  it('shows a Back destination and uses the route pop seam', () => {
    backDestination = 'Today';
    render(<MantineProvider><DetailView contentId="plex:685088" /></MantineProvider>);

    expect(screen.getByTestId('detail-back')).toHaveTextContent('Today');
    fireEvent.click(screen.getByTestId('detail-back'));
    expect(pop).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['loading', { info: null, loading: true, error: null }],
    ['error', { info: null, loading: false, error: new Error('not found') }],
    ['empty', { info: null, loading: false, error: null }],
  ])('keeps Back available in the %s detail state', (_state, nextContentState) => {
    contentState = nextContentState;
    render(<MantineProvider><DetailView contentId="plex:685088" /></MantineProvider>);

    expect(screen.getByTestId('detail-back')).toHaveTextContent('Catalog');
    fireEvent.click(screen.getByTestId('detail-back'));
    expect(pop).toHaveBeenCalledTimes(1);
  });

  it('an item the library does not have says so; a failed read keeps its Retry', () => {
    contentState = { info: null, loading: false, error: Object.assign(new Error('HTTP 404'), { status: 404 }) };
    const { unmount } = render(<MantineProvider><DetailView contentId="plex:404" /></MantineProvider>);
    expect(screen.getByTestId('not-found')).toHaveTextContent('/library/item/plex/404');
    expect(screen.queryByTestId('detail-error-state')).toBeNull();
    unmount();
    contentState = { info: null, loading: false, error: Object.assign(new Error('HTTP 503'), { status: 503 }) };
    render(<MantineProvider><DetailView contentId="plex:404" /></MantineProvider>);
    expect(screen.getByTestId('detail-error-state')).toBeInTheDocument();
    expect(screen.queryByTestId('not-found')).toBeNull();
  });
  it('waits in the shape of the page, with nothing to focus in it', () => {
    contentState = { info: null, loading: true, error: null, reload: vi.fn() };
    render(<MantineProvider><DetailView contentId="plex:685088" /></MantineProvider>);
    const shape = screen.getByTestId('detail-loading').querySelector('.detail-layout');
    expect(shape).toHaveAttribute('aria-hidden', 'true');
    for (const part of ['.detail-art .art-frame', '.detail-title', '.detail-meta', '.detail-aside .detail-fact']) expect(shape.querySelector(part)).not.toBeNull();
    expect(shape.querySelectorAll('button, a, [tabindex]')).toHaveLength(0);
  });
  it('a failed read keeps the space, says so and reads again on Retry', () => {
    const reload = vi.fn();
    contentState = { info: null, loading: false, error: new Error('down'), reload };
    render(<MantineProvider><DetailView contentId="plex:685088" /></MantineProvider>);
    expect(screen.getByRole('alert')).toHaveTextContent('Couldn’t load this item');
    expect(screen.getByTestId('detail-error-state').querySelector('.detail-layout')).not.toBeNull();
    expect(screen.queryByText('No details available for this item')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(reload).toHaveBeenCalledTimes(1);
  });
  it.each([[401, 'Sign in to see this item', 'Sign in'], [403, 'This browser can’t see this item', null]])('a read refused with %i says so and has no Retry', (status, words, action) => {
    contentState = { info: null, loading: false, error: Object.assign(new Error('refused'), { status }), reload: vi.fn() };
    render(<MantineProvider><DetailView contentId="plex:685088" /></MantineProvider>);
    expect(screen.getByRole('alert')).toHaveTextContent(words + (action ?? ''));
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  });
  it.each([['during a refresh', { loading: true, error: null }, false], ['after one that failed', { loading: false, error: new Error('down') }, true]])(
    'keeps the item on the page %s', (_when, state, says) => {
      contentState = { ...contentState, ...state, reload: vi.fn() };
      render(<MantineProvider><DetailView contentId="plex:685088" /></MantineProvider>);
      expect(screen.getByTestId('detail-view')).toHaveTextContent('Episode 3');
      expect(Boolean(screen.queryByText('Couldn’t refresh this item'))).toBe(says);
    });
  it('holds the line and the width a saved place needs until it is known', async () => {
    let answer;
    apiMock.mockImplementation((url) => (String(url).includes('carry-on') ? new Promise((resolve) => { answer = resolve; }) : Promise.resolve({ items: [] })));
    contentState.info = { title: 'Arrival', type: 'movie', duration: 6000 };
    render(<MantineProvider><DetailView contentId="plex:55854" /></MantineProvider>);
    expect(screen.getByTestId('detail-progress-space')).toBeInTheDocument();
    expect(screen.getByTestId('detail-play-now-spare')).toHaveTextContent('Resume here · 1:40:00');
    await act(async () => answer({ items: [{ contentId: 'plex:55854', playhead: 1560, duration: 6000, finished: false }] }));
    expect(screen.queryByTestId('detail-progress-space')).toBeNull();
    expect(screen.getByTestId('detail-progress')).toBeInTheDocument();
  });

  describe("a collection's first rows", () => {
    const album = () => { contentState.info = { title: 'Album', type: 'album', itemType: 'container' }; render(<MantineProvider><DetailView contentId="plex:9" /></MantineProvider>); return screen.getByTestId('detail-contents-slot'); };
    const lists = (reply) => apiMock.mockImplementation((url) => (String(url).includes('/list/') ? reply() : Promise.resolve({ items: [] })));
    beforeEach(() => resetShelfSummaries());
    it('hold five rows while they are read', () => {
      lists(() => new Promise(() => {}));
      expect(album().querySelectorAll('.detail-contents__row')).toHaveLength(5);
    });
    it('say when they could not be read, and Retry reads them', async () => {
      lists(() => Promise.reject(new Error('down')));
      const slot = album();
      await waitFor(() => expect(within(slot).getByRole('alert')).toHaveTextContent('Couldn’t load what is in it'));
      lists(() => Promise.resolve({ items: [{ id: 'plex:10', title: 'First song' }], total: 1 }));
      fireEvent.click(within(slot).getByRole('button', { name: 'Retry' }));
      expect(await screen.findByTestId('detail-contents-row-plex:10')).toHaveTextContent('First song');
    });
    it.each([[401, 'Sign in to see what is in it', 'Sign in'], [403, 'This browser can’t see what is in it', null]])('say when their read was refused with %i, and are not asked for again by the clock', async (status, words, action) => {
      lists(() => Promise.reject(Object.assign(new Error('refused'), { status })));
      const slot = album();
      await waitFor(() => expect(within(slot).getByRole('alert')).toHaveTextContent(words + (action ?? '')));
      expect(within(slot).queryByRole('button', { name: 'Retry' })).toBeNull();
    });
    it('give their space up when there are none', async () => {
      lists(() => Promise.resolve({ items: [], total: 0 }));
      const slot = album();
      await waitFor(() => expect(slot).toBeEmptyDOMElement());
    });
  });

  it('routes the loaded detail item through the current destination dispatcher', async () => {
    render(<MantineProvider><DetailView contentId="plex:685088" /></MantineProvider>);
    const play = screen.getByTestId('detail-play-now');
    await waitFor(() => expect(play).toBeEnabled());
    fireEvent.click(play);

    expect(dispatchLeafVerb).toHaveBeenCalledWith('playNow', 'plex:685088', expect.objectContaining({
      id: 'plex:685088', title: 'Episode 3', thumbnail: 'episode.jpg',
    }), { entry: { point: 'details' } });
    expect(queuePlayNow).not.toHaveBeenCalled();
  });
});

describe('DetailView household verbs (FIND.12a, FIND.10a/AC6)', () => {
  it('adds to favourites and marks watched in one step each', async () => {
    render(<MantineProvider><DetailView contentId="plex:685088" /></MantineProvider>);
    pickMore('detail-favourite');
    expect(apiMock).toHaveBeenCalledWith('api/v1/media/household/favourites', expect.objectContaining({ id: 'plex:685088', kind: 'item' }), 'POST');
    pickMore('detail-watched');
    expect(apiMock).toHaveBeenCalledWith('api/v1/media/household/watched', { contentId: 'plex:685088', watched: true }, 'POST');
  });
  it('a collection offers favourites but no watched marks', () => {
    contentState.info = { title: 'Album', type: 'album' };
    render(<MantineProvider><DetailView contentId="plex:album" /></MantineProvider>);
    openMore();
    expect(screen.getByTestId('detail-favourite')).toBeInTheDocument();
    expect(screen.queryByTestId('detail-watched')).toBeNull();
  });
});

describe('DetailView prepares on look, touches no screen before PLAY (Task 4)', () => {
  const officeFleet = { devices: [{ id: 'office-tv', name: 'Office Screen', type: 'linux-pc', content_control: { type: 'websocket' } }], identity: { deviceId: 'browser:me' } };
  const renderOnOffice = () => render(
    <MantineProvider><FleetContext.Provider value={officeFleet}><DetailView contentId="plex:685088" focusPlay /></FleetContext.Provider></MantineProvider>,
  );
  const prepareCalls = () => apiMock.mock.calls.filter(([path]) => String(path).endsWith('/prepare'));
  const screenCalls = () => apiMock.mock.calls.filter(([path]) => /api\/v1\/device\/[^/]+\/(?!prepare$)/.test(String(path)));

  it('asks the server to prepare the stream once for the destination PLAY names', async () => {
    habitsStore().recordScreen('video', ['office-tv']);
    const view = renderOnOffice();
    expect(screen.getByTestId('detail-play-now')).toHaveTextContent('Play on Office Screen');
    // Debounced: nothing on the first frame of the look.
    expect(prepareCalls()).toHaveLength(0);
    await waitFor(() => expect(prepareCalls()).toHaveLength(1), { timeout: 1500 });
    expect(prepareCalls()[0]).toEqual(['api/v1/device/office-tv/prepare', { contentId: 'plex:685088' }, 'POST']);
    // Re-rendering (and re-opening) the same item for the same screen does not prepare again.
    view.unmount();
    renderOnOffice();
    await new Promise((resolve) => { setTimeout(resolve, 600); });
    expect(prepareCalls()).toHaveLength(1);
  });

  it('never powers, wakes or loads a screen before PLAY', async () => {
    habitsStore().recordScreen('video', ['office-tv']);
    renderOnOffice();
    await waitFor(() => expect(prepareCalls()).toHaveLength(1), { timeout: 1500 });
    expect(screenCalls()).toEqual([]);
    expect(apiMock.mock.calls.some(([path]) => /\/(on|load|off|toggle|volume)(\?|$|\/)/.test(String(path)))).toBe(false);
    // Nothing recorded either: no history, progress or session write.
    expect(apiMock.mock.calls.some(([path]) => /play\/log|progress|session/.test(String(path)))).toBe(false);
  });

  it('a look whose PLAY plays here prepares nothing on any screen', async () => {
    render(<MantineProvider><DetailView contentId="plex:685088" /></MantineProvider>);
    await new Promise((resolve) => { setTimeout(resolve, 600); });
    expect(prepareCalls()).toEqual([]);
  });

  it('a look that leaves within the debounce prepares nothing', async () => {
    habitsStore().recordScreen('video', ['office-tv']);
    const view = renderOnOffice();
    view.unmount();
    await new Promise((resolve) => { setTimeout(resolve, 600); });
    expect(prepareCalls()).toEqual([]);
  });
});

// Addendum items 5 and 6 (2026-11-26).
import { PeekContext } from "../peek/PeekContext.js";
import { DispatchContext } from "../cast/DispatchProvider.jsx";
describe('DetailView: already playing is shown; only PLAY spins (addendum 5, 6)', () => {
  const entries = {};
  const fleet = {
    devices: [{ id: 'office-tv', name: 'Office Screen', type: 'linux-pc', content_control: { type: 'websocket' } }],
    identity: { deviceId: 'browser:me' },
    store: { getEntry: (id) => entries[id] ?? null, subscribeAll: () => () => {}, subscribeDevice: () => () => {} },
  };
  const transport = { pause: vi.fn(async () => ({ ok: true })), play: vi.fn(async () => ({ ok: true })), restartCurrent: vi.fn(async () => ({ ok: true })) };
  const mount = (outcomes = new Map()) => render(
    <MantineProvider>
      <FleetContext.Provider value={fleet}>
        <PeekContext.Provider value={{ getController: () => ({ transport }) }}>
          <DispatchContext.Provider value={{ outcomes }}>
            <DetailView contentId="plex:266151" />
          </DispatchContext.Provider>
        </PeekContext.Provider>
      </FleetContext.Provider>
    </MantineProvider>,
  );
  beforeEach(() => { for (const k of Object.keys(entries)) delete entries[k]; contentState.info = { title: 'Hospital', type: 'movie' }; });

  it('an item on a screen reads "On <screen>" with Pause and Open, and PLAY is Start over there', async () => {
    entries['office-tv'] = { snapshot: { state: 'playing', currentItem: { contentId: 'plex:266151', title: 'Hospital' } } };
    mount();
    expect(screen.getByTestId('detail-playing-on-text')).toHaveTextContent('On Office Screen · Playing');
    fireEvent.click(screen.getByTestId('detail-on-toggle'));
    expect(transport.pause).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('detail-on-open')).toHaveTextContent('Open Office Screen');
    expect(screen.getByTestId('detail-play-now')).toHaveTextContent('Start over on Office Screen');
    await waitFor(() => expect(screen.getByTestId('detail-play-now')).not.toBeDisabled());
    fireEvent.click(screen.getByTestId('detail-play-now'));
    expect(transport.restartCurrent).toHaveBeenCalledTimes(1);
    expect(dispatchLeafVerb).not.toHaveBeenCalled();
  });

  it('an item on a screen, with nothing aimed: PLAY starts over there and the ▾ plays it on this device', async () => {
    entries['office-tv'] = { snapshot: { state: 'playing', currentItem: { contentId: 'plex:266151', title: 'Hospital' } } };
    mount();
    expect(screen.getByTestId('detail-play-now')).toHaveTextContent('Start over on Office Screen');
    pickDestination('local');
    await waitFor(() => expect(dispatchLeafVerb).toHaveBeenLastCalledWith('playNow', 'plex:266151', expect.objectContaining({ id: 'plex:266151' }), { entry: { point: 'details' }, targetIds: [] }));
    expect(transport.restartCurrent).not.toHaveBeenCalled();
  });

  describe('a game on a screen', () => {
    const run = (id, gameId) => ({ status: { reachable: true }, activities: [{ id, schema: 'game.session', version: 1, label: 'Sample Game', primary: true, payload: { gameId, title: 'Sample Game' },
      contexts: [{ schema: 'controls', version: 1, payload: { activityId: id, items: [{ id: 'save-and-stop', label: 'Save and stop', confirm: true, saves: true }] } }] }] });
    const mountGame = () => render(<MantineProvider><FleetContext.Provider value={fleet}><PeekContext.Provider value={{ getController: () => ({ transport }) }}>
      <DetailView contentId="retroarch:gb/sample" />
    </PeekContext.Provider></FleetContext.Provider></MantineProvider>);
    beforeEach(() => {
      contentState.info = { title: 'Sample Game', type: 'game' };
      entries['office-tv'] = { snapshot: { state: 'playing', currentItem: { contentId: 'arcade:gb/sample', title: 'Sample Game' } } };
    });
    afterEach(() => { delete fleet.activities; });

    it('offers the end that it takes, by name and for that game only, and no Pause', async () => {
      fleet.activities = new Map([['office-tv', run('g1', 'arcade:gb/sample')]]);
      mountGame();
      expect(screen.getByTestId('detail-playing-on-text')).toHaveTextContent('On Office Screen · Playing');
      expect(screen.queryByTestId('detail-on-toggle')).toBeNull();
      expect(screen.getByTestId('detail-on-open')).toHaveTextContent('Open Office Screen');
      fireEvent.click(screen.getByRole('button', { name: 'Save and stop: Sample Game on Office Screen' }));
      fireEvent.click(screen.getByRole('button', { name: 'Yes, save and stop: Sample Game on Office Screen' }));
      await waitFor(() => expect(apiMock).toHaveBeenCalledWith('api/v1/device/office-tv/activity-control', expect.objectContaining({ activityId: 'g1', action: 'save-and-stop', confirmed: true }), 'POST'));
    });

    it.each([['no activity of it is told', null], ['another game has begun there', run('g2', 'arcade:gb/other')]])('offers only the way to the screen while %s', (_when, activity) => {
      fleet.activities = new Map(activity ? [['office-tv', activity]] : []);
      mountGame();
      expect(within(screen.getByTestId('detail-playing-on')).getAllByRole('button').map((b) => b.textContent)).toEqual(['Open Office Screen']);
    });
  });

  it('a paused item offers Resume', () => {
    entries['office-tv'] = { snapshot: { state: 'paused', currentItem: { contentId: 'plex:266151' } } };
    mount();
    expect(screen.getByTestId('detail-on-toggle')).toHaveTextContent('Resume');
    fireEvent.click(screen.getByTestId('detail-on-toggle'));
    expect(transport.play).toHaveBeenCalledTimes(1);
  });

  it('PLAY spins while this item starts; the other verbs stay usable', () => {
    const outcomes = new Map([['a1', { attemptId: 'a1', targetId: 'office-tv', distance: 'far', kind: 'play', phase: 'running', status: 'running', item: { contentId: 'plex:266151' } }]]);
    mount(outcomes);
    expect(screen.getByTestId('detail-play-now')).toHaveAttribute('data-busy', 'true');
    expect(screen.getByTestId('detail-play-now')).toBeDisabled();
    // Beside the words, never over them.
    expect(screen.getByTestId('detail-play-now')).not.toHaveAttribute('data-loading');
    expect(screen.getByTestId('detail-play-now').querySelectorAll('.mantine-Loader-root')).toHaveLength(1);
    expect(screen.getByTestId('detail-play-choose')).not.toBeDisabled();
    expect(screen.getByTestId('detail-more')).not.toBeDisabled();
  });

  it('another item starting does not make this PLAY spin', async () => {
    const outcomes = new Map([['a1', { attemptId: 'a1', targetId: 'office-tv', distance: 'far', kind: 'play', phase: 'running', status: 'running', item: { contentId: 'plex:9' } }]]);
    mount(outcomes);
    expect(screen.getByTestId('detail-play-now')).not.toHaveAttribute('data-busy');
    await waitFor(() => expect(screen.getByTestId('detail-play-now')).not.toBeDisabled());
  });
});

// Owner ruling 2026-11-26: row 1 is three buttons; More ⋯ holds the rest.
describe('DetailView: row 1 and More ⋯', () => {
  const officeFleet = { devices: [{ id: 'office-tv', name: 'Office Screen', type: 'linux-pc', content_control: { type: 'websocket' } }], identity: { deviceId: 'browser:me' } };
  const onOffice = (ui) => { habitsStore().recordScreen('video', ['office-tv']); habitsStore().recordScreen('audio', ['office-tv']); return <MantineProvider><FleetContext.Provider value={officeFleet}>{ui}</FleetContext.Provider></MantineProvider>; };
  // What a person reads: the Play control's spare label (aria-hidden, there
  // only to hold its width) is left out.
  const seen = (b) => { const c = b.cloneNode(true); c.querySelectorAll('[aria-hidden="true"]').forEach((n) => n.remove()); return c.textContent.trim(); };
  const rowOne = () => [...screen.getByTestId('detail-row-one').querySelectorAll('button')].map((b) => seen(b) || b.getAttribute('aria-label'));
  const menuGroups = () => {
    const groups = [[]];
    for (const el of screen.getByTestId('detail-more-menu').querySelectorAll('[role="menuitem"], .mantine-Menu-divider')) {
      if (el.getAttribute('role') === 'menuitem') groups[groups.length - 1].push(el.textContent.trim());
      else groups.push([]);
    }
    return groups;
  };

  it('a film aimed at a screen: one Play control (its ▾) and More — no queue caption', () => {
    contentState.info = { title: 'Arrival', type: 'movie' };
    render(onOffice(<DetailView contentId="plex:55854" />));
    expect(rowOne()).toEqual(['Play on Office Screen', 'Choose where to play Arrival', 'More']);
    expect(screen.queryByTestId('detail-queue-where')).toBeNull();
    for (const id of ['detail-play-next', 'detail-up-next', 'detail-add', 'detail-show-briefly', 'detail-favourite', 'detail-watched']) {
      expect(screen.queryByTestId(id)).toBeNull();
    }
  });

  it('a film: More holds the queue named for its screen, Show briefly, Quality, household', async () => {
    contentState.info = { title: 'Arrival', type: 'movie' };
    const { PlaybackQualityProvider } = await import('../quality/PlaybackQualityProvider.jsx');
    render(onOffice(<PlaybackQualityProvider><DetailView contentId="plex:55854" /></PlaybackQualityProvider>));
    openMore();
    expect(menuGroups()).toEqual([
      ['Play Next on Office Screen', 'Play First on Office Screen', 'Add to Queue on Office Screen', 'Add on…'],
      ['Open in a new window', 'Show briefly on…'],
      ['Quality…'],
      ['Add to favourites', 'Mark watched', 'Mark unwatched'],
    ]);
    expect(mediaLog.detailMoreOpened).toHaveBeenCalledWith(expect.objectContaining({ contentId: 'plex:55854' }));
    fireEvent.click(screen.getByTestId('detail-add'));
    expect(dispatchLeafVerb).toHaveBeenLastCalledWith('add', 'plex:55854', expect.objectContaining({ title: 'Arrival' }), { entry: { point: 'details' } });
    expect(mediaLog.detailMorePicked).toHaveBeenCalledWith({ contentId: 'plex:55854', verb: 'add' });
  });

  it('a track: no Quality; the queue still names its screen', () => {
    contentState.info = { title: 'Song', type: 'track' };
    render(onOffice(<DetailView contentId="plex:777" />));
    expect(rowOne()).toEqual(['Play on Office Screen', 'Choose where to play Song', 'More']);
    openMore();
    expect(menuGroups()).toEqual([
      ['Play Next on Office Screen', 'Play First on Office Screen', 'Add to Queue on Office Screen', 'Add on…'],
      ['Open in a new window', 'Show briefly on…'],
      ['Add to favourites', 'Mark watched', 'Mark unwatched'],
    ]);
  });

  it('a show: Shuffle leads the queue, no watched marks', () => {
    contentState.info = { title: 'Bluey', type: 'show', childCount: 3 };
    render(<MantineProvider><DetailView contentId="plex:9" /></MantineProvider>);
    expect(rowOne()).toEqual(['Play here', 'Choose where to play Bluey', 'More']);
    // The Shuffle label is laid in unseen so switching Shuffle never moves the row.
    const spare = screen.getByTestId('detail-row-one').querySelector('.detail-play-label-spare');
    expect(spare?.textContent).toBe('Shuffle here');
    expect(spare).toHaveAttribute('aria-hidden', 'true');
    openMore();
    expect(menuGroups()).toEqual([
      ['Shuffle', 'Play Next', 'Play First', 'Add to Queue', 'Add on…'],
      ['Open in a new window', 'Show briefly on…'],
      ['Add to favourites'],
    ]);
  });

  it('Show briefly on… closes More and opens the screen picker', () => {
    render(onOffice(<DetailView contentId="plex:685088" />));
    pickMore('detail-show-briefly');
    expect(screen.queryByTestId('detail-more-menu')).toBeNull();
    expect(screen.getByTestId('picker-open')).toHaveAttribute('data-kind', 'showBrieflyOn');
    pickMore('detail-add-on');
    expect(screen.getByTestId('picker-open')).toHaveAttribute('data-kind', 'addOn');
    expect(mediaLog.detailMorePicked).toHaveBeenCalledWith({ contentId: 'plex:685088', verb: 'showBrieflyOn' });
  });

  it('keyboard: Enter from search lands on PLAY, More is a Tab stop, Esc closes its menu and stays on the page', async () => {
    contentState.info = { title: 'Arrival', type: 'movie' };
    const seen = vi.fn();
    document.addEventListener('keydown', seen);
    try {
      render(onOffice(<DetailView contentId="plex:55854" focusPlay />));
      const play = screen.getByTestId('detail-play-now');
      await waitFor(() => expect(document.activeElement).toBe(play));
      const more = screen.getByTestId('detail-more');
      expect(more.tagName).toBe('BUTTON');
      expect(more).not.toHaveAttribute('tabindex', '-1');
      // Tab order: PLAY → its ▾ → More.
      const tabbable = [...screen.getByTestId('detail-row-one').querySelectorAll('button')].filter((b) => b.tabIndex >= 0);
      expect(tabbable.map((b) => b.dataset.testid)).toEqual(['detail-play-now', 'detail-play-choose', 'detail-more']);
      more.focus();
      fireEvent.click(more);
      const menu = screen.getByTestId('detail-more-menu');
      await waitFor(() => expect(menu.contains(document.activeElement)).toBe(true));
      fireEvent.keyDown(document.activeElement, { key: 'Escape' });
      await waitFor(() => expect(screen.queryByTestId('detail-more-menu')).toBeNull());
      expect(document.activeElement).toBe(more);
      expect(pop).not.toHaveBeenCalled();
      expect(seen.mock.calls.some(([e]) => e.key === 'Escape')).toBe(false);
      expect(screen.getByTestId('detail-view')).toBeInTheDocument();
    } finally {
      document.removeEventListener('keydown', seen);
    }
  });
});

describe('DetailView Keep on Phone (lifecycle spec §3.2)', () => {
  const phone = { id: 'phone', name: 'Phone', type: 'phone', content_control: { provider: 'phone-inbox' } };
  const A = 'install-aaaa-1111';
  const view = (items = [], waiting = []) => ({
    ok: true, deviceId: 'phone', waiting, received: [], refused: [],
    installs: [{ installId: A, model: 'SM-S921U', current: true, live: true }],
    kept: { [A]: { items } },
  });
  const inProvider = (ui) => render(<MantineProvider><PhoneKeepsProvider>{ui}</PhoneKeepsProvider></MantineProvider>);

  it('offers Keep on Phone for an album and sends a durable keep to the phone in use', async () => {
    devicesOverride = [phone];
    contentState.info = { title: 'An album', type: 'album', itemType: 'container' };
    apiMock.mockImplementation((url) => Promise.resolve(String(url).includes('/keeps') ? view() : { items: [], ok: true }));
    inProvider(<DetailView contentId="plex:500" />);
    await waitFor(() => expect(apiMock).toHaveBeenCalledWith('api/v1/device/phone/keeps'));
    await waitFor(() => { openMore(); expect(screen.getByTestId('detail-keep-on')).toHaveTextContent('Keep on Phone'); });
    fireEvent.click(screen.getByTestId('detail-keep-on'));
    await waitFor(() => expect(apiMock).toHaveBeenCalledWith('api/v1/device/phone/keep',
      expect.objectContaining({ contentId: 'plex:500', title: 'An album', installId: A }), 'POST'));
  });

  it('says what the phone says about it, links to the phone page, and offers Remove when kept', async () => {
    devicesOverride = [phone];
    contentState.info = { title: 'A book', type: 'album', itemType: 'container' };
    apiMock.mockImplementation((url) => Promise.resolve(String(url).includes('/keeps')
      ? view([{ contentId: 'plex:501', state: 'downloading', done: 3, total: 12 }]) : { items: [] }));
    inProvider(<DetailView contentId="plex:501" />);
    await waitFor(() => expect(screen.getByTestId('detail-kept')).toHaveTextContent('Downloading 3 of 12 on Phone'));
    expect(screen.getByTestId('detail-kept-open')).toBeVisible();
    openMore();
    expect(screen.getByTestId('detail-unkeep-on')).toHaveTextContent('Remove from Phone');
  });

  it('a keep still waiting can be cancelled', async () => {
    devicesOverride = [phone];
    contentState.info = { title: 'A book', type: 'album', itemType: 'container' };
    apiMock.mockImplementation((url) => Promise.resolve(String(url).includes('/keeps')
      ? view([], [{ command: 'keep', commandId: 'k1', contentId: 'plex:502', installId: A, queuedAt: new Date().toISOString(), handedOver: false }])
      : { ok: true, items: [] }));
    inProvider(<DetailView contentId="plex:502" />);
    await waitFor(() => expect(screen.getByTestId('detail-kept')).toHaveTextContent(/Waiting for Phone · asked/));
    openMore();
    fireEvent.click(screen.getByTestId('detail-cancel-keep'));
    await waitFor(() => expect(apiMock).toHaveBeenCalledWith('api/v1/device/phone/keep/cancel', { commandId: 'k1' }, 'POST'));
  });

  it('offers nothing for video, and reads nothing for it', async () => {
    devicesOverride = [phone];
    contentState.info = { title: 'Arrival', type: 'movie' };
    inProvider(<DetailView contentId="plex:55854" />);
    openMore();
    expect(screen.queryByTestId('detail-keep-on')).toBeNull();
    expect(apiMock).not.toHaveBeenCalledWith('api/v1/device/phone/keeps');
  });
});

describe('DetailView of something to read', () => {
  it('Read names the screen it opens on, and Read here is under its arrow', () => {
    readOn = { elsewhere: true, label: 'Read on Study Mac', send: vi.fn(), choseHere: vi.fn() };
    contentState.info = { title: 'December 1985', type: 'issue', mediaType: 'document', format: 'readable_paged' };
    show('komga:b');
    fireEvent.click(screen.getByRole('button', { name: 'Read on Study Mac' }));
    expect(readOn.send).toHaveBeenCalledWith({ contentId: 'komga:b' }, 'December 1985');
    expect(navPush).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Other ways to read' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Read here' }));
    expect(readOn.choseHere).toHaveBeenCalled();
    expect(navPush).toHaveBeenCalledWith('read', expect.objectContaining({ contentId: 'komga:b' }));
  });
  it('names each other screen under its arrow, and sends it there in one press', () => {
    readOn = { elsewhere: false, label: 'Read', send: vi.fn(), choseHere: vi.fn(), screens: [{ id: 'den-tv', name: 'Den TV', note: 'Playing · will be replaced' }] };
    contentState.info = { title: 'December 1985', type: 'issue', mediaType: 'document', format: 'readable_paged' };
    show('komga:b');
    fireEvent.click(screen.getByRole('button', { name: 'Other ways to read' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /^Read on Den TV/ }));
    expect(readOn.send).toHaveBeenCalledWith({ contentId: 'komga:b' }, 'December 1985', ['den-tv']);
    expect(navPush).not.toHaveBeenCalled();
  });
  it('Read asks where while the chosen device is not known, and Read here is under its arrow', () => {
    readOn = { elsewhere: false, asks: true, label: 'Read on…', send: vi.fn(), choseHere: vi.fn() };
    contentState.info = { title: 'December 1985', type: 'issue', mediaType: 'document', format: 'readable_paged' };
    show('komga:b');
    fireEvent.click(screen.getByRole('button', { name: 'Read on…' }));
    expect(screen.getByTestId('picker-open')).toHaveAttribute('data-kind', 'playOn');
    expect(readOn.send).not.toHaveBeenCalled();
    expect(navPush).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Other ways to read' }));
    expect(screen.getByRole('menuitem', { name: 'Read here' })).toBeInTheDocument();
  });
  const show = (contentId) => render(<MantineProvider><DetailView contentId={contentId} /></MantineProvider>);
  it('a magazine opens in the reader or on a screen, and offers nothing to play', () => {
    contentState.info = { title: 'December 1985', type: 'issue', mediaType: 'document', format: 'readable_paged', metadata: { type: 'issue', parentTitle: 'Sample Geographic' } };
    show('komga:b');
    expect(screen.queryByTestId('detail-play-now')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Other ways to read' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Another screen…' }));
    expect(screen.getByTestId('picker-open')).toHaveAttribute('data-kind', 'playOn');
    fireEvent.click(screen.getByTestId('detail-read'));
    expect(navPush).toHaveBeenCalledWith('read', expect.objectContaining({ contentId: 'komga:b' }));
  });
  it('lists the issues beside it, each a way to its own page, and the way to the whole series', async () => {
    contentState.info = { title: 'December 1985', type: 'issue', mediaType: 'document', format: 'readable_paged', terms: { unit: 'issue', units: 'issues', parent: 'series', ordinal: 'Issue 7', roles: {} },
      relations: { credits: [], tree: [{ role: 'parent', kind: 'series', id: 'komga:series:s', title: 'Sample Geographic' }] }, metadata: { type: 'issue' } };
    apiMock.mockImplementation((url) => Promise.resolve(url === 'api/v1/siblings/komga/b'
      ? { items: ['a', 'b', 'c'].map((id) => ({ id: `komga:${id}`, title: `Issue ${id}`, type: 'issue' })), pagination: { total: 40 } } : { items: [] }));
    show('komga:b');
    const others = await screen.findByRole('region', { name: 'Other issues of Sample Geographic' });
    expect(screen.getByTestId('detail-place')).toHaveTextContent('Sample Geographic · Issue 7');
    expect(screen.queryByTestId('detail-facts')).toBeNull();
    expect(within(others).getAllByRole('listitem').map((row) => row.textContent)).toEqual(['Issue a', 'Issue c']);
    fireEvent.click(screen.getByTestId('detail-contents-row-komga:c'));
    expect(navPush).toHaveBeenCalledWith('item', { contentId: 'komga:c' });
    fireEvent.click(within(others).getByRole('button', { name: 'See all 40' }));
    expect(navPush).toHaveBeenCalledWith('catalog', expect.objectContaining({ label: 'Sample Geographic' }));
  });
  it('says that the issues beside it could not be read, and reads them again when asked', async () => {
    contentState.info = { title: 'December 1985', type: 'issue', mediaType: 'document', format: 'readable_paged', terms: { unit: 'issue', units: 'issues', parent: 'series', ordinal: 'Issue 7', roles: {} },
      relations: { credits: [], tree: [{ role: 'parent', kind: 'series', id: 'komga:series:s', title: 'Sample Geographic' }] }, metadata: { type: 'issue' } };
    let down = true;
    apiMock.mockImplementation((url) => {
      if (url !== 'api/v1/siblings/komga/failed') return Promise.resolve({ items: [] });
      return down ? Promise.reject(Object.assign(new Error('HTTP 502'), { status: 502 })) : Promise.resolve({ items: [{ id: 'komga:a', title: 'Issue a', type: 'issue' }], pagination: { total: 2 } });
    });
    show('komga:failed');
    const slot = await screen.findByTestId('detail-others-slot');
    const again = await within(slot).findByRole('button', { name: /Retry|Try again/ });
    expect(screen.queryByRole('region', { name: /^Other issues/ })).toBeNull();
    down = false;
    fireEvent.click(again);
    expect(await screen.findByRole('region', { name: 'Other issues of Sample Geographic' })).toBeInTheDocument();
  });
  it('says which page a magazine was left at', async () => {
    contentState.info = { title: 'December 1985', type: 'issue', mediaType: 'document', format: 'readable_paged' };
    apiMock.mockImplementation((url) => Promise.resolve(String(url).includes('carry-on')
      ? { items: [{ contentId: 'komga:b', playhead: 12, duration: 90, finished: false }] } : { items: [] }));
    show('komga:b');
    await waitFor(() => expect(screen.getByTestId('detail-progress')).toHaveTextContent('Page 12 of 90'));
  });
  it('an ebook opens in the reader', () => {
    contentState.info = { title: 'A Novel', type: 'ebook', mediaType: 'document', format: 'readable_flow', metadata: { type: 'ebook', fileFormat: 'epub' } };
    show('abs:e');
    fireEvent.click(screen.getByTestId('detail-read'));
    expect(navPush).toHaveBeenCalledWith('read', expect.objectContaining({ contentId: 'abs:e' }));
    expect(screen.queryByTestId('detail-play-now')).toBeNull();
  });
  it('an ebook in another kind of file says which, and has no Read', () => {
    contentState.info = { title: 'A Novel', type: 'ebook', mediaType: 'document', format: 'readable_flow', metadata: { type: 'ebook', fileFormat: 'mobi' } };
    show('abs:e');
    expect(screen.getByTestId('detail-closed-book')).toHaveTextContent('This book is a MOBI file, which can’t be opened here yet.');
    expect(screen.queryByTestId('detail-read')).toBeNull();
    expect(screen.queryByTestId('detail-play-now')).toBeNull();
  });
});
