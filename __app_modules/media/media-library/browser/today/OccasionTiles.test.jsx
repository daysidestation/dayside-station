// Usual for today (job 3): named rows, the likeliest first; Play sends the list to its usual
// device as the play's launchedFrom; Pick opens the list; no row until its list resolves.
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';

const apiMock = vi.fn();
vi.mock("../../../../../frontend/src/lib/api.mjs", () => ({ DaysideAPI: (...args) => apiMock(...args), normalizeImageUrl: (url) => url }));
vi.mock("../logging/mediaLog.js", () => {
  const stub = new Proxy({}, { get: (t, k) => (t[k] ??= vi.fn()) });
  return { default: stub, mediaLog: stub };
});

import { FleetContext } from "../fleet/FleetProvider.jsx";
import { OccasionTiles, useOccasionOffers, occasionLine, dispatchIdOf, occasionsPath } from "./OccasionTiles.jsx";
import mediaLog from "../logging/mediaLog.js";
import { READ_WAIT_MS } from "../fleet/useConnection.js";

const EVENING = { id: 'agenda:evening', name: 'Family Evening', target: 'agenda:evening', kind: 'agenda', mode: 'pick', usualScreen: 'fleet:living-tv' };
const MORNINGS = { id: 'program:mornings', name: 'Mornings', target: 'program:mornings', kind: 'program', mode: 'start', usualScreen: 'fleet:office-tv' };
const FILMS = { id: 'menu:films', name: 'Films', target: 'menu:films', kind: 'menu', mode: 'pick', usualScreen: 'fleet:living-tv' };

const DATA = {
  'api/v1/list/agenda/evening': { title: 'Family Evening — 2026-11-30', items: [{ id: 'a' }, { id: 'b' }] },
  'api/v1/queue/program/mornings': { items: [{ title: 'Genesis 12', duration: 600 }, { title: 'News', duration: 420 }, { title: 'Song', duration: 300 }], totalDuration: 1320 },
  'api/v1/list/menu/films': { items: [] },
};

const MORNING = [MORNINGS];
const names = { 'fleet:living-tv': 'Living Room TV', 'fleet:office-tv': 'Office TV' };
function Tiles({ occasions, run }) {
  const { offers, error, reload } = useOccasionOffers(occasions, 'browser:me');
  if (error) return <button type="button" onClick={reload}>failed</button>;
  if (!offers) return <p>waiting</p>;
  return offers.length ? <OccasionTiles offers={offers} run={run} nameFor={(id) => names[id] ?? null} /> : <p>none</p>;
}
function renderTiles(occasions, run = vi.fn()) {
  render(<MantineProvider><Tiles occasions={occasions} run={run} /></MantineProvider>);
  return run;
}

beforeEach(() => {
  vi.clearAllMocks();
  apiMock.mockImplementation((path) => (path in DATA ? Promise.resolve(DATA[path]) : Promise.reject(new Error(`unexpected ${path}`))));
});

describe('OccasionTiles', () => {
  it('draws the resolved occasions in order, each with its usual device and what it would do, and no clock time', async () => {
    renderTiles([{ ...EVENING, usualHour: 19 }, MORNINGS]);
    const first = await screen.findByTestId('home-occasion-agenda:evening');
    const second = screen.getByTestId('home-occasion-program:mornings');
    expect(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(first.textContent).toContain('Living Room TV');
    expect(first.textContent).toContain("This week's list");
    expect(second.textContent).toContain('Next: Genesis 12 · 3 items · 22 min');
    expect(second.textContent).toContain('Play onOffice TV');
    expect(document.body.textContent).not.toMatch(/\d:\d\d|\d ?[ap]m/i);
    expect(mediaLog.homeOccasionsShown).toHaveBeenCalledWith(expect.objectContaining({ offered: 2, shown: 2 }));
  });

  it('Play sends the list to its usual screen with the list as launchedFrom', async () => {
    const run = renderTiles([MORNINGS]);
    fireEvent.click(await screen.findByRole('button', { name: 'Play Mornings on Office TV' }));
    expect(run).toHaveBeenCalledWith('playNow',
      expect.objectContaining({ id: 'program:mornings', type: 'program', itemType: 'container' }),
      expect.objectContaining({
        targetIds: ['office-tv'],
        launchedFrom: { kind: 'program', id: 'program:mornings', name: 'Mornings' },
        entryPoint: { point: 'home', section: 'occasions', position: 0 },
      }));
  });

  it('Play asks where when its usual screen is not among the devices, or takes nothing', async () => {
    const run = vi.fn();
    const at = (devices) => <MantineProvider><FleetContext.Provider value={{ devices }}><Tiles occasions={MORNING} run={run} /></FleetContext.Provider></MantineProvider>;
    const { rerender } = render(at([]));
    for (const devices of [[], [{ id: 'office-tv', fleet: true }]]) {
      rerender(at(devices));
      fireEvent.click(await screen.findByRole('button', { name: 'Play Mornings on Office TV' }));
      expect(run).toHaveBeenLastCalledWith('playOn', expect.objectContaining({ id: 'program:mornings' }), expect.not.objectContaining({ targetIds: expect.anything() }));
    }
    rerender(at([{ id: 'office-tv', type: 'linux-pc', content_control: { provider: 'ws' } }]));
    fireEvent.click(screen.getByRole('button', { name: 'Play Mornings on Office TV' }));
    expect(run).toHaveBeenLastCalledWith('playNow', expect.anything(), expect.objectContaining({ targetIds: ['office-tv'] }));
  });

  it('says why it asks', async () => {
    const run = vi.fn();
    const at = (fleet) => <MantineProvider><FleetContext.Provider value={fleet}><Tiles occasions={MORNING} run={run} /></FleetContext.Provider></MantineProvider>;
    const { rerender } = render(at({ devices: [] }));
    fireEvent.click(await screen.findByRole('button', { name: /^Play Mornings/ }));
    expect(run.mock.lastCall[2].why).toBe('Office TV is not among the devices now');
    rerender(at({ devices: [{ id: 'office-tv', name: 'Office TV', fleet: true }] }));
    fireEvent.click(screen.getByRole('button', { name: /^Play Mornings/ }));
    expect(run.mock.lastCall[2].why).toBe('Office TV can’t play this');
  });

  it('a press before the devices are known waits for them, then goes to its usual screen, once', async () => {
    const run = vi.fn();
    const at = (fleet) => <MantineProvider><FleetContext.Provider value={fleet}><Tiles occasions={MORNING} run={run} /></FleetContext.Provider></MantineProvider>;
    const { rerender } = render(at({ devices: [], loading: true }));
    const button = await screen.findByRole('button', { name: /^Play Mornings/ });
    fireEvent.click(button); fireEvent.click(button);
    expect(run).not.toHaveBeenCalled();
    expect(button).toHaveAttribute('aria-busy', 'true');
    rerender(at({ devices: [{ id: 'office-tv', type: 'linux-pc', content_control: { provider: 'ws' } }], loading: false }));
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith('playNow', expect.anything(), expect.objectContaining({ targetIds: ['office-tv'] }));
    expect(button).not.toHaveAttribute('aria-busy', 'true');
  });

  it('Pick opens the list', async () => {
    const run = renderTiles([EVENING]);
    fireEvent.click(await screen.findByRole('button', { name: 'Pick from Family Evening' }));
    expect(run).toHaveBeenCalledWith('open', expect.objectContaining({ id: 'agenda:evening' }), { via: 'occasion' });
  });

  describe('the cover of a list to pick from', () => {
    const pictures = (items) => {
      apiMock.mockImplementation(async () => ({ items }));
      renderTiles([FILMS]);
      return screen.findByTestId('home-occasion-menu:films');
    };
    const shown = (tile) => [...tile.querySelectorAll('img')].map((img) => img.getAttribute('src'));
    const link = (n) => ({ id: `plex:${n}`, art: { url: null, shape: 'square' } });
    const at = (n) => `/api/v1/display/plex:${n}?w=240&h=240`;

    it('is four of what is in it, in one frame; its sign stays until all four are there', async () => {
      const tile = await pictures([{ id: 'plex:9', thumbnail: '/own.jpg' }, link(1), { id: 'app:webcam' }, link(2), link(3), link(4)]);
      expect(shown(tile)).toEqual(['/own.jpg', at(1), at(2), at(3)]);
      const mosaic = tile.querySelector('.art-mosaic');
      tile.querySelectorAll('img').forEach((img) => { expect(mosaic).not.toHaveAttribute('data-loaded'); fireEvent.load(img); });
      expect(mosaic).toHaveAttribute('data-loaded');
    });

    it('that does not load gives its place to the next, and under four the first stands alone, whole', async () => {
      const tile = await pictures([1, 2, 3, 4, 5].map(link));
      fireEvent.error(tile.querySelectorAll('img')[1]);
      expect(shown(tile)).toEqual([1, 3, 4, 5].map(at));
      fireEvent.error(tile.querySelectorAll('img')[0]);
      expect(shown(tile)).toEqual([at(3)]);
      expect(tile.querySelector('.art-frame__picture')).not.toBeNull();
    });

    it('is the sign of a list when nothing in it has one, never a document', async () => {
      const tile = await pictures([{ id: 'app:webcam' }]);
      expect(shown(tile)).toEqual([]);
      expect(tile.querySelector('.art-frame__sign .tabler-icon-list')).not.toBeNull();
    });
  });

  it('shows no tile for a list that does not resolve or holds nothing', async () => {
    renderTiles([{ ...MORNINGS, id: 'program:gone', target: 'program:gone' }, FILMS, EVENING]);
    await screen.findByTestId('home-occasion-agenda:evening');
    expect(screen.queryByTestId('home-occasion-program:gone')).toBeNull();
    expect(screen.queryByTestId('home-occasion-menu:films')).toBeNull();
    expect(mediaLog.homeOccasionUnresolved).toHaveBeenCalledWith(expect.objectContaining({ id: 'program:gone' }));
  });

  it('an Agenda week that is not published (only the weeks link, or a notice) has no tile', async () => {
    DATA['api/v1/list/agenda/unpublished'] = { notice: '2026-11-30: This week is not published.', items: [{ id: 'agenda:unpublished/weeks', title: 'Browse published weeks', itemType: 'container' }] };
    DATA['api/v1/list/agenda/navonly'] = { items: [{ id: 'agenda:navonly/weeks', title: 'Browse published weeks' }] };
    renderTiles([
      { ...EVENING, id: 'agenda:unpublished', target: 'agenda:unpublished' },
      { ...EVENING, id: 'agenda:navonly', target: 'agenda:navonly' },
      MORNINGS,
    ]);
    await screen.findByTestId('home-occasion-program:mornings');
    expect(screen.queryByTestId('home-occasion-agenda:unpublished')).toBeNull();
    expect(screen.queryByTestId('home-occasion-agenda:navonly')).toBeNull();
  });

  it('never sends it to a browser', async () => {
    const run = renderTiles([{ ...MORNINGS, usualScreen: 'browser:laptop' }]);
    fireEvent.click(await screen.findByRole('button', { name: /Play Mornings/ }));
    expect(run.mock.calls[0][2].targetIds).toBeUndefined();
  });

  it('offers nothing when no list resolves', async () => {
    renderTiles([FILMS]);
    await waitFor(() => expect(mediaLog.homeOccasionsShown).toHaveBeenCalledWith(expect.objectContaining({ shown: 0 })));
    expect(screen.getByText('none')).toBeInTheDocument();
  });
});

it('a list that never answers counts as one that failed', async () => {
  vi.useFakeTimers();
  try {
    apiMock.mockImplementation(() => new Promise(() => {}));
    renderTiles([FILMS]);
    expect(screen.getByText('waiting')).toBeInTheDocument();
    await act(async () => { vi.advanceTimersByTime(READ_WAIT_MS); });
    await act(async () => {});
    expect(screen.getByRole('button', { name: 'failed' })).toBeInTheDocument();
  } finally { vi.useRealTimers(); }
});

describe('helpers', () => {
  it('reads ids and lines', () => {
    expect(dispatchIdOf('fleet:office-tv')).toBe('office-tv');
    expect(dispatchIdOf('browser:abc')).toBeNull();
    expect(occasionsPath('fleet:living-tv')).toBe('api/v1/media/occasions?target=fleet%3Aliving-tv');
    expect(occasionLine(FILMS, { items: [1, 2, 3] })).toBe('Pick from 3');
    expect(occasionLine(MORNINGS, { items: [{ title: 'One', duration: 60 }] })).toBe('Next: One · 1 item · 1 min');
  });
});
