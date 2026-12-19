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
  it('a playlist stored at 0.3 becomes a playlist trim of -6.5 dB (against Music 90 = 0.631)', () => {
    const out = fitnessLegacyImport(fakeStorage({ 'volume:fitness:fitness-music:pl-1:playlist': entry(0.3) }));
    expect(out.channels).toEqual({ video: { level: 90 } });
    // ...and, the newest music level, the trim of a playlist with none of its own
    expect(out.contentTrims).toEqual({ 'playlist:pl-1': -6.5, 'playlist:*': -6.5 });
  });

  it('a playlist with no playlist key plays at its newest per-track entry (the old sibling lookup)', () => {
    const out = fitnessLegacyImport(fakeStorage({
      'volume:fitness:fitness-music:pl-9:111': entry(0.1, 5),
      'volume:fitness:fitness-music:pl-9:112': entry(0.0631, 9),
    }));
    // 0.0631 against 0.631 = -20 dB; no per-track key becomes a plex trim
    expect(out.contentTrims).toEqual({ 'playlist:pl-9': -20, 'playlist:*': -20 });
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
    // 0.3^2 x 5 = 0.45 against Video 90 x the plex:* trim (0.359) = +2.0 dB
    expect(out.contentTrims['plex:335']).toBe(2);
  });

  it('the player keyed episodes by content id (plex:<id>): those import too', () => {
    const out = fitnessLegacyImport(fakeStorage({ 'volume:fitness:111:222:plex:336': entry(0.6, 5) }));
    expect(out.contentTrims).toEqual({ 'plex:336': 0, 'plex:show:111': 0 });
  });

  it('two episodes of one show: an episode trim each and a show trim equal to the newer one', () => {
    const out = fitnessLegacyImport(fakeStorage({
      'volume:fitness:111:222:plex:333': entry(0.3, 100),
      'volume:fitness:111:222:plex:334': entry(0.15, 200),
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

  it('a bare-id entry was not the level the player used (it looked up plex:<id>): the newest entry of the season answered', () => {
    const out = fitnessLegacyImport(fakeStorage({
      'volume:fitness:111:222:333': entry(0.3, 100),
      'volume:fitness:111:222:334': entry(0.15, 200),
    }));
    // Both were heard at the season's newest entry (334's 0.15, itself a sibling of plex:334)
    expect(out.contentTrims).toMatchObject({ 'plex:333': -24.1, 'plex:334': -24.1 });
  });

  it('the stray fitness:global:video entry (a video with no show id) is not a Video level: Video stays 90, episodes unchanged', () => {
    const out = fitnessLegacyImport(fakeStorage({
      'volume:fitness:111:222:333': entry(0.5, 1),
      'volume:fitness:fitness:global:video': entry(0.1),
    }));
    expect(out.channels).toEqual({ video: { level: 90 } });
    // 0.25 against 0.359 = -3.1 dB (version 1 measured it against Video 10 and hit +12)
    expect(out.contentTrims['plex:333']).toBe(-3.1);
  });

  it('the old player keyed the level by content id and the boost by the bare id: both count', () => {
    const out = fitnessLegacyImport(fakeStorage({
      'volume:fitness:111:222:plex:340': entry(0.5, 10),
      'volume:fitness:111:222:340': entry(0.6, 20, { boost: 5 }),
    }));
    // 0.5 x 0.5 x 5 = 1.25 against 0.359 = +10.8 dB
    expect(out.contentTrims['plex:340']).toBe(10.8);
  });

  it('a muted entry imports at the quietest trim', () => {
    const out = fitnessLegacyImport(fakeStorage({ 'volume:fitness:111:222:341': entry(0.6, 1, { muted: true }) }));
    expect(out.contentTrims).toEqual({ 'plex:341': -60, 'plex:show:111': -60 });
  });

  it('dance music imports as a playlist trim (against Music 90) and ambience video sound as an ambience_video trim (against 0.6)', () => {
    const out = fitnessLegacyImport(fakeStorage({
      'volume:fitness:fitness-dance:pl-2:playlist': entry(0.3),
      'volume:fitness:fitness-ambience-video:video-55:video': entry(0.6),
      'volume:fitness:fitness-ambience-video:video:video': entry(0.2),
      'volume:fitness:fitness-dance:global:playlist': entry(0.2),
    }));
    expect(out.contentTrims).toEqual({ 'playlist:pl-2': -6.5, 'ambience_video:55': 0 });
  });

  it('a playlist level from the music player wins over the same playlist from the dance player', () => {
    const out = fitnessLegacyImport(fakeStorage({
      'volume:fitness:fitness-dance:pl-4:playlist': entry(0.3),
      'volume:fitness:fitness-music:pl-4:playlist': entry(0.6),
    }));
    expect(out.contentTrims['playlist:pl-4']).toBe(-0.4);
  });

  it('non-content keys import nothing', () => {
    const out = fitnessLegacyImport(fakeStorage({
      'volume:global': entry(0.4),
      'screen-volume-x': { master: 0.4 },
      'volume:fitness:fitness-music:pl-3:playlist': 'not json',
    }));
    expect(out.contentTrims).toEqual({});
  });

  it('a playlist with no trim of its own takes the newest music entry of any playlist (dance excluded)', () => {
    const out = fitnessLegacyImport(fakeStorage({
      'volume:fitness:fitness-music:pl-1:playlist': entry(0.3, 10),
      'volume:fitness:fitness-music:pl-2:playlist': entry(0.0631, 30),
      'volume:fitness:fitness-dance:pl-3:playlist': entry(0.6, 50),
    }));
    expect(out.contentTrims['playlist:*']).toBe(-20);
    expect(out.contentTrims['playlist:pl-1']).toBe(-6.5);
  });

  it('a loud level keeps its loudness up to +20 dB (it clamped at +12 before version 4)', () => {
    const out = fitnessLegacyImport(fakeStorage({ 'volume:fitness:fitness-game-y:global:game': entry(1) }));
    // 20·log10(1/0.158) = +16 dB, inside the +20 dB range now
    expect(out.contentTrims['game:y']).toBe(16);
  });

  it('a show boosted 10x at the old default level comes back at full strength (+20 dB); 5x at +14', () => {
    const out = fitnessLegacyImport(fakeStorage({
      'volume:fitness:700:701:702': entry(0.6, 2, { boost: 10 }),
      'volume:fitness:800:801:802': entry(0.6, 2, { boost: 5 }),
      'volume:fitness:900:901:902': entry(0.6, 2, { boost: 20 }),
    }));
    expect(out.contentTrims['plex:702']).toBe(20);
    expect(out.contentTrims['plex:show:700']).toBe(20);
    expect(out.contentTrims['plex:802']).toBe(14);
    // 20x was past even the new range: it plays at the +20 dB cap.
    expect(out.contentTrims['plex:902']).toBe(20);
  });

  it('over a version 2 or 3 mix, version 4 replaces only the trims those versions clamped at +12', () => {
    const storage = fakeStorage({
      'volume:fitness:700:701:702': entry(0.6, 2, { boost: 10 }),
      'volume:fitness:111:222:333': entry(0.3, 1),
    });
    for (const previousVersion of [2, 3]) {
      const out = fitnessLegacyImport(storage, { previousVersion });
      expect(out.version).toBe(4);
      expect(out.channels).toEqual({});
      expect(out.replaces).toEqual({ channels: {}, contentTrims: { 'plex:702': [12], 'plex:show:700': [12] } });
    }
    expect(fitnessLegacyImport(storage, { previousVersion: 4 }).replaces).toEqual({ channels: {}, contentTrims: {} });
  });

  it('no storage: nothing to import', () => {
    expect(fitnessLegacyImport(null)).toEqual({ version: 4, channels: {}, contentTrims: {}, replaces: { channels: {}, contentTrims: {} } });
  });
});
