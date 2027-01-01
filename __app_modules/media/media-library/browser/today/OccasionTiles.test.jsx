// Usual for today (job 3): named rows, the likeliest first; Play sends the list to its usual
// device as the play's launchedFrom; Pick opens the list; each row fills when its own list answers.
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';

const apiMock = vi.fn();
vi.mock("../../../../../frontend/src/lib/api.mjs", () => ({ DaysideAPI: (...args) => apiMock(...args), normalizeImageUrl: (url) => url }));
vi.mock("../logging/mediaLog.js", () => {
  const stub = new Proxy({}, { get: (t, k) => (t[k] ??= vi.fn()) });
  return { default: stub, mediaLog: stub };
});

import { FleetContext } from "../fleet/FleetProvider.jsx";
import { OccasionTiles, useOccasionOffers, occasionLines, dispatchIdOf, occasionsPath } from "./OccasionTiles.jsx";
import mediaLog from "../logging/mediaLog.js";
import { setToken } from '@/lib/auth.js';
import { READ_WAIT_MS } from "../fleet/useConnection.js";

const EVENING = { id: 'agenda:evening', name: 'Family Evening', target: 'agenda:evening', kind: 'agenda', mode: 'pick', usualScreen: 'fleet:living-tv' };
const MORNINGS = { id: 'program:mornings', name: 'Mornings', target: 'program:mornings', kind: 'program', mode: 'start', usualScreen: 'fleet:office-tv' };
const FILMS = { id: 'menu:films', name: 'Films', target: 'menu:films', kind: 'menu', mode: 'pick', usualScreen: 'fleet:living-tv' };

const DATA = {
  'api/v1/list/agenda/evening': { title: 'Family Evening — 2026-11-30', items: [{ id: 'a' }, { id: 'b' }] },
  'api/v1/queue/program/mornings?limit=1': { items: [{ title: 'Genesis 12', duration: 600 }], totalDuration: 600, whole: { count: 3, totalDuration: 1320, thumbnail: '/news.jpg' } },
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
    await screen.findByText("This week's list");
    const first = screen.getByTestId('home-occasion-agenda:evening');
    const second = screen.getByTestId('home-occasion-program:mornings');
    expect(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(first.textContent).toContain('Living Room TV');
    expect(first.textContent).toContain("This week's list");
    expect(second.textContent).toContain('Next: Genesis 12 · 3 items · 22 min');
    expect(second.textContent).toContain('Play onOffice TV');
    expect(document.body.textContent).not.toMatch(/\d:\d\d|\d ?[ap]m/i);
    await waitFor(() => expect(mediaLog.homeOccasionsShown).toHaveBeenCalledWith(expect.objectContaining({ offered: 2, shown: 2 })));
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
    const pictures = async (items) => {
      apiMock.mockImplementation(async () => ({ items }));
      renderTiles([FILMS]);
      await screen.findByText('Living Room TV');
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

  it('a list that cannot be read or holds nothing keeps its place, says so and offers no play', async () => {
    renderTiles([{ ...MORNINGS, id: 'program:gone', target: 'program:gone' }, FILMS, EVENING]);
    await screen.findByText("This week's list");
    const gone = screen.getByTestId('home-occasion-program:gone');
    expect(gone).toHaveTextContent('Couldn’t load what is in it');
    expect(within(gone).getAllByRole('button').map((el) => el.textContent)).toEqual(['Retry']);
    const none = screen.getByTestId('home-occasion-menu:films');
    expect(none).toHaveTextContent('Nothing in it now');
    expect(within(none).queryByRole('button')).toBeNull();
    apiMock.mockResolvedValue({ items: [{ title: 'Back' }], whole: { count: 1, totalDuration: 60, thumbnail: null } });
    fireEvent.click(within(gone).getByRole('button', { name: 'Retry Mornings' }));
    expect(await within(gone).findByText('Next: Back')).toBeInTheDocument();
    expect(mediaLog.homeOccasionUnresolved).toHaveBeenCalledWith(expect.objectContaining({ id: 'program:gone' }));
  });

  it('an Agenda week that is not published (only the weeks link, or a notice) offers nothing to pick', async () => {
    DATA['api/v1/list/agenda/unpublished'] = { notice: '2026-11-30: This week is not published.', items: [{ id: 'agenda:unpublished/weeks', title: 'Browse published weeks', itemType: 'container' }] };
    DATA['api/v1/list/agenda/navonly'] = { items: [{ id: 'agenda:navonly/weeks', title: 'Browse published weeks' }] };
    renderTiles([
      { ...EVENING, id: 'agenda:unpublished', target: 'agenda:unpublished' },
      { ...EVENING, id: 'agenda:navonly', target: 'agenda:navonly' },
      MORNINGS,
    ]);
    await screen.findByText('Next: Genesis 12');
    for (const id of ['unpublished', 'navonly']) {
      const row = screen.getByTestId(`home-occasion-agenda:${id}`);
      expect(row).toHaveTextContent(id === 'unpublished' ? 'This week is not published.' : 'Nothing in it now');
      expect(row.textContent.includes('Nothing in it now')).toBe(id === 'navonly');
      expect(within(row).queryByRole('button')).toBeNull();
    }
  });

  it('a list that comes with a notice is picked from as any other, and the notice says which list it is', async () => {
    const weeks = { id: 'agenda:evening/weeks', title: 'Past weeks' };
    for (const notice of ['No Family Evening on Wed Dec 23. Next: Wed Dec 30.', "Showing Wed Dec 16's list"]) {
      apiMock.mockResolvedValue({ notice, items: [{ id: 'a' }, weeks] });
      const run = vi.fn();
      const { unmount } = render(<MantineProvider><Tiles occasions={[EVENING]} run={run} /></MantineProvider>);
      expect(await screen.findByText(notice)).toBeInTheDocument();
      expect(document.body.textContent).not.toContain("This week's list");
      fireEvent.click(screen.getByRole('button', { name: 'Pick from Family Evening' }));
      expect(run).toHaveBeenCalledWith('open', expect.anything(), expect.anything());
      unmount();
    }
  });

  it('a list whose file cannot be read is a failure, with Retry', async () => {
    apiMock.mockImplementation((path) => Promise.resolve(path in DATA && !path.includes('agenda') ? DATA[path]
      : { unreadable: true, notice: "This list can't be read right now.", items: [{ id: 'agenda:evening/weeks' }] }));
    renderTiles([MORNINGS, EVENING]);
    await screen.findByText('Next: Genesis 12');
    const row = screen.getByTestId('home-occasion-agenda:evening');
    expect(row).toHaveTextContent('Couldn’t load what is in it');
    expect(within(row).getByRole('button', { name: 'Retry Family Evening' })).toBeInTheDocument();
    expect(row).not.toHaveTextContent('Nothing in it now');
  });

  it('a row that is refused offers Sign in, and is read again once somebody has', async () => {
    let signedIn = false;
    apiMock.mockImplementation((path) => (path.includes('agenda') && !signedIn
      ? Promise.reject(Object.assign(new Error('401'), { status: 401 })) : Promise.resolve(DATA[path])));
    renderTiles([MORNINGS, EVENING]);
    await screen.findByText('Next: Genesis 12');
    const row = screen.getByTestId('home-occasion-agenda:evening');
    expect(within(row).getAllByRole('button').map((el) => el.textContent)).toEqual(['Sign in']);
    signedIn = true;
    await act(async () => { setToken('someone'); });
    expect(await within(row).findByText("This week's list")).toBeInTheDocument();
  });

  it('a list that starts by chance names nothing as next', async () => {
    apiMock.mockResolvedValue({ items: [{ title: 'Genesis 12' }], whole: { count: 3, totalDuration: 1320, thumbnail: null, startsByChance: true } });
    renderTiles([MORNINGS]);
    await waitFor(() => expect(screen.getByTestId('home-occasion-program:mornings')).toHaveTextContent('3 items · 22 min'));
    expect(document.body.textContent).not.toContain('Next:');
  });

  it('says when its usual device does not report, and still plays there', async () => {
    const device = { id: 'office-tv', name: 'Office TV', type: 'linux-pc', content_control: { provider: 'ws' }, state: 'unknown' };
    const at = (state) => <MantineProvider><FleetContext.Provider value={{ devices: [{ ...device, state }], entries: new Map(), statesKnown: true }}><Tiles occasions={MORNING} run={run} /></FleetContext.Provider></MantineProvider>;
    const run = vi.fn();
    const { rerender } = render(at('unknown'));
    const button = await screen.findByRole('button', { name: 'Play Mornings on Office TV (not reporting)' });
    expect(button).toHaveTextContent('Not reportingOffice TV');
    fireEvent.click(button);
    expect(run).toHaveBeenCalledWith('playNow', expect.anything(), expect.objectContaining({ targetIds: ['office-tv'] }));
    rerender(at('idle'));
    expect(screen.getByRole('button', { name: 'Play Mornings on Office TV' })).toHaveTextContent('Play onOffice TV');
  });

  it('each row stands in its place at once and fills by itself; one that is slow holds up no other', async () => {
    const slow = Promise.withResolvers();
    const respond = apiMock.getMockImplementation();
    apiMock.mockImplementation((path) => (path.includes('queue/program/mornings') ? slow.promise : respond(path)));
    renderTiles([MORNINGS, EVENING]);
    const rows = () => screen.getAllByTestId(/^home-occasion-/).map((el) => el.dataset.testid);
    const order = ['home-occasion-program:mornings', 'home-occasion-agenda:evening'];
    expect(rows()).toEqual(order);
    expect(await screen.findByText("This week's list")).toBeInTheDocument();
    const waiting = screen.getByTestId('home-occasion-program:mornings');
    const places = () => waiting.querySelectorAll('.occasion-tile-line').length;
    expect([rows(), places(), waiting.textContent.includes('Next:')]).toEqual([order, 1, false]);
    expect(waiting).toHaveTextContent('Mornings');
    await act(async () => { slow.resolve(DATA['api/v1/queue/program/mornings?limit=1']); });
    expect(waiting).toHaveTextContent('Next: Genesis 12');
    expect([rows(), places()]).toEqual([order, 1]);
  });

  it('Play pressed before its list has answered starts once it has; not when it holds nothing', async () => {
    for (const [answer, plays] of [[DATA['api/v1/queue/program/mornings?limit=1'], 1], [{ items: [], whole: { count: 0, totalDuration: 0, thumbnail: null } }, 0]]) {
      const slow = Promise.withResolvers();
      apiMock.mockReturnValue(slow.promise);
      const run = vi.fn();
      const { unmount } = render(<MantineProvider><Tiles occasions={MORNING} run={run} /></MantineProvider>);
      fireEvent.click(screen.getByRole('button', { name: /^Play Mornings/ }));
      expect(run).not.toHaveBeenCalled();
      await act(async () => { slow.resolve(answer); });
      expect(run).toHaveBeenCalledTimes(plays);
      unmount();
    }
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
    expect(screen.getByTestId('home-occasion-menu:films')).toHaveTextContent('Films');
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
    expect(occasionLines(FILMS, { count: 3 }, 'Den TV')).toEqual(['Den TV', 'Pick from 3']);
    expect(occasionLines(FILMS, null, 'Den TV')).toEqual(['Den TV']);
    expect(occasionLines(MORNINGS, { next: { title: 'One' }, count: 1, totalDuration: 60 })).toEqual(['Next: One', '1 item · 1 min']);
  });
});
