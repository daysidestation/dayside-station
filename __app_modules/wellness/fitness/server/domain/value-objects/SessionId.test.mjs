// @vitest-environment node
// SD07.1: what the session id value object treats as one session, and which
// ids name a real date and time.
import { describe, it, expect } from 'vitest';
import { SessionId } from './SessionId.mjs';

describe('SessionId', () => {
  it('SD07.1 a prefixed id and its bare form are the same session', () => {
    expect(new SessionId('fs_20261010020000').equals('20261010020000')).toBe(true);
    expect(new SessionId('fs_20261010020000').toString()).toBe('20261010020000');
    expect(SessionId.sanitize('2026-10-10 02:00:00')).toBe('20261010020000');
  });

  it('SD07.1 input that is not 14 digits sanitizes to null', () => {
    for (const bad of ['abc', '', null, undefined, '2026101002', '202610100200001']) {
      expect(SessionId.sanitize(bad)).toBeNull();
    }
  });

  it('SD07.1 isCalendarValid accepts real dates and times', () => {
    for (const id of ['20261010020000', '20240229235959', '20261231000000', 'fs_20261010020000']) {
      expect([id, SessionId.isCalendarValid(id)]).toEqual([id, true]);
    }
    expect(SessionId.isCalendarValid(new SessionId('20261010020000'))).toBe(true);
  });

  it('SD07.1 isCalendarValid refuses impossible dates and times and non-ids', () => {
    for (const id of [
      '20261340020000', '20260010020000', '20260230020000', '20250229020000', '20261000020000',
      '20261032020000', '20261010240000', '20261010026000', '20261010020060', 'abc', null,
    ]) {
      expect([id, SessionId.isCalendarValid(id)]).toEqual([id, false]);
    }
  });

  it('SD07.1 an id with an impossible date is still constructible, so stored history stays readable', () => {
    expect(new SessionId('20260230020000').getDate()).toBe('2026-02-30');
  });
});
