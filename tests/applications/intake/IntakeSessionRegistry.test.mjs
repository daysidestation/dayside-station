import { describe, it, expect, beforeEach } from 'vitest';
import { IntakeSessionRegistry } from "../../../__app_modules/media/media-library/server/application/intake/IntakeSessionRegistry.mjs";
import { IntakeSession } from "../../../__app_modules/media/media-library/server/domain/intake/entities/IntakeSession.mjs";
import { ValidationError } from '#domains/core/errors/index.mjs';

const obs = ({ title = 'Clair de Lune', status = 'playing', positionMs = 0, sampledAt = 1000 } = {}) => ({
  status, positionMs, sampledAt,
  track: { title, artist: 'Debussy', album: 'Suite bergamasque', durationMs: 300000 }
});

describe('IntakeSessionRegistry', () => {
  let registry;
  beforeEach(() => { registry = new IntakeSessionRegistry(); });

  it('starts a session from the first titled observation', () => {
    const out = registry.apply('pixel', 'Pixel', obs());
    expect(out.kind).toBe('started');
    expect(out.session).toBeInstanceOf(IntakeSession);
    expect(registry.get('pixel')).toBe(out.session);
    expect(registry.list()).toEqual([out.session]);
  });

  it('answers unchanged with no session when there is nothing to start', () => {
    expect(registry.apply('pixel', 'Pixel', null)).toEqual({ kind: 'unchanged', session: null });
    expect(registry.apply('pixel', 'Pixel', obs({ title: '' }))).toEqual({ kind: 'unchanged', session: null });
    expect(registry.get('pixel')).toBeNull();
  });

  it('keeps the same session for poll noise', () => {
    const { session } = registry.apply('pixel', 'Pixel', obs());
    const out = registry.apply('pixel', 'Pixel', obs({ positionMs: 1000, sampledAt: 2000 }));
    expect(out.kind).toBe('unchanged');
    expect(out.session).toBe(session);
  });

  it('stores the new session on progress', () => {
    registry.apply('pixel', 'Pixel', obs());
    const out = registry.apply('pixel', 'Pixel', obs({ positionMs: 1000, sampledAt: 4000 }));
    expect(out.kind).toBe('progressed');
    expect(registry.get('pixel')).toBe(out.session);
  });

  it('stores the new session on a track change', () => {
    registry.apply('pixel', 'Pixel', obs());
    const out = registry.apply('pixel', 'Pixel', obs({ title: 'Reverie', sampledAt: 2000 }));
    expect(out.kind).toBe('changed');
    expect(registry.get('pixel').track.title).toBe('Reverie');
  });

  it('removes the session when the observation ends it', () => {
    registry.apply('pixel', 'Pixel', obs());
    expect(registry.apply('pixel', 'Pixel', null)).toEqual({ kind: 'ended', session: null });
    expect(registry.get('pixel')).toBeNull();
    expect(registry.list()).toEqual([]);
  });

  it('end() ends an existing session and is unchanged for an unknown one', () => {
    registry.apply('pixel', 'Pixel', obs());
    expect(registry.end('pixel')).toEqual({ kind: 'ended', session: null });
    expect(registry.get('pixel')).toBeNull();
    expect(registry.end('pixel')).toEqual({ kind: 'unchanged', session: null });
  });

  it('lets a malformed observation throw and keeps the old session', () => {
    const { session } = registry.apply('pixel', 'Pixel', obs());
    expect(() => registry.apply('pixel', 'Pixel', obs({ sampledAt: -1 }))).toThrow(ValidationError);
    expect(registry.get('pixel')).toBe(session);
  });
});
