/**
 * A code typed while the school computer is restarting survives until it is
 * back.
 *
 * A deploy takes the app away for under a minute. A child who types a code in
 * that window used to get a 502, the red "isn't answering" sentence and a
 * retry button — and, twice in a row, gave up. Nothing was wrong with the
 * code; the request never reached the app.
 *
 * Driven through the REAL composition (useSelfService feeding the Keypad) with
 * only `fetch` faked, because the hold lives in the seam between the two: the
 * hook keeps the code and retries, the keypad keeps showing the digits.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import Keypad, { REJECT_WORD } from './Keypad.jsx';
import {
  useSelfService, DEGRADED_SENTENCE, WAITING_SENTENCE, STILL_TRYING_SENTENCE, PAUSED_SENTENCE, OUTAGE_HOLD_MS,
} from './useSelfService.js';

vi.mock('../../../../../frontend/src/lib/kioskBridge.js', () => ({ screenOff: vi.fn() }));
vi.mock('../schoolLog.js', () => ({
  schoolLog: { selfService: vi.fn(), selfServiceDebug: vi.fn(), selfServiceError: vi.fn() },
}));

function Panel() {
  const s = useSelfService({ idleTimeoutSeconds: 0 });
  if (s.view !== 'keypad') return <div data-testid="card-open">{s.view}</div>;
  return (
    <Keypad
      onSubmit={s.submit}
      busy={s.busy}
      message={s.message}
      degraded={s.degraded}
      onRetry={s.retry}
      onReload={s.reload}
      onEntryStart={s.startEntry}
      heldCode={s.heldCode}
      waiting={s.waiting}
      onDropHeld={s.dropHeld}
      rejectToken={s.rejectToken}
    />
  );
}

const jab = (name) => {
  const key = screen.getByRole('button', { name });
  fireEvent.pointerDown(key);
  fireEvent.click(key);
};
const typeCode = (code) => { for (const d of code) jab(d); };
const entryText = () => screen.getByTestId('selfservice-entry').textContent;
const advance = (ms) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

/** What Nginx hands back while the app container is gone: HTML, not JSON. */
const BAD_GATEWAY = () => ({
  ok: false, status: 502, json: async () => { throw new SyntaxError('Unexpected token <'); },
});
const CARD = {
  ok: true, code: '123456', subject: 'math', learner: null,
  actions: [{ kind: 'print', label: 'Print it' }],
};
const OK_CARD = () => ({ ok: true, status: 200, json: async () => CARD });
const UNKNOWN_CODE = () => ({
  ok: true, status: 200,
  json: async () => ({ ok: false, reason: 'unknown_code', sentence: 'Try again.', actions: [] }),
});
const sentCodes = () => global.fetch.mock.calls.map(([, init]) => JSON.parse(init.body).code);

describe('a code typed during an outage', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  it('a 502 keeps the digits on screen and says "One moment…" with no error words', async () => {
    global.fetch = vi.fn().mockResolvedValue(BAD_GATEWAY());
    render(<Panel />);
    typeCode('123456');
    await advance(300 + 50);
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(entryText()).toBe('123456');
    expect(screen.getByTestId('selfservice-entry')).toHaveAttribute('data-state', 'held');
    expect(screen.getByText(WAITING_SENTENCE)).toBeInTheDocument();
    expect(screen.queryByText(DEGRADED_SENTENCE)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    // No NONONO: the code was never wrong.
    expect(entryText()).not.toBe(REJECT_WORD);
  });

  it('resolves the held code the moment the server answers, as if just submitted', async () => {
    global.fetch = vi.fn()
      .mockResolvedValueOnce(BAD_GATEWAY())
      .mockResolvedValueOnce(BAD_GATEWAY())
      .mockResolvedValue(OK_CARD());
    render(<Panel />);
    typeCode('123456');
    await advance(300 + 50);
    await advance(2000);            // 1st retry: still down
    expect(global.fetch).toHaveBeenCalledTimes(2);
    expect(screen.getByText(WAITING_SENTENCE)).toBeInTheDocument();
    await advance(4000);            // 2nd retry: back
    expect(global.fetch).toHaveBeenCalledTimes(3);
    expect(sentCodes()).toEqual(['123456', '123456', '123456']);
    expect(screen.getByTestId('card-open')).toHaveTextContent('card');
  });

  it('a network error (no response at all) is held the same way', async () => {
    global.fetch = vi.fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValue(OK_CARD());
    render(<Panel />);
    typeCode('123456');
    await advance(300 + 50);
    expect(screen.getByText(WAITING_SENTENCE)).toBeInTheDocument();
    expect(entryText()).toBe('123456');
    await advance(2000);
    expect(screen.getByTestId('card-open')).toBeInTheDocument();
  });

  it('backs off 2s, 4s, 8s, then every 10s', async () => {
    global.fetch = vi.fn().mockResolvedValue(BAD_GATEWAY());
    render(<Panel />);
    typeCode('123456');
    await advance(300 + 10);
    expect(global.fetch).toHaveBeenCalledTimes(1);
    await advance(1990); expect(global.fetch).toHaveBeenCalledTimes(2);   // +2s
    await advance(3990); expect(global.fetch).toHaveBeenCalledTimes(2);
    await advance(10); expect(global.fetch).toHaveBeenCalledTimes(3);     // +4s
    await advance(8000); expect(global.fetch).toHaveBeenCalledTimes(4);   // +8s
    await advance(10000); expect(global.fetch).toHaveBeenCalledTimes(5);  // +10s
    await advance(10000); expect(global.fetch).toHaveBeenCalledTimes(6);  // +10s
  });

  it('still down after the window: a gentle "Try again in a minute", digits kept, retrying stops', async () => {
    global.fetch = vi.fn().mockResolvedValue(BAD_GATEWAY());
    render(<Panel />);
    typeCode('123456');
    await advance(300 + 10);
    await advance(OUTAGE_HOLD_MS + 1000);
    const calls = global.fetch.mock.calls.length;
    expect(calls).toBeGreaterThan(5);
    expect(screen.getByText(PAUSED_SENTENCE)).toBeInTheDocument();
    expect(screen.queryByText(WAITING_SENTENCE)).toBeNull();
    expect(screen.queryByText(DEGRADED_SENTENCE)).toBeNull();
    expect(entryText()).toBe('123456');
    await advance(50_000);
    expect(global.fetch).toHaveBeenCalledTimes(calls);

    // "Try again" sends the same held code, not a fresh typing exercise.
    global.fetch.mockResolvedValue(OK_CARD());
    jab('Try again');
    await advance(50);
    expect(sentCodes().at(-1)).toBe('123456');
    expect(screen.getByTestId('card-open')).toBeInTheDocument();
  });

  it('the server coming back with "unknown code" still plays the refusal', async () => {
    global.fetch = vi.fn()
      .mockResolvedValueOnce(BAD_GATEWAY())
      .mockResolvedValue(UNKNOWN_CODE());
    render(<Panel />);
    typeCode('123456');
    await advance(300 + 50);
    expect(entryText()).toBe('123456');
    await advance(2000);            // the retry: the server is back, the code is wrong
    await advance(380 + 6 * 125 + 100);
    expect(screen.getByTestId('selfservice-entry')).toHaveAttribute('data-state', 'rejected');
    expect(entryText()).toBe(REJECT_WORD);
    await advance(5000);
    expect(entryText()).toBe('');
  });

  it('a paused held code nobody touches lets go after a minute, like any abandoned entry', async () => {
    global.fetch = vi.fn().mockResolvedValue(BAD_GATEWAY());
    render(<Panel />);
    typeCode('123456');
    await advance(300 + 10);
    await advance(OUTAGE_HOLD_MS + 1000);
    expect(entryText()).toBe('123456');
    await advance(60_000);
    expect(entryText()).toBe('');
    expect(screen.queryByText(PAUSED_SENTENCE)).toBeNull();
  });

  it('Clear lets go of the held code and stops retrying', async () => {
    global.fetch = vi.fn().mockResolvedValue(BAD_GATEWAY());
    render(<Panel />);
    typeCode('123456');
    await advance(300 + 50);
    jab('Clear');
    await advance(0);
    expect(entryText()).toBe('');
    expect(screen.queryByText(WAITING_SENTENCE)).toBeNull();
    await advance(30_000);
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it('a 4xx keeps today\'s behaviour: the outage sentence and a retry, no hold', async () => {
    global.fetch = vi.fn().mockResolvedValue({ ok: false, status: 404, json: async () => null });
    render(<Panel />);
    typeCode('123456');
    await advance(300 + 50);
    expect(screen.getByText(DEGRADED_SENTENCE)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(screen.queryByText(WAITING_SENTENCE)).toBeNull();
    expect(entryText()).toBe('');
    await advance(30_000);
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  it('Clear during an in-flight re-ask frees the slot: the next code resolves', async () => {
    let answerReask;
    global.fetch = vi.fn()
      .mockResolvedValueOnce(BAD_GATEWAY())
      .mockImplementationOnce(() => new Promise((r) => { answerReask = r; }))
      .mockResolvedValue(OK_CARD());
    render(<Panel />);
    typeCode('123456');
    await advance(300 + 50);
    await advance(2000);                       // the re-ask goes out and hangs
    expect(global.fetch).toHaveBeenCalledTimes(2);
    jab('Clear');
    await advance(800);                        // past the stray-press window
    typeCode('654321');
    await advance(300 + 50);
    expect(sentCodes().at(-1)).toBe('654321');
    expect(screen.getByTestId('card-open')).toBeInTheDocument();
    // The abandoned re-ask landing late changes nothing.
    await act(async () => { answerReask(BAD_GATEWAY()); });
    expect(screen.getByTestId('card-open')).toBeInTheDocument();
  });

  it('a hardware-keyboard digit or Backspace does not let go of a code being retried', async () => {
    global.fetch = vi.fn().mockResolvedValue(BAD_GATEWAY());
    render(<Panel />);
    typeCode('123456');
    await advance(300 + 50);
    await advance(800);
    await act(async () => { fireEvent.keyDown(window, { key: '7' }); });
    await act(async () => { fireEvent.keyDown(window, { key: 'Backspace' }); });
    await advance(0);
    expect(entryText()).toBe('123456');
    expect(screen.getByText(WAITING_SENTENCE)).toBeInTheDocument();
    await advance(2000);
    expect(global.fetch).toHaveBeenCalledTimes(2);
  });

  it('a double tap on Try again after the pause starts one re-ask, not two chains', async () => {
    global.fetch = vi.fn().mockResolvedValue(BAD_GATEWAY());
    const { result } = { result: { current: null } };
    function Probe() { const s = useSelfService({ idleTimeoutSeconds: 0 }); result.current = s; return null; }
    render(<Probe />);
    await act(async () => { await result.current.submit('123456'); });
    await advance(OUTAGE_HOLD_MS + 1000);
    expect(result.current.waiting).toBe('paused');
    let release;
    global.fetch.mockImplementation(() => new Promise((r) => { release = r; }));
    const before = global.fetch.mock.calls.length;
    await act(async () => { result.current.retry(); result.current.retry(); });
    expect(global.fetch.mock.calls.length).toBe(before + 1);
    await act(async () => { release(BAD_GATEWAY()); });
    global.fetch.mockResolvedValue(BAD_GATEWAY());
    await advance(2000);
    expect(global.fetch.mock.calls.length).toBe(before + 2);   // one chain: +2s
    await advance(3999);
    expect(global.fetch.mock.calls.length).toBe(before + 2);
  });

  it('shows a quiet sign of life: "Still trying…" alternates in after 10s', async () => {
    global.fetch = vi.fn().mockResolvedValue(BAD_GATEWAY());
    render(<Panel />);
    typeCode('123456');
    await advance(300 + 50);
    await advance(9000);
    expect(screen.getByText(WAITING_SENTENCE)).toBeInTheDocument();
    await advance(1500);
    expect(screen.getByText(STILL_TRYING_SENTENCE)).toBeInTheDocument();
    await advance(5000);
    expect(screen.getByText(WAITING_SENTENCE)).toBeInTheDocument();
    await advance(5000);
    expect(screen.getByText(STILL_TRYING_SENTENCE)).toBeInTheDocument();
  });

  it('stops retrying when the panel goes away', async () => {
    global.fetch = vi.fn().mockResolvedValue(BAD_GATEWAY());
    const { unmount } = render(<Panel />);
    typeCode('123456');
    await advance(300 + 50);
    unmount();
    await advance(30_000);
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });
});
