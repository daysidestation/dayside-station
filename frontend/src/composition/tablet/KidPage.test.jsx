import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../../__app_modules/learning/school/browser/today.mjs', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    useTodaySections: (id) => (id === 'kid-a'
      ? { loaded: true, failed: false, sections: [
        { subject: 'math', servedToday: true },
        { subject: 'reading', next: { title: 'Chapter 3' } },
      ] }
      : { loaded: true, failed: true, sections: null }),
  };
});
vi.mock('../../hooks/useWebSocket.js', () => ({ useWebSocketSubscription: () => {} }));
const activity = vi.fn(() => true);
vi.mock('../../lib/kioskBridge.js', () => ({ reportActivity: (...a) => activity(...a) }));

const { default: KidPage } = await import('./KidPage.jsx');

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const ok = (body) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) });
const offer = { id: 'live-1', state: 'open', host: { id: 'kid-c', name: 'Kid C' }, guest: null, moves: [], createdAt: 'x', revision: 1 };
const granted = (now = Date.now()) => ({
  items: [{
    capabilityId: 'piano.games', subject: { kind: 'learner' }, decision: 'granted',
    period: { kind: 'interval', id: 'school-day:2026-12-15', startsAt: now - 1000, endsAt: now + 3600000 },
  }],
});

function server({ games = [], entitlement = { items: [] } } = {}) {
  const calls = [];
  const fetchImpl = vi.fn((url, init) => {
    calls.push([url, init]);
    if (url === '/api/v1/household/roster') return ok({ users: [{ id: 'kid-a', name: 'Kid A', group_label: null }] });
    if (url.startsWith('/api/v1/entitlements')) return ok(entitlement);
    if (url === '/api/v1/piano-games/chess/live') return ok({ games });
    return ok({ game: games[0] ?? null });
  });
  return { fetchImpl, calls };
}

function at(path, fetchImpl) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes><Route path="/tablet/kid/:userId" element={<KidPage fetchImpl={fetchImpl} />} /></Routes>
    </MemoryRouter>,
  );
}

describe("a child's page on the tablet", () => {
  beforeEach(() => { globalThis.localStorage.clear(); });

  it("shows their name and today's school work, and no chess to play alone", async () => {
    at('/tablet/kid/kid-a', server().fetchImpl);
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Kid A' })).toBeTruthy());
    expect(screen.getByText('1 of 2 done today')).toBeTruthy();
    expect(screen.getByText('Chapter 3')).toBeTruthy();
    expect(screen.queryByLabelText('Chess board')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Join' })).toBeNull();
  });

  it('says so when school work cannot be read, and offers no chess', async () => {
    at('/tablet/kid/kid-b', server().fetchImpl);
    expect(screen.getByText('School work is not available right now.')).toBeTruthy();
    expect(screen.queryByLabelText('Chess board')).toBeNull();
  });

  it('offers to join a game from the piano once school is done', async () => {
    const { fetchImpl, calls } = server({ games: [offer], entitlement: granted() });
    at('/tablet/kid/kid-a', fetchImpl);
    const join = await screen.findByRole('button', { name: 'Join' });
    expect(screen.getByText('Kid C wants to play chess')).toBeTruthy();
    await act(async () => { fireEvent.click(join); });
    const posted = calls.find(([url]) => url.endsWith('/live/live-1/join'));
    expect(JSON.parse(posted[1].body)).toEqual({ player: { id: 'kid-a', name: 'Kid A' }, deviceId: 'tablet' });
  });

  it('keeps Join closed until school is done', async () => {
    const denied = granted();
    denied.items[0].decision = 'denied';
    at('/tablet/kid/kid-a', server({ games: [offer], entitlement: denied }).fetchImpl);
    await screen.findByText("Finish today's school work first.");
    expect(screen.queryByRole('button', { name: 'Join' })).toBeNull();
  });

  it("joins anyway in the operator's test mode, with no device to count game time for", async () => {
    globalThis.__daysideTestMode = { until: Date.now() + 60_000 };
    try {
      const { fetchImpl, calls } = server({ games: [offer] });
      at('/tablet/kid/kid-a', fetchImpl);
      await waitFor(() => expect(screen.getByRole('heading', { name: 'Kid A' })).toBeTruthy());
      await act(async () => { fireEvent.click(await screen.findByRole('button', { name: 'Join' })); });
      expect(JSON.parse(calls.find(([url]) => url.endsWith('/live/live-1/join'))[1].body).deviceId).toBeNull();
    } finally { delete globalThis.__daysideTestMode; }
  });

  it('keeps Join closed when the answer cannot be read, and does not blame school for it', async () => {
    at('/tablet/kid/kid-a', server({ games: [offer], entitlement: { items: [] } }).fetchImpl);
    await screen.findByText("Can't check right now. Try again soon.");
    expect(screen.queryByText("Finish today's school work first.")).toBeNull();
    expect(screen.queryByRole('button', { name: 'Join' })).toBeNull();
  });

  it('remembers a finished game put away, when the page opens again', async () => {
    const ended = {
      ...offer, id: 'live-9', state: 'ended', fen: START, turn: 'w', check: false, revision: 5,
      host: { id: 'kid-c', name: 'Kid C', color: 'w', away: false, awayMs: 0 },
      guest: { id: 'kid-a', name: 'Kid A', color: 'b', away: false, awayMs: 0 },
      result: { reason: 'resigned', winner: 'b', by: 'kid-c' }, timing: { endOfferAfterMs: 120000 },
    };
    const first = at('/tablet/kid/kid-a', server({ games: [ended] }).fetchImpl);
    const done = await screen.findByRole('button', { name: 'Done' });
    await act(async () => { fireEvent.click(done); });
    first.unmount();
    at('/tablet/kid/kid-a', server({ games: [ended] }).fetchImpl);
    await screen.findByRole('heading', { name: 'Kid A' });
    expect(screen.queryByRole('button', { name: 'Done' })).toBeNull();
  });

  it("gives the page to this child's game and keeps the page window open while it is on", async () => {
    const playing = {
      ...offer, state: 'playing', fen: START, turn: 'w', check: false, revision: 2,
      host: { id: 'kid-c', name: 'Kid C', color: 'b', away: false, awayMs: 0 },
      guest: { id: 'kid-a', name: 'Kid A', color: 'w', away: false, awayMs: 0 },
      result: null, timing: { endOfferAfterMs: 120000 },
    };
    at('/tablet/kid/kid-a', server({ games: [playing] }).fetchImpl);
    await screen.findByText('Your move');
    expect(screen.queryByRole('heading', { name: 'Kid A' })).toBeNull();
    expect(screen.getByText('You play White')).toBeTruthy();
    await waitFor(() => expect(activity).toHaveBeenCalledWith('command'));
  });

  it('reads the games once per poll, not once per render, with the default fetch', async () => {
    const { fetchImpl, calls } = server({ games: [offer], entitlement: granted() });
    const saved = globalThis.fetch;
    globalThis.fetch = fetchImpl;
    try {
      render(
        <MemoryRouter initialEntries={['/tablet/kid/kid-a']}>
          <Routes><Route path="/tablet/kid/:userId" element={<KidPage />} /></Routes>
        </MemoryRouter>,
      );
      await screen.findByRole('button', { name: 'Join' });
      await new Promise((r) => { setTimeout(r, 300); });
      expect(calls.filter(([url]) => url === '/api/v1/piano-games/chess/live').length).toBeLessThanOrEqual(2);
      expect(calls.filter(([url]) => url.startsWith('/api/v1/entitlements')).length).toBe(1);
    } finally {
      globalThis.fetch = saved;
    }
  });
});
