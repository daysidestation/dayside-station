import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';

const api = vi.hoisted(() => ({ fn: vi.fn() }));
vi.mock('../../../../../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: api.fn }));
vi.mock('../../../../../../../frontend/src/lib/logging/Logger.js', () => {
  const logger = { info() {}, warn() {}, error() {}, debug() {} };
  logger.child = () => logger;
  return { default: () => logger };
});

import AskParent from './AskParent.jsx';
import { ASK_COPY, ASK_POLL_MS, PIANO_APPROVAL_TYPE, answerCopy, refusalCopy } from './askParent.js';

const httpError = (status, body) => Object.assign(new Error(`HTTP ${status}: x`), { status, body });

describe('answerCopy', () => {
  it('says how long an approval lasts, or until when', () => {
    expect(answerCopy({ status: 'granted', terms: { minutes: 15 } })).toEqual({ tone: 'ok', text: 'Approved: 15 min' });
    expect(answerCopy({ status: 'granted', terms: { until: 'end_of_day' }, validUntil: '2026-12-07T23:59:59-08:00' }).text).toMatch(/^Approved until /);
  });
  it('carries the parent\'s message on a denial', () => {
    expect(answerCopy({ status: 'denied', message: 'Dinner first' })).toEqual({ tone: 'warn', text: 'Not now: Dinner first' });
    expect(answerCopy({ status: 'denied', message: null }).text).toBe(ASK_COPY.denied);
  });
  it('says nobody answered, and nothing while it waits', () => {
    expect(answerCopy({ status: 'expired' }).text).toBe(ASK_COPY.expired);
    expect(answerCopy({ status: 'pending' })).toBeNull();
  });
});

describe('refusalCopy', () => {
  it('hides the button where the household has not set asking up', () => {
    for (const code of ['UNKNOWN_TYPE', 'TYPE_NOT_WIRED', 'REQUESTER_NOT_ALLOWED', 'SUBJECT_NOT_ALLOWED']) {
      expect(refusalCopy(httpError(404, { code })).unavailable).toBe(true);
    }
  });
  it('explains the daily limit and an open ask', () => {
    expect(refusalCopy(httpError(409, { code: 'LIMIT_REACHED' }))).toEqual({ unavailable: false, text: ASK_COPY.limit });
    expect(refusalCopy(httpError(409, { code: 'ALREADY_OPEN' })).text).toBe(ASK_COPY.waiting);
    expect(refusalCopy(new Error('offline')).text).toBe(ASK_COPY.failed);
  });
});

describe('AskParent', () => {
  beforeEach(() => { vi.useFakeTimers(); api.fn.mockReset(); });
  afterEach(() => { vi.useRealTimers(); });

  it('raises a request for this learner from this piano, then shows the answer', async () => {
    const reads = [{ status: 'pending' }, { status: 'granted', terms: { minutes: 15 } }];
    api.fn.mockImplementation(async (path, body, method) => {
      if (method === 'POST') return { requestId: 'apr-0123456789abcdef', status: 'pending', expiresAt: 'x' };
      return reads.shift();
    });
    const onAnswered = vi.fn();
    render(<AskParent learnerId="user_3" deviceId="piano" onAnswered={onAnswered} />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: ASK_COPY.button })); });
    expect(api.fn).toHaveBeenCalledWith('api/v1/approvals/requests', { type: PIANO_APPROVAL_TYPE, subjectId: 'user_3', deviceId: 'piano' }, 'POST');
    expect(screen.getByRole('status').textContent).toBe(ASK_COPY.waiting);
    expect(screen.queryByRole('button')).toBeNull();

    await act(async () => { await vi.advanceTimersByTimeAsync(ASK_POLL_MS); });
    expect(screen.getByRole('status').textContent).toBe(ASK_COPY.waiting);
    await act(async () => { await vi.advanceTimersByTimeAsync(ASK_POLL_MS); });
    expect(api.fn).toHaveBeenLastCalledWith('api/v1/approvals/requests/apr-0123456789abcdef');
    expect(screen.getByRole('status').textContent).toBe('Approved: 15 min');
    expect(onAnswered).toHaveBeenCalledWith(expect.objectContaining({ status: 'granted' }));
    expect(screen.getByRole('button', { name: ASK_COPY.button })).toBeTruthy();
  });

  it('shows a denial with its message and lets the child ask again later', async () => {
    api.fn.mockImplementation(async (path, body, method) => (method === 'POST'
      ? { requestId: 'apr-0123456789abcdef', status: 'pending' }
      : { status: 'denied', message: 'Dinner first' }));
    render(<AskParent learnerId="user_3" deviceId="piano" />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: ASK_COPY.button })); });
    await act(async () => { await vi.advanceTimersByTimeAsync(ASK_POLL_MS); });
    expect(screen.getByRole('status').textContent).toBe('Not now: Dinner first');
  });

  it('goes away when this piano cannot ask', async () => {
    api.fn.mockRejectedValue(httpError(404, { ok: false, code: 'UNKNOWN_TYPE' }));
    const { container } = render(<AskParent learnerId="user_3" deviceId="piano" />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: ASK_COPY.button })); });
    expect(container.textContent).toBe('');
  });
});
