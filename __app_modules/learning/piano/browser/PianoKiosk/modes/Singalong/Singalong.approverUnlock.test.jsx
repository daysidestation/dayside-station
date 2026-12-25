import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { Singalong } from './Singalong.jsx';
import PianoUserContext from '../../PianoUserContext.jsx';
import ApproverUnlockContext from '../../ApproverUnlockContext.jsx';

const h = vi.hoisted(() => ({ read: vi.fn(), log: { info: vi.fn(), warn: vi.fn() } }));
vi.mock('../../../../../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: (...args) => h.read(...args) }));
vi.mock('../../../../../../../frontend/src/hooks/useWebSocket.js', () => ({ useWebSocketSubscription: () => {} }));
vi.mock('../../../../../../../frontend/src/lib/logging/Logger.js', () => ({ default: () => ({ child: () => h.log }) }));
vi.mock('../Karaoke/Karaoke.jsx', () => ({ Karaoke: () => <div>Karaoke content</div> }));

// The household gate is closed (everyone-finished-schoolwork not met), as on a holiday.
const CLOSED = { items: [{
  capabilityId: 'piano.karaoke', subject: { kind: 'learner', id: 'kid-one' },
  period: { kind: 'interval', id: 'school-day:2026-12-24', startsAt: Date.now() - 1000, endsAt: Date.now() + 60000 },
  decision: 'denied', basisState: 'unsatisfied', degraded: false, reasons: [{ code: 'THRESHOLD_NOT_MET' }],
}] };

function mount({ user, parents = ['dad'], open = false }) {
  const requestUnlock = vi.fn(() => true);
  const unlocks = {
    isUnlocked: (area, id) => open && area === 'karaoke' && id === user,
    isApproverProfile: (id) => parents.includes(id),
    requestUnlock,
  };
  render(
    <PianoUserContext.Provider value={{ currentUser: user, users: [], setCurrentUser: () => {} }}>
      <ApproverUnlockContext.Provider value={unlocks}>
        <MemoryRouter initialEntries={['/piano/singalong']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
          <Routes><Route path="/piano/singalong/*" element={<Singalong />} /></Routes>
        </MemoryRouter>
      </ApproverUnlockContext.Provider>
    </PianoUserContext.Provider>,
  );
  return requestUnlock;
}
const settle = () => act(async () => { await Promise.resolve(); });

beforeEach(() => { h.read.mockReset().mockResolvedValue(CLOSED); });

describe('karaoke parent escape hatch', () => {
  it("a parent's profile gets an Admin unlock button that asks for the karaoke area", async () => {
    const requestUnlock = mount({ user: 'dad' }); await settle();
    expect(screen.queryByText('Karaoke content')).toBeNull();
    fireEvent.click(screen.getByTestId('karaoke-parent-unlock'));
    expect(requestUnlock).toHaveBeenCalledWith('karaoke', undefined);
  });
  it("a child's profile never sees the button and stays closed", async () => {
    mount({ user: 'kid-one' }); await settle();
    expect(screen.queryByTestId('karaoke-parent-unlock')).toBeNull();
    expect(screen.queryByText('Karaoke content')).toBeNull();
  });
  it('an open parent unlock opens karaoke even though the household gate is closed', async () => {
    mount({ user: 'dad', open: true }); await settle();
    await screen.findByText('Karaoke content');
  });
  it("another profile's unlock does not open it", async () => {
    const unlocks = { isUnlocked: (_a, id) => id === 'dad', isApproverProfile: () => false, requestUnlock: vi.fn() };
    render(
      <PianoUserContext.Provider value={{ currentUser: 'kid-one', users: [], setCurrentUser: () => {} }}>
        <ApproverUnlockContext.Provider value={unlocks}>
          <MemoryRouter initialEntries={['/piano/singalong']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
            <Routes><Route path="/piano/singalong/*" element={<Singalong />} /></Routes>
          </MemoryRouter>
        </ApproverUnlockContext.Provider>
      </PianoUserContext.Provider>,
    );
    await settle();
    expect(screen.queryByText('Karaoke content')).toBeNull();
  });
});
