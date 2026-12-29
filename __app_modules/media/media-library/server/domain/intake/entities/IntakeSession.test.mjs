import { describe, it, expect } from 'vitest';
import { IntakeSession } from './IntakeSession.mjs';
import { IntakeTrack } from '../value-objects/IntakeTrack.mjs';
import { IntakePosition } from '../value-objects/IntakePosition.mjs';
import { ValidationError } from '#domains/core/errors/index.mjs';

const T0 = 1_700_000_000_000;

const track = () => new IntakeTrack({ title: 'Song', artist: 'Artist', album: 'Album', durationMs: 200000 });
const position = (ms = 10000, sampledAt = T0) => new IntakePosition({ ms, sampledAt });
const build = (overrides = {}) => new IntakeSession({
  sourceId: 'phone-1', sourceName: 'Phone', transport: 'playing',
  track: track(), position: position(), ...overrides
});
const obs = (overrides = {}) => ({
  status: 'playing',
  positionMs: 10000,
  track: { title: 'Song', artist: 'Artist', album: 'Album', durationMs: 200000 },
  sampledAt: T0,
  ...overrides
});

function expectInvalid(fn, field) {
  try {
    fn();
    throw new Error('expected throw');
  } catch (e) {
    expect(e).toBeInstanceOf(ValidationError);
    expect(e.code).toBe('INVALID_INTAKE_SESSION');
    expect(e.field).toBe(field);
  }
}

describe('IntakeSession construction', () => {
  it('exposes its fields and is frozen', () => {
    const s = build();
    expect(s.sourceId).toBe('phone-1');
    expect(s.sourceName).toBe('Phone');
    expect(s.transport).toBe('playing');
    expect(s.track.title).toBe('Song');
    expect(s.position.ms).toBe(10000);
    expect(Object.isFrozen(s)).toBe(true);
  });

  it.each(['Phone', 'phone_1', '', 'phone 1', null])('rejects sourceId %p', (sourceId) => {
    expectInvalid(() => build({ sourceId }), 'sourceId');
  });

  it.each(['', '   ', null, undefined, 3])('rejects sourceName %p', (sourceName) => {
    expectInvalid(() => build({ sourceName }), 'sourceName');
  });

  it.each(['forward-seek', 'error', null, 'PLAYING'])('rejects transport %p', (transport) => {
    expectInvalid(() => build({ transport }), 'transport');
  });

  it('requires IntakeTrack and IntakePosition instances', () => {
    expectInvalid(() => build({ track: { title: 'Song' } }), 'track');
    expectInvalid(() => build({ position: { ms: 0, sampledAt: 0 } }), 'position');
  });
});

describe('IntakeSession.fromObservation', () => {
  const from = (observation) => IntakeSession.fromObservation({ sourceId: 'phone-1', sourceName: 'Phone', observation });

  it('builds a session from an observation', () => {
    const s = from(obs());
    expect(s).toBeInstanceOf(IntakeSession);
    expect(s.transport).toBe('playing');
    expect(s.track.equals(track())).toBe(true);
    expect(s.position.equals(position())).toBe(true);
  });

  it('returns null for a null observation', () => {
    expect(from(null)).toBeNull();
  });

  it('returns null when the track has no title', () => {
    expect(from(obs({ track: { title: '' } }))).toBeNull();
    expect(from(obs({ track: { title: '   ' } }))).toBeNull();
    expect(from(obs({ track: {} }))).toBeNull();
    expect(from(obs({ track: null }))).toBeNull();
  });

  it.each([
    ['playing', 'playing'], ['paused', 'paused'], ['stopped', 'stopped'],
    ['forward-seek', 'playing'], ['reverse-seek', 'playing'],
    ['error', 'paused'], [null, 'paused'], [undefined, 'paused']
  ])('maps status %p to %s', (status, transport) => {
    expect(from(obs({ status })).transport).toBe(transport);
  });

  it('treats a null position as 0', () => {
    expect(from(obs({ positionMs: null })).position.ms).toBe(0);
  });

  it('treats position >= 0xFFFFFFFF (AVRCP "not supported") as 0', () => {
    expect(from(obs({ positionMs: 0xFFFFFFFF })).position.ms).toBe(0);
  });

  it.each([0, 0xFFFFFFFF, 0xFFFFFFFF + 1])('treats durationMs %p as unknown (null)', (durationMs) => {
    expect(from(obs({ track: { title: 'Song', durationMs } })).track.durationMs).toBeNull();
  });

  it('rounds a non-integer durationMs instead of throwing', () => {
    expect(from(obs({ track: { title: 'Song', durationMs: 215000.6 } })).track.durationMs).toBe(215001);
  });

  it('accepts a title-only observation', () => {
    const s = from({
      status: 'playing', positionMs: null, sampledAt: T0,
      track: { title: 'Song', artist: null, album: null, durationMs: null }
    });
    expect(s).toBeInstanceOf(IntakeSession);
    expect(s.track.toSnapshot()).toEqual({ title: 'Song', artist: null, album: null, durationMs: null });
    expect(s.position.ms).toBe(0);
    expect(s.projectedPositionMs(T0 + 1000)).toBe(1000);
  });
});

describe('IntakeSession.observe', () => {
  it('exports its tolerances', () => {
    expect(IntakeSession.UNCHANGED_TOLERANCE_MS).toBe(1500);
    expect(IntakeSession.SEEK_THRESHOLD_MS).toBe(3000);
  });

  it('ends on a null observation', () => {
    expect(build().observe(null)).toEqual({ kind: 'ended', session: null });
  });

  it('ends when the title disappears', () => {
    expect(build().observe(obs({ track: { title: '' } }))).toEqual({ kind: 'ended', session: null });
  });

  it('returns the same instance when nothing differs', () => {
    const s = build();
    const result = s.observe(obs());
    expect(result.kind).toBe('unchanged');
    expect(result.session).toBe(s);
  });

  it('paused, re-polled with a new sampledAt and the same ms: unchanged, same instance', () => {
    const s = build({ transport: 'paused' });
    const result = s.observe(obs({ status: 'paused', sampledAt: T0 + 5000 }));
    expect(result.kind).toBe('unchanged');
    expect(result.session).toBe(s);
  });

  it('paused, position moved: changed (a seek while paused)', () => {
    const s = build({ transport: 'paused' });
    const result = s.observe(obs({ status: 'paused', positionMs: 40000, sampledAt: T0 + 5000 }));
    expect(result.kind).toBe('changed');
    expect(result.session.position.ms).toBe(40000);
  });

  it('playing, position consistent with extrapolation: unchanged, keeps the old anchor', () => {
    const s = build();
    const result = s.observe(obs({ positionMs: 15000 + 1200, sampledAt: T0 + 5000 }));
    expect(result.kind).toBe('unchanged');
    expect(result.session).toBe(s);
    expect(result.session.position.sampledAt).toBe(T0);
  });

  it('playing, 2 s of drift: progressed, re-anchored on the observed position', () => {
    const s = build();
    const result = s.observe(obs({ positionMs: 17000, sampledAt: T0 + 5000 }));
    expect(result.kind).toBe('progressed');
    expect(result.session).not.toBe(s);
    expect(result.session.position.ms).toBe(17000);
    expect(result.session.position.sampledAt).toBe(T0 + 5000);
    expect(Object.isFrozen(result.session)).toBe(true);
  });

  it('playing, skipped back 15 s: changed', () => {
    const result = build({ position: position(60000) }).observe(obs({ positionMs: 50000, sampledAt: T0 + 5000 }));
    expect(result.kind).toBe('changed');
    expect(result.session.position.ms).toBe(50000);
  });

  it('playing, skipped forward 30 s: changed', () => {
    const result = build().observe(obs({ positionMs: 45000, sampledAt: T0 + 5000 }));
    expect(result.kind).toBe('changed');
  });

  it('reports a change when the transport differs', () => {
    const result = build().observe(obs({ status: 'paused' }));
    expect(result.kind).toBe('changed');
    expect(result.session.transport).toBe('paused');
  });

  it('reports a change when the track differs', () => {
    const result = build().observe(obs({ track: { title: 'Other', durationMs: 1000 }, positionMs: 0 }));
    expect(result.kind).toBe('changed');
    expect(result.session.track.title).toBe('Other');
  });

  it('keeps the source identity on the new session', () => {
    const { session } = build().observe(obs({ status: 'paused' }));
    expect(session.sourceId).toBe('phone-1');
    expect(session.sourceName).toBe('Phone');
  });

  it('does not mutate the receiver', () => {
    const s = build();
    s.observe(obs({ status: 'stopped', positionMs: 0 }));
    expect(s.transport).toBe('playing');
    expect(s.position.ms).toBe(10000);
  });

  it('throws on a malformed observation (missing sampledAt); the poller catches per observation', () => {
    expect(() => build().observe(obs({ sampledAt: undefined }))).toThrow(ValidationError);
  });
});

describe('IntakeSession projection and snapshot', () => {
  it('projects forward while playing', () => {
    expect(build().projectedPositionMs(T0 + 10000)).toBe(20000);
  });

  it('holds still while paused or stopped', () => {
    expect(build({ transport: 'paused' }).projectedPositionMs(T0 + 10000)).toBe(10000);
    expect(build({ transport: 'stopped' }).projectedPositionMs(T0 + 10000)).toBe(10000);
  });

  it('clamps to the track duration', () => {
    expect(build().projectedPositionMs(T0 + 10_000_000)).toBe(200000);
  });

  it('produces a frozen plain snapshot with a rounded position', () => {
    const s = build({ position: new IntakePosition({ ms: 1000.4, sampledAt: T0 }) });
    const snap = s.toSnapshot(T0 + 500.3);
    expect(snap).toEqual({
      sourceId: 'phone-1',
      sourceName: 'Phone',
      transport: 'playing',
      track: { title: 'Song', artist: 'Artist', album: 'Album', durationMs: 200000 },
      positionMs: 1501,
      sampledAt: T0
    });
    expect(Number.isInteger(snap.positionMs)).toBe(true);
    expect('durationMs' in snap).toBe(false);
    expect(Object.isFrozen(snap)).toBe(true);
    expect(Object.isFrozen(snap.track)).toBe(true);
  });
});
