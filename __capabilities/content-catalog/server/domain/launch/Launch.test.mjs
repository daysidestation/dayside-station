import { describe, it, expect } from 'vitest';
import { Launch, LAUNCH_STATES } from './Launch.mjs';
import { DomainInvariantError } from '#domains/core/errors/index.mjs';

const T0 = new Date('2030-01-06T18:00:00Z');
const later = (ms) => new Date(T0.getTime() + ms);
const reserve = (overrides = {}) => Launch.reserve({
  id: 'la_1', scopeKey: 'scope', occurrenceKey: 'occ', resumeKey: 'resume', sourceRef: { provider: 'p', ref: 'r' }, attempt: 1,
  request: { token: 't1', digest: 'd1' }, payloadDigest: 'payload', snapshot: { launch_id: 'la_1' }, executionKey: 'key', now: T0,
  ...overrides,
});
const ready = { kind: 'ready', launch_id: 'la_1', runtime_ref: { provider: 'gaming', id: 'g1' } };

/** A launch brought to `state` by legal steps. */
function inState(state) {
  const launch = reserve();
  if (state === 'started' || state === 'completed') launch.start({ result: ready, now: later(1) });
  if (state === 'completed') launch.complete({ now: later(2) });
  if (state === 'failed') launch.fail({ code: 'x', now: later(1) });
  if (state === 'expired') launch.expire({ now: later(1) });
  return launch;
}
const transitions = {
  start: (launch) => launch.start({ result: ready, now: later(5) }),
  fail: (launch) => launch.fail({ code: 'x', now: later(5) }),
  expire: (launch) => launch.expire({ now: later(5) }),
  complete: (launch) => launch.complete({ now: later(5) }),
};
const LEGAL = {
  reserved: { start: 'started', fail: 'failed', expire: 'expired' },
  started: { complete: 'completed' },
  completed: {}, failed: {}, expired: {},
};

describe('Launch aggregate', () => {
  it('starts reserved, with its request, digest and no runtime', () => {
    const launch = reserve();
    expect(launch.state).toBe('reserved');
    expect(launch.requestDigest('t1')).toBe('d1');
    expect(launch.runtimeRef).toBeNull();
    expect(launch.isLive).toBe(true);
  });

  for (const from of LAUNCH_STATES) {
    for (const [name, apply] of Object.entries(transitions)) {
      const to = LEGAL[from][name];
      if (to) {
        it(`${from} -> ${name} is legal and leaves it ${to}`, () => {
          const launch = inState(from);
          apply(launch);
          expect(launch.state).toBe(to);
        });
      } else {
        it(`${from} -> ${name} is illegal (DomainInvariantError)`, () => {
          const launch = inState(from);
          let caught;
          try { apply(launch); } catch (error) { caught = error; }
          expect(caught).toBeInstanceOf(DomainInvariantError);
          expect(caught.code).toBe('illegal_launch_transition');
          expect(launch.state).toBe(from);
        });
      }
    }
  }

  it('records the runtime when it starts, and keeps it through completion', () => {
    const launch = inState('completed');
    expect(launch.runtimeRef).toEqual({ provider: 'gaming', id: 'g1' });
    expect(launch.hasResult).toBe(true);
  });

  it('a start must carry this launch id', () => {
    expect(() => reserve().start({ result: { ...ready, launch_id: 'other' }, now: later(1) })).toThrow(DomainInvariantError);
  });

  it('only a started launch with an equal digest is shared, and only by a tap that arrived while it was being begun', () => {
    expect(reserve().isReusableFor({ payloadDigest: 'payload', arrivedAt: later(0) })).toBe(false);
    const started = inState('started');
    // Started at later(1): a second device that tapped before or at the start shares it.
    expect(started.isReusableFor({ payloadDigest: 'payload', arrivedAt: later(0) })).toBe(true);
    expect(started.isReusableFor({ payloadDigest: 'payload', arrivedAt: later(1) })).toBe(true);
    expect(started.isReusableFor({ payloadDigest: 'other', arrivedAt: later(0) })).toBe(false);
    // A re-tap after the start is not shared.
    expect(started.isReusableFor({ payloadDigest: 'payload', arrivedAt: later(2) })).toBe(false);
    expect(inState('completed').isReusableFor({ payloadDigest: 'payload', arrivedAt: later(0) })).toBe(false);
    expect(inState('failed').isReusableFor({ payloadDigest: 'payload', arrivedAt: later(0) })).toBe(false);
  });

  it('a reservation older than the TTL is stale; nothing else is', () => {
    expect(reserve().isStale(later(500), 1000)).toBe(false);
    expect(reserve().isStale(later(1500), 1000)).toBe(true);
    expect(inState('started').isStale(later(1500), 1000)).toBe(false);
  });

  it('a request maps once; the same request with other inputs is a conflict; an ended launch takes none', () => {
    const launch = reserve();
    launch.addRequest({ token: 't1', digest: 'd1' });
    launch.addRequest({ token: 't2', digest: 'd2' });
    expect(launch.toRecord().requests).toHaveLength(2);
    expect(() => launch.addRequest({ token: 't1', digest: 'other' })).toThrow(expect.objectContaining({ code: 'idempotency_conflict' }));
    expect(() => inState('failed').addRequest({ token: 't3', digest: 'd3' })).toThrow(expect.objectContaining({ code: 'illegal_launch_transition' }));
  });

  it('round-trips through its record', () => {
    const launch = inState('completed');
    const copy = Launch.fromRecord(launch.toRecord());
    expect(copy.toRecord()).toEqual(launch.toRecord());
    expect(copy.state).toBe('completed');
  });

  it('refuses a record in an unknown state, or started without a result', () => {
    expect(() => Launch.fromRecord({ ...reserve().toRecord(), state: 'running' })).toThrow(DomainInvariantError);
    expect(() => Launch.fromRecord({ ...reserve().toRecord(), state: 'started' })).toThrow(DomainInvariantError);
  });
});
