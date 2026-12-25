import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const calls = [];
let codeAnswer = null;
let statusStalls = false;
let statusAnswer = null;
let pollAnswer = () => ({ state: 'pending' });
const baseStatus = () => ({ parents: ['parent_1'], configured: true, idleMs: 300_000, lockedOutUntil: null, lockedOutForMs: 0, phones: { parent_1: 'ready' }, unlock: null, asks: [] });
vi.mock('../../../../../frontend/src/lib/api.mjs', () => ({
  DaysideAPI: vi.fn(async (path, body, method) => {
    calls.push({ path, body, method });
    if (path === 'api/v1/piano/users') return { users: [{ id: 'parent_1', name: 'Pat', schoolLearner: false }, { id: 'child_1', name: 'Kid', schoolLearner: true }] };
    if (path === 'api/v1/state-gates/parent-unlock' && method === 'POST') return codeAnswer(body);
    const isStatus = path === 'api/v1/state-gates/parent-unlock' || path.startsWith('api/v1/state-gates/parent-unlock?');
    if (isStatus && statusStalls) return new Promise(() => {});
    if (isStatus) return statusAnswer ? statusAnswer() : baseStatus();
    if (path === 'api/v1/state-gates/parent-unlock/phone' && method === 'POST') return { ok: true, requestId: 'apr-000000000001', expiresAt: Date.now() + 600_000 };
    if (path.startsWith('api/v1/state-gates/parent-unlock/phone/')) return pollAnswer();
    if (path.startsWith('api/v1/entitlements')) {
      const q = new URLSearchParams(path.split('?')[1]);
      return { items: [{ capabilityId: q.get('capabilityId'), subject: { id: q.get('subjectId') }, period: { id: q.get('periodId') }, decision: 'granted', basisState: 'satisfied', degraded: false, validUntil: Date.now() + 300_000 }] };
    }
    return { ok: true };
  }),
}));

import { PianoUserProvider, usePianoUser } from './PianoUserContext.jsx';
import { ApproverUnlockProvider, useApproverUnlock } from './ApproverUnlockContext.jsx';
import ApproverAreaGate from './ApproverAreaGate.jsx';
import ActivePianoContext from './PianoConfig.jsx';
import { activitySignal } from './activitySignal.js';

let api = null;
function Probe() {
  const user = usePianoUser();
  const unlocks = useApproverUnlock();
  api = { ...user, ...unlocks };
  window.__navigate = useNavigate();
  return <span data-testid="where">{useLocation().pathname}</span>;
}

function kiosk(start = '/piano/test') {
  return render(
    <MemoryRouter initialEntries={[start]}>
      <ActivePianoContext.Provider value={{ config: {}, pianoId: 'test', basePath: '/piano/test' }}>
        <PianoUserProvider pianoId="test">
          <ApproverUnlockProvider>
            <Probe />
            <Routes>
              <Route path="/piano/test" element={<div>home</div>} />
              <Route path="/piano/test/games/*" element={<ApproverAreaGate area="games"><div>the game</div></ApproverAreaGate>} />
            </Routes>
          </ApproverUnlockProvider>
        </PianoUserProvider>
      </ActivePianoContext.Provider>
    </MemoryRouter>,
  );
}

const typeCode = async (code) => {
  for (const digit of code) fireEvent.click(screen.getByRole('button', { name: digit }));
  await act(async () => { await new Promise((r) => setTimeout(r, 300)); });
};

beforeEach(() => {
  calls.length = 0;
  localStorage.clear();
  codeAnswer = (body) => ({ ok: true, validUntil: Date.now() + 300_000, areas: body.areas });
  statusAnswer = null;
  pollAnswer = () => ({ state: 'pending' });
});
afterEach(() => vi.useRealTimers());

describe('parent-locked areas on the kiosk', () => {
  it('choosing a parent profile is free and persists; only Games asks', async () => {
    localStorage.setItem('piano:user:test', 'parent_1');
    kiosk('/piano/test');
    await waitFor(() => expect(api.currentUser).toBe('parent_1'));
    expect(screen.getByText('home')).toBeTruthy();
    expect(screen.queryByTestId('parent-code-pad')).toBeNull();
  });

  it('a parent entering Games (any route in) gets the pad; the code opens it with both areas', async () => {
    localStorage.setItem('piano:user:test', 'parent_1');
    kiosk('/piano/test/games/checkers');
    await screen.findByTestId('parent-code-pad');
    expect(screen.queryByText('the game')).toBeNull();
    expect(screen.getByText('Unlock Games')).toBeTruthy();
    expect(screen.getByTestId('parent-code-phone-parent_1').textContent).toBe('Approve on my phone');
    await typeCode('123456');
    await screen.findByText('the game');
    const post = calls.find((c) => c.path === 'api/v1/state-gates/parent-unlock' && c.method === 'POST');
    expect(post.body).toMatchObject({ subjectId: 'parent_1', areas: ['games', 'curfew', 'karaoke'], code: '123456' });
    expect(api.anyUnlocked).toBe(true);
    expect(api.isUnlocked('curfew')).toBe(true);
  });

  it('Cancel goes home; a child\'s Games never ask', async () => {
    localStorage.setItem('piano:user:parent_1', '');
    localStorage.setItem('piano:user:test', 'parent_1');
    kiosk('/piano/test/games/checkers');
    await screen.findByTestId('parent-code-pad');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/piano/test'));
    act(() => api.setCurrentUser('child_1'));
    expect(screen.queryByTestId('parent-code-pad')).toBeNull();
  });

  it('switching to a parent while inside Games asks there', async () => {
    localStorage.setItem('piano:user:test', 'child_1');
    kiosk('/piano/test/games/checkers');
    await screen.findByText('the game');
    act(() => api.setCurrentUser('parent_1'));
    await screen.findByTestId('parent-code-pad');
    expect(screen.queryByText('the game')).toBeNull();
  });

  it('a parent lifts the curfew for a child (curfew only); picking someone else re-locks it', async () => {
    localStorage.setItem('piano:user:test', 'child_1');
    kiosk('/piano/test');
    await waitFor(() => expect(api.ready).toBe(true));
    act(() => { api.requestUnlock('curfew'); });
    expect(screen.getByText('Lift the curfew')).toBeTruthy();
    expect(screen.getByTestId('parent-code-phone-parent_1').textContent).toBe("Approve on Pat's phone");
    await typeCode('654321');
    await waitFor(() => expect(api.isUnlocked('curfew')).toBe(true));
    const post = calls.find((c) => c.method === 'POST' && c.path === 'api/v1/state-gates/parent-unlock');
    expect(post.body).toMatchObject({ subjectId: 'child_1', areas: ['curfew'] });
    expect(api.isUnlocked('games')).toBe(false);
    act(() => api.setCurrentUser('parent_1'));
    await waitFor(() => expect(api.anyUnlocked).toBe(false));
    expect(calls.some((c) => c.path.endsWith('/parent-unlock/lock') && c.body.subjectId === 'child_1')).toBe(true);
  });

  it('Lock re-locks everything on the server and announces; a wrong code opens nothing', async () => {
    codeAnswer = () => ({ ok: false, reason: 'wrong' });
    localStorage.setItem('piano:user:test', 'parent_1');
    kiosk('/piano/test/games/x');
    await screen.findByTestId('parent-code-pad');
    await typeCode('000000');
    await screen.findByText('That code did not work. Try again.');
    expect(api.anyUnlocked).toBe(false);
    codeAnswer = (body) => ({ ok: true, validUntil: Date.now() + 300_000, areas: body.areas });
    await typeCode('111111');
    await screen.findByText('the game');
    const seq = api.lockSeq;
    act(() => api.lockAll('header'));
    expect(api.anyUnlocked).toBe(false);
    expect(api.lockSeq).toBe(seq + 1);
    expect(calls.find((c) => c.path.endsWith('/parent-unlock/lock')).body).toMatchObject({ subjectId: 'parent_1', areas: ['games', 'curfew', 'karaoke'], reason: 'header' });
    await screen.findByTestId('parent-code-pad');
    // The shell goes home on Lock: the area's pad goes with it, nothing left asking.
    act(() => { window.__navigate('/piano/test'); });
    await waitFor(() => expect(screen.queryByTestId('parent-code-pad')).toBeNull());
    expect(screen.getByText('home')).toBeTruthy();
  });

  it('five minutes without use re-locks in place', async () => {
    localStorage.setItem('piano:user:test', 'parent_1');
    kiosk('/piano/test/games/x');
    await screen.findByTestId('parent-code-pad');
    await typeCode('123456');
    await screen.findByText('the game');
    const spy = vi.spyOn(activitySignal, 'lastActivityAt').mockReturnValue(Date.now() - 301_000);
    const realNow = Date.now;
    Date.now = () => realNow() + 301_000;
    try {
      await act(async () => { await new Promise((r) => setTimeout(r, 5_200)); });
    } finally { Date.now = realNow; spy.mockRestore(); }
    expect(api.anyUnlocked).toBe(false);
    expect(calls.some((c) => c.path.endsWith('/parent-unlock/lock') && c.body.reason === 'idle')).toBe(true);
    await screen.findByTestId('parent-code-pad');
  }, 15_000);
});

describe('a status read that never answers', () => {
  afterEach(() => { statusStalls = false; vi.useRealTimers(); });

  it("does not leave a child's Games blank", async () => {
    statusStalls = true;
    localStorage.setItem('piano.currentUser.test', 'child_1');
    vi.useFakeTimers({ shouldAdvanceTime: true });
    kiosk('/piano/test/games/x');
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    await act(async () => { api.setCurrentUser('child_1'); });
    await waitFor(() => expect(screen.getByText('the game')).toBeTruthy());
  });
});

describe('the server is the one truth for lockout and phone unlocks', () => {
  it('a pad opened from a clean cached status greys its keys the moment the fresh status says locked', async () => {
    localStorage.setItem('piano:user:test', 'parent_1');
    let locked = false;
    statusAnswer = () => ({ ...baseStatus(), ...(locked ? { lockedOutUntil: 1, lockedOutForMs: 120_000 } : {}) });
    kiosk('/piano/test');
    await waitFor(() => expect(api.ready).toBe(true));
    locked = true; // locked out elsewhere since the last read
    act(() => { api.requestUnlock('games'); });
    await waitFor(() => expect(screen.getByRole('button', { name: '5' }).disabled).toBe(true));
    expect(screen.getByTestId('parent-code-status').textContent).toMatch(/Too many tries\. Try again in 2 min/);
    // The phone is never blocked by it.
    const phone = screen.getByTestId('parent-code-phone-parent_1');
    expect(phone.disabled).toBe(false);
    fireEvent.click(phone);
    await waitFor(() => expect(calls.some((c) => c.path.endsWith('/parent-unlock/phone') && c.body.approverId === 'parent_1')).toBe(true));
    // Asking again while it waits is allowed (the server refreshes the one request).
    await waitFor(() => expect(screen.getByTestId('parent-code-phone-parent_1').textContent).toMatch(/Ask again/));
    expect(screen.getByTestId('parent-code-phone-parent_1').disabled).toBe(false);
  });

  it('locked out with a phone ready: the keys grey, the phone still asks, no setup words anywhere', async () => {
    statusAnswer = () => ({ ...baseStatus(), lockedOutUntil: 1, lockedOutForMs: 95_000 });
    localStorage.setItem('piano:user:test', 'parent_1');
    kiosk('/piano/test/games/x');
    await screen.findByTestId('parent-code-pad');
    await waitFor(() => expect(screen.getByRole('button', { name: '1' }).disabled).toBe(true));
    expect(screen.getByTestId('parent-code-phone-parent_1').disabled).toBe(false);
    expect(screen.queryByTestId('parent-code-note')).toBeNull();
    expect(screen.getByTestId('parent-code-pad').textContent).not.toMatch(/set ?up/i);
  });

  it('no parent has a phone for piano unlock: says so plainly, code only, also while locked out', async () => {
    statusAnswer = () => ({ ...baseStatus(), phones: { parent_1: 'none' }, lockedOutUntil: 1, lockedOutForMs: 95_000 });
    localStorage.setItem('piano:user:test', 'parent_1');
    kiosk('/piano/test/games/x');
    await screen.findByTestId('parent-code-pad');
    await waitFor(() => expect(screen.getByTestId('parent-code-note').textContent)
      .toBe('No phone can approve unlocks. Use the admin code.'));
    expect(screen.queryByTestId('parent-code-phone-parent_1')).toBeNull();
    expect(screen.getByTestId('parent-code-pad').textContent).not.toMatch(/set ?up/i);
  });

  it('the phone method not wired: no phone button and no note', async () => {
    statusAnswer = () => ({ ...baseStatus(), phones: {} });
    localStorage.setItem('piano:user:test', 'parent_1');
    kiosk('/piano/test/games/x');
    await screen.findByTestId('parent-code-pad');
    await waitFor(() => expect(calls.some((c) => c.path.includes('parent-unlock?'))).toBe(true));
    expect(screen.queryByTestId('parent-code-note')).toBeNull();
    expect(screen.queryByTestId('parent-code-phone-parent_1')).toBeNull();
  });

  it('a wrong code that starts a lockout greys the keys at once', async () => {
    codeAnswer = () => ({ ok: false, reason: 'wrong', lockedOutUntil: 1, lockedOutForMs: 30_000 });
    localStorage.setItem('piano:user:test', 'parent_1');
    kiosk('/piano/test/games/x');
    await screen.findByTestId('parent-code-pad');
    await typeCode('000000');
    await waitFor(() => expect(screen.getByRole('button', { name: '1' }).disabled).toBe(true));
    expect(screen.getByTestId('parent-code-status').textContent).toMatch(/Try again in 30 s/);
  });

  it('a phone approval given after the pad closed opens the area here', async () => {
    localStorage.setItem('piano:user:test', 'child_1');
    let approved = false;
    statusAnswer = () => ({ ...baseStatus(), unlock: approved ? { subjectId: 'child_1', areas: ['curfew'], validUntil: 1, validForMs: 240_000 } : null });
    kiosk('/piano/test');
    await waitFor(() => expect(api.ready).toBe(true));
    act(() => { api.requestUnlock('curfew'); });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    approved = true;
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await act(async () => { await vi.advanceTimersByTimeAsync(16_000); });
    await waitFor(() => expect(api.isUnlocked('curfew')).toBe(true));
  });

  it('a right code goes straight on: no setup question, no enrol ask', async () => {
    statusAnswer = () => ({ ...baseStatus(), phones: { parent_1: 'none' } });
    localStorage.setItem('piano:user:test', 'child_1');
    kiosk('/piano/test');
    await waitFor(() => expect(api.ready).toBe(true));
    act(() => { api.requestUnlock('curfew'); });
    await typeCode('123456');
    await waitFor(() => expect(screen.queryByTestId('parent-code-pad')).toBeNull());
    expect(api.isUnlocked('curfew')).toBe(true);
    expect(calls.some((c) => c.path.endsWith('/parent-unlock/phone'))).toBe(false);
  });

  it('a just-used code says to wait for the next one, counts nothing and does not shake', async () => {
    codeAnswer = () => ({ ok: false, reason: 'used' });
    localStorage.setItem('piano:user:test', 'parent_1');
    kiosk('/piano/test/games/x');
    await screen.findByTestId('parent-code-pad');
    await typeCode('123456');
    await screen.findByText('That code was just used. Wait for the next code.');
    expect(screen.getByRole('button', { name: '1' }).disabled).toBe(false);
    expect(screen.getByTestId('parent-code-slots').className).not.toMatch(/is-shaking/);
  });

  it('warns before the hour cap with a one-tap Keep unlocked, and logs the cap truthfully', async () => {
    codeAnswer = (body) => ({ ok: true, validUntil: Date.now() + 300_000, areas: body.areas, capUntil: 1, capForMs: 90_000 });
    localStorage.setItem('piano:user:test', 'parent_1');
    kiosk('/piano/test/games/x');
    await screen.findByTestId('parent-code-pad');
    await typeCode('123456');
    await screen.findByText('the game');
    expect((await screen.findByTestId('unlock-cap-warning')).textContent).toMatch(/Unlocked time ends in 1:[0-9]{2}/);
    fireEvent.click(screen.getByTestId('unlock-cap-extend'));
    expect(screen.getByText('Keep it unlocked')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    const spy = vi.spyOn(activitySignal, 'lastActivityAt').mockReturnValue(Date.now() + 200_000);
    const realNow = Date.now;
    Date.now = () => realNow() + 91_000;
    try {
      await act(async () => { await new Promise((r) => setTimeout(r, 5_200)); });
    } finally { Date.now = realNow; spy.mockRestore(); }
    expect(calls.some((c) => c.path.endsWith('/parent-unlock/lock') && c.body.reason === 'cap')).toBe(true);
  }, 15_000);
});
