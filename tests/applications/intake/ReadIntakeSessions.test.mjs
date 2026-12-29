import { describe, it, expect, beforeEach } from 'vitest';
import { IntakeSessionRegistry } from "../../../__app_modules/media/media-library/server/application/intake/IntakeSessionRegistry.mjs";
import { ListIntakeSessions } from "../../../__app_modules/media/media-library/server/application/intake/usecases/ListIntakeSessions.mjs";
import { GetIntakeSession } from "../../../__app_modules/media/media-library/server/application/intake/usecases/GetIntakeSession.mjs";
import { EntityNotFoundError } from '#domains/core/errors/index.mjs';

const obs = (title, sampledAt = 1000) => ({
  status: 'playing', positionMs: 0, sampledAt,
  track: { title, artist: null, album: null, durationMs: 300000 }
});

describe('ListIntakeSessions', () => {
  let registry;
  beforeEach(() => { registry = new IntakeSessionRegistry(); });

  it('requires a registry', () => {
    expect(() => new ListIntakeSessions({})).toThrow(/registry required/);
  });

  it('returns no snapshots when nothing is streaming', () => {
    expect(new ListIntakeSessions({ registry }).execute({ now: 5000 })).toEqual([]);
  });

  it('returns one snapshot per session, projected to now', () => {
    registry.apply('pixel', 'Pixel', obs('Clair de Lune'));
    registry.apply('ipad', 'iPad', obs('Reverie'));
    const list = new ListIntakeSessions({ registry }).execute({ now: 3000 });
    expect(list).toHaveLength(2);
    expect(list.find((s) => s.sourceId === 'pixel')).toMatchObject({
      sourceName: 'Pixel', transport: 'playing', positionMs: 2000, sampledAt: 1000,
      track: { title: 'Clair de Lune', artist: null, album: null, durationMs: 300000 }
    });
  });

  it('uses the clock when no now is given', () => {
    registry.apply('pixel', 'Pixel', obs('Clair de Lune'));
    const [snap] = new ListIntakeSessions({ registry, clock: () => 1500 }).execute();
    expect(snap.positionMs).toBe(500);
  });
});

describe('GetIntakeSession', () => {
  let registry;
  beforeEach(() => { registry = new IntakeSessionRegistry(); });

  it('requires a registry', () => {
    expect(() => new GetIntakeSession({})).toThrow(/registry required/);
  });

  it('returns the snapshot for a known source', () => {
    registry.apply('pixel', 'Pixel', obs('Clair de Lune'));
    const snap = new GetIntakeSession({ registry }).execute('pixel', { now: 4000 });
    expect(snap).toMatchObject({ sourceId: 'pixel', positionMs: 3000 });
  });

  it('throws EntityNotFoundError for a source with no session', () => {
    const useCase = new GetIntakeSession({ registry });
    expect(() => useCase.execute('pixel', { now: 1 })).toThrow(EntityNotFoundError);
  });
});
