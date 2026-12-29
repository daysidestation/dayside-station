import { describe, it, expect } from 'vitest';
import { IntakeTrack } from './IntakeTrack.mjs';
import { ValidationError } from '#domains/core/errors/index.mjs';

describe('IntakeTrack', () => {
  it('builds from a title alone with null defaults', () => {
    const t = new IntakeTrack({ title: 'Song' });
    expect(t.title).toBe('Song');
    expect(t.artist).toBeNull();
    expect(t.album).toBeNull();
    expect(t.durationMs).toBeNull();
  });

  it('trims the title', () => {
    expect(new IntakeTrack({ title: '  Song  ' }).title).toBe('Song');
  });

  it.each([undefined, null, '', '   ', 42])('rejects title %p', (title) => {
    try {
      new IntakeTrack({ title });
      throw new Error('expected throw');
    } catch (e) {
      expect(e).toBeInstanceOf(ValidationError);
      expect(e.code).toBe('INVALID_INTAKE_TRACK');
      expect(e.field).toBe('title');
    }
  });

  it('turns empty artist and album into null', () => {
    const t = new IntakeTrack({ title: 'Song', artist: '', album: '' });
    expect(t.artist).toBeNull();
    expect(t.album).toBeNull();
  });

  it('rejects non-string artist or album', () => {
    expect(() => new IntakeTrack({ title: 'S', artist: 5 })).toThrow(ValidationError);
    expect(() => new IntakeTrack({ title: 'S', album: {} })).toThrow(ValidationError);
  });

  it('accepts an integer durationMs >= 0', () => {
    expect(new IntakeTrack({ title: 'S', durationMs: 0 }).durationMs).toBe(0);
    expect(new IntakeTrack({ title: 'S', durationMs: 215000 }).durationMs).toBe(215000);
  });

  it.each([-1, 1.5, NaN, Infinity, '100'])('rejects durationMs %p', (durationMs) => {
    try {
      new IntakeTrack({ title: 'S', durationMs });
      throw new Error('expected throw');
    } catch (e) {
      expect(e).toBeInstanceOf(ValidationError);
      expect(e.code).toBe('INVALID_INTAKE_TRACK');
      expect(e.field).toBe('durationMs');
    }
  });

  it('compares all four fields in equals()', () => {
    const base = { title: 'S', artist: 'A', album: 'B', durationMs: 1000 };
    const a = new IntakeTrack(base);
    expect(a.equals(new IntakeTrack(base))).toBe(true);
    expect(a.equals(new IntakeTrack({ ...base, title: 'X' }))).toBe(false);
    expect(a.equals(new IntakeTrack({ ...base, artist: 'X' }))).toBe(false);
    expect(a.equals(new IntakeTrack({ ...base, album: 'X' }))).toBe(false);
    expect(a.equals(new IntakeTrack({ ...base, durationMs: 2000 }))).toBe(false);
    expect(a.equals(base)).toBe(false);
    expect(a.equals(null)).toBe(false);
  });

  it('gives a frozen plain view with toSnapshot()', () => {
    const t = new IntakeTrack({ title: 'S', artist: 'A', album: null, durationMs: 5 });
    const snap = t.toSnapshot();
    expect(snap).toEqual({ title: 'S', artist: 'A', album: null, durationMs: 5 });
    expect(Object.isFrozen(snap)).toBe(true);
    expect(t.toJSON).toBeUndefined();
  });

  it('is frozen', () => {
    expect(Object.isFrozen(new IntakeTrack({ title: 'S' }))).toBe(true);
  });
});
