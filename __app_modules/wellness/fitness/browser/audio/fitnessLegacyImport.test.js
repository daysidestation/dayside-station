import { describe, it, expect } from 'vitest';
import { fitnessLegacyImport } from './fitnessLegacyImport.js';

/** A Storage-shaped fake (length/key/getItem), like localStorage. */
function fakeStorage(entries) {
  const map = new Map(Object.entries(entries).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
  return {
    get length() { return map.size; },
    key: (i) => [...map.keys()][i] ?? null,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
  };
}
const entry = (level, updatedAt = 1, extra = {}) => ({ level, muted: false, boost: 1, updatedAt, ...extra });

describe('fitnessLegacyImport', () => {
  it('a playlist stored at 0.3 becomes a playlist trim of -6.0 dB (against 0.6)', () => {
    const out = fitnessLegacyImport(fakeStorage({ 'volume:fitness:fitness-music:pl-1:playlist': entry(0.3) }));
    expect(out).toEqual({ channels: {}, contentTrims: { 'playlist:pl-1': -6 } });
  });

  it('a very quiet game level imports low but present (never silent); a stored 0 imports as -60', () => {
    const out = fitnessLegacyImport(fakeStorage({
      'volume:fitness:fitness-game-skyline:global:game': entry(0.0016),
      'volume:fitness:fitness-game-race:global:game': entry(0),
    }));
    const quiet = out.contentTrims['game:skyline'];
    expect(Number.isFinite(quiet)).toBe(true);
    expect(quiet).toBeGreaterThanOrEqual(-60);
    expect(quiet).toBeCloseTo(-40, 0);
    expect(out.contentTrims['game:race']).toBe(-60);
  });

  it('a game at its old default (level 60 on the log curve) imports as 0 dB', () => {
    const out = fitnessLegacyImport(fakeStorage({ 'volume:fitness:fitness-game-x:global:game': entry(0.15848931924611134) }));
    expect(out.contentTrims['game:x']).toBe(0);
  });

  it('an episode was heard at level squared times boost (the old amplifier): the trim keeps that loudness against the plex:* default', () => {
    const out = fitnessLegacyImport(fakeStorage({
      'volume:fitness:111:222:335': entry(0.3, 1, { boost: 5 }),
    }));
    // 0.3^2 x 5 = 0.45 against 0.36 (0.6^2) = +1.9 dB
    expect(out.contentTrims['plex:335']).toBe(1.9);
  });

  it('the player keyed episodes by content id (plex:<id>): those import too', () => {
    const out = fitnessLegacyImport(fakeStorage({ 'volume:fitness:111:222:plex:336': entry(0.6, 5) }));
    expect(out.contentTrims).toEqual({ 'plex:336': 0, 'plex:show:111': 0 });
  });

  it('two episodes of one show: an episode trim each and a show trim equal to the newer one', () => {
    const out = fitnessLegacyImport(fakeStorage({
      'volume:fitness:111:222:333': entry(0.3, 100),
      'volume:fitness:111:222:334': entry(0.15, 200),
      'volume:fitness:999:888:777': entry(0.6, 50),
    }));
    expect(out.contentTrims).toEqual({
      'plex:333': -12,
      'plex:334': -24.1,
      'plex:show:111': -24.1,
      'plex:777': 0,
      'plex:show:999': 0,
    });
  });

  it('with a global video level stored, episode trims are relative to the Video level imported from it (episode loudness unchanged)', async () => {
    const { gainFromLevel, gainFromTrimDb, dbFromGain } = await import('../../../../../shared/contracts/audio-mix/levels.mjs');
    const { FITNESS_MIX_DECLARATION } = await import('./fitnessMixDeclaration.js');
    const plexGain = gainFromTrimDb(FITNESS_MIX_DECLARATION.assets['plex:*'].trim);
    // The episode was heard at 0.5^2 = 0.25; the global (no-entry) video at 0.3^2 = 0.09.
    // Storage order must not matter: the episode comes before the global entry.
    const out = fitnessLegacyImport(fakeStorage({
      'volume:fitness:111:222:333': entry(0.5, 1),
      'volume:fitness:fitness:global:video': entry(0.3),
    }));
    const video = out.channels.video.level;
    const heard = gainFromLevel(video) * plexGain * gainFromTrimDb(out.contentTrims['plex:333']);
    expect(dbFromGain(heard)).toBeCloseTo(dbFromGain(0.25), 0);
    // Not the 0.36 default: against that it would be -3.2 dB.
    expect(out.contentTrims['plex:333']).not.toBe(-3.2);
    expect(out.contentTrims['plex:show:111']).toBe(out.contentTrims['plex:333']);
  });

  it('with the global video level at the old default, episode trims are as against 0.36', () => {
    const out = fitnessLegacyImport(fakeStorage({
      'volume:fitness:fitness:global:video': entry(0.6),
      'volume:fitness:111:222:335': entry(0.3, 1, { boost: 5 }),
    }));
    expect(out.contentTrims['plex:335']).toBeCloseTo(1.9, 0);
  });

  it('the global video level becomes the Video channel level, heard as level squared (the old amplifier) through the plex:* trim', () => {
    // 0.6 was the old default: 0.36 heard, which Video 90 with the -4.9 dB plex:* trim reproduces.
    expect(fitnessLegacyImport(fakeStorage({ 'volume:fitness:fitness:global:video': entry(0.6) })).channels)
      .toEqual({ video: { level: 90 } });
    // 0.1 → 0.01 heard → -35.1 dB on the channel → level 10 (snapped to the step).
    expect(fitnessLegacyImport(fakeStorage({ 'volume:fitness:fitness:global:video': entry(0.1) })).channels)
      .toEqual({ video: { level: 10 } });
    // A muted global level carries its mute.
    expect(fitnessLegacyImport(fakeStorage({ 'volume:fitness:fitness:global:video': entry(0.6, 1, { muted: true }) })).channels)
      .toEqual({ video: { level: 90, muted: true } });
  });

  it('dance music imports as a playlist trim and ambience video sound as an ambience_video trim, both against 0.6', () => {
    const out = fitnessLegacyImport(fakeStorage({
      'volume:fitness:fitness-dance:pl-2:playlist': entry(0.3),
      'volume:fitness:fitness-ambience-video:video-55:video': entry(0.6),
      'volume:fitness:fitness-ambience-video:video:video': entry(0.2),
      'volume:fitness:fitness-dance:global:playlist': entry(0.2),
    }));
    expect(out).toEqual({ channels: {}, contentTrims: { 'playlist:pl-2': -6, 'ambience_video:55': 0 } });
  });

  it('a playlist level from the music player wins over the same playlist from the dance player', () => {
    const out = fitnessLegacyImport(fakeStorage({
      'volume:fitness:fitness-dance:pl-4:playlist': entry(0.3),
      'volume:fitness:fitness-music:pl-4:playlist': entry(0.6),
    }));
    expect(out.contentTrims['playlist:pl-4']).toBe(0);
  });

  it('non-content keys import nothing', () => {
    const out = fitnessLegacyImport(fakeStorage({
      'volume:global': entry(0.4),
      'screen-volume-x': { master: 0.4 },
      'volume:fitness:fitness-music:pl-3:playlist': 'not json',
    }));
    expect(out).toEqual({ channels: {}, contentTrims: {} });
  });

  it('a loud level clamps at +12 dB', () => {
    const out = fitnessLegacyImport(fakeStorage({ 'volume:fitness:fitness-game-y:global:game': entry(1) }));
    // 20·log10(1/0.158) = +16 dB, past the trim range
    expect(out.contentTrims['game:y']).toBe(12);
  });

  it('no storage: nothing to import', () => {
    expect(fitnessLegacyImport(null)).toEqual({ channels: {}, contentTrims: {} });
  });
});
