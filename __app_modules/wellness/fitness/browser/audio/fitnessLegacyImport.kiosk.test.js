/**
 * The legacy import against a real screen's browser storage (the volume keys
 * of a fitness kiosk's localStorage, verbatim, including one entry the
 * browser stored damaged). "Old" gains come from the volume store that
 * produced them (legacyVolumeStore.fixture.js, the shipped code); "new" gains
 * from the mix's own gain equation with the imported values.
 */
import { describe, it, expect } from 'vitest';
import { fitnessLegacyImport, fitnessMixLegacyImport, FITNESS_LEGACY_IMPORT_VERSION } from './fitnessLegacyImport.js';
import { fitnessLegacyImportV1Candidates } from './fitnessLegacyImportV1.js';
import { fitnessMixDeclaration, FITNESS_MIX_DEFAULTS, UNSEEN_PLAYLIST_SELECTOR } from './fitnessMixDeclaration.js';
import { createVolumeStore } from './legacyVolumeStore.fixture.js';
import KIOSK from './legacyImport.kioskStorage.fixture.json';
import { resolveAsset, resolveContentTrim } from '../../../../../shared/contracts/audio-mix/assetMap.mjs';
import { resolveGain } from '../../../../../shared/contracts/audio-mix/gainResolver.mjs';
import { dbFromGain } from '../../../../../shared/contracts/audio-mix/levels.mjs';

function fakeStorage(entries) {
  const map = new Map(Object.entries(entries).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
  return {
    get length() { return map.size; },
    key: (i) => [...map.keys()][i] ?? null,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
  };
}

// The stray entry the kiosk also had (the level of a video with no show id;
// the production import read it as the Video level and set Video 10).
const STRAY_NO_SHOW_VIDEO = { 'volume:fitness:fitness:global:video': { level: 0.1, muted: false, boost: 1, updatedAt: 1766000000000 } };

const DECL = fitnessMixDeclaration(null);

/** What the old fitness player played an episode at: level (element) × level × boost (amplifier). */
function oldEpisodeGain(storage, show, season, id) {
  const store = createVolumeStore({ storage });
  const level = store.getVolume({ grandparentId: show, parentId: season, trackId: `plex:${id}` });
  const boost = store.getVolume({ grandparentId: show, parentId: season, trackId: id });
  return level.muted ? 0 : level.level * level.level * boost.boost;
}
/** What the old music player played a playlist at (element only). */
function oldPlaylistGain(storage, playlist) {
  const v = createVolumeStore({ storage }).getVolume({ grandparentId: 'fitness-music', parentId: playlist, trackId: 'playlist' });
  return v.muted ? 0 : v.level;
}

function mixOf(out) {
  const channels = Object.fromEntries(['master', ...DECL.channels].map((c) => [c, { level: FITNESS_MIX_DEFAULTS[c], muted: false }]));
  for (const [c, s] of Object.entries(out.channels)) channels[c] = { ...channels[c], ...s, muted: Boolean(s.muted) };
  return { channels, curve: { rangeDb: 40 }, contentTrims: out.contentTrims };
}
function newGain(mix, assetId, selectors) {
  const asset = resolveAsset(DECL, assetId);
  return resolveGain({ mix, asset: { ...asset, trimDb: asset.trimDb + resolveContentTrim(mix.contentTrims, selectors) } });
}
const newEpisodeGain = (mix, show, id) => newGain(mix, `plex:${id}`, [`plex:${id}`, `plex:show:${show}`]);
const newPlaylistGain = (mix, playlist) => newGain(mix, `playlist:${playlist}`, [`playlist:${playlist}`]);
const dB = (g) => dbFromGain(g);

describe('fitness legacy import on a real kiosk storage (version 2 rules)', () => {
  const storage = fakeStorage(KIOSK);
  const out = fitnessLegacyImport(storage);
  const mix = mixOf(out);

  it('Video imports at 90: an unknown show plays at the old default 0.36 (no stored key is a global video level)', () => {
    expect(out.version).toBe(FITNESS_LEGACY_IMPORT_VERSION);
    expect(out.channels).toEqual({ video: { level: 90 } });
    const old = oldEpisodeGain(storage, '123456', '123457', '123458');
    expect(old).toBeCloseTo(0.36, 6);
    expect(dB(newEpisodeGain(mix, '123456', '123458'))).toBeCloseTo(dB(old), 0);
    // The stray no-show entry changes nothing for shows.
    const withStray = fitnessLegacyImport(fakeStorage({ ...KIOSK, ...STRAY_NO_SHOW_VIDEO }));
    expect(withStray.channels).toEqual({ video: { level: 90 } });
  });

  it.each([
    ['0.6 boost 5', '11039', '11040', '11042'],
    ['0.3 boost 1', '11568', '11569', '11571'],
    ['0.9', '599477', '599478', '599499'],
    ['0.4 (a season with louder, boosted siblings)', '599477', '599478', '599490'],
    ['0.5 boost 5', '9820', '9821', '9824'],
    ['0.8', '664552', '664553', '664557'],
  ])('an episode stored at %s keeps its loudness (within the +20 dB trim cap)', (_label, show, season, id) => {
    const old = oldEpisodeGain(storage, show, season, id);
    const now = newEpisodeGain(mix, show, id);
    const capped = Math.min(dB(old), dB(newGain(mix, 'plex:0', [])) + 20);
    expect(dB(now)).toBeCloseTo(capped, 0);
    expect(Math.abs(dB(now) - dB(old))).toBeLessThanOrEqual(0.1);
  });

  it('every stored episode is within 0.1 dB of its old gain, or at the +20 dB cap', () => {
    const rows = Object.keys(KIOSK).map((k) => k.match(/^volume:fitness:(\d+):(\d+):(\d+)$/)).filter(Boolean);
    expect(rows.length).toBeGreaterThan(15);
    for (const [, show, season, id] of rows) {
      let old;
      try { old = oldEpisodeGain(storage, show, season, id); } catch { continue; }
      const now = newEpisodeGain(mix, show, id);
      if (out.contentTrims[`plex:${id}`] === 20) expect(dB(now)).toBeLessThan(dB(old));
      else expect(Math.abs(dB(now) - dB(old)), `plex:${id}`).toBeLessThanOrEqual(0.1);
    }
  });

  it('an unseen episode of a stored show plays at that show\'s newest entry, as before', () => {
    const old = oldEpisodeGain(storage, '672445', '672451', '999999');
    expect(Math.abs(dB(newEpisodeGain(mix, '672445', '999999')) - dB(old))).toBeLessThanOrEqual(0.1);
  });

  it('a muted show is silent before and at the quietest trim now', () => {
    const muted = fakeStorage({ ...KIOSK, 'volume:fitness:5000:5001:5002': { level: 0.6, muted: true, boost: 1, updatedAt: 1 } });
    expect(oldEpisodeGain(muted, '5000', '5001', '5002')).toBe(0);
    const o = fitnessLegacyImport(muted);
    expect(o.contentTrims['plex:5002']).toBe(-60);
    expect(o.contentTrims['plex:show:5000']).toBe(-60);
  });

  it('music: each playlist plays at its old level (the playlist key, else its newest per-track entry)', () => {
    for (const pl of ['575842', '622869', '672596']) {
      const old = oldPlaylistGain(storage, pl);
      expect(old).toBeLessThan(0.6); // the per-track entries answered, not the 0.6 default
      expect(Math.abs(dB(newPlaylistGain(mix, pl)) - dB(old)), pl).toBeLessThanOrEqual(0.1);
    }
    // No per-track key becomes a Video trim.
    expect(Object.keys(out.contentTrims).filter((k) => /^plex:(140|5758|6228)/.test(k))).toEqual([]);
  });

  it('version 1 on the same storage (with the stray entry): Video 10 and episodes at the +12 cap', () => {
    const v1 = fitnessLegacyImportV1Candidates(fakeStorage({ ...KIOSK, ...STRAY_NO_SHOW_VIDEO }));
    expect(v1.channels.video).toEqual([{ level: 10 }]);
    const episodeTrims = Object.entries(v1.contentTrims).filter(([k]) => /^plex:\d+$/.test(k)).flatMap(([, v]) => v);
    expect(episodeTrims.filter((t) => t === 12).length).toBeGreaterThan(episodeTrims.length / 2);
  });

  it('replaces lists what version 1 wrote plus the one stopgap Video level', () => {
    const o = fitnessLegacyImport(fakeStorage({ ...KIOSK, ...STRAY_NO_SHOW_VIDEO }));
    expect(o.replaces.channels.video).toEqual([{ level: 10 }, { level: 70 }]);
    expect(o.replaces.contentTrims['plex:11042']).toEqual([12]);
  });
});

describe('fitness legacy import, version 3: a playlist never played here starts at the newest music level', () => {
  const unseenGain = (mix, playlist) => newGain(mix, `playlist:${playlist}`, [`playlist:${playlist}`, UNSEEN_PLAYLIST_SELECTOR]);
  const seenGain = unseenGain;

  it('on the kiosk storage: an unseen playlist plays at the old gain of the newest music entry', () => {
    const storage = fakeStorage(KIOSK);
    const out = fitnessLegacyImport(storage);
    const old = oldPlaylistGain(storage, '999001');
    // The newest music entry on the kiosk is 672596:140626 at 0.0158 (Dec 27).
    expect(old).toBeCloseTo(0.015848931924611134, 9);
    expect(Math.abs(dB(unseenGain(mixOf(out), '999001')) - dB(old))).toBeLessThanOrEqual(0.1);
  });

  it('with a newer music level set since: an unseen playlist follows that newest level', () => {
    const storage = fakeStorage({ ...KIOSK, 'volume:fitness:fitness-music:672596:150001': { level: 0.1, muted: false, boost: 1, updatedAt: 1766999999999 } });
    const out = fitnessLegacyImport(storage);
    const old = oldPlaylistGain(storage, '999001');
    expect(old).toBeCloseTo(0.1, 9);
    expect(Math.abs(dB(unseenGain(mixOf(out), '999001')) - dB(old))).toBeLessThanOrEqual(0.1);
  });

  it('the newest level is the newest music entry of any kind, a playlist level included', () => {
    const out = fitnessLegacyImport(fakeStorage({ ...KIOSK, 'volume:fitness:fitness-music:622869:playlist': { level: 0.25118864315095796, muted: false, updatedAt: 1766999999999 } }));
    expect(Math.abs(dB(unseenGain(mixOf(out), '999001')) - dB(0.25118864315095796))).toBeLessThanOrEqual(0.1);
  });

  it('seen playlists are unchanged: their own trims, at their old gains', () => {
    const storage = fakeStorage({ ...KIOSK, 'volume:fitness:fitness-music:672596:150001': { level: 0.1, muted: false, boost: 1, updatedAt: 1766999999999 } });
    const out = fitnessLegacyImport(storage);
    const mix = mixOf(out);
    for (const pl of ['575842', '622869', '672596']) {
      expect(Math.abs(dB(seenGain(mix, pl)) - dB(oldPlaylistGain(storage, pl))), pl).toBeLessThanOrEqual(0.1);
      expect(dB(seenGain(mix, pl))).toBeCloseTo(dB(newPlaylistGain(mix, pl)), 9);
    }
  });

  it('over a version 2 mix it only adds, and replaces only what was clamped at +12: no channels', () => {
    const out = fitnessLegacyImport(fakeStorage(KIOSK), { previousVersion: 2 });
    expect(out.version).toBe(4);
    expect(out.channels).toEqual({});
    expect(out.replaces.channels).toEqual({});
    for (const [sel, list] of Object.entries(out.replaces.contentTrims)) {
      expect(list, sel).toEqual([12]);
      expect(out.contentTrims[sel], sel).toBeGreaterThan(12);
    }
    expect(out.contentTrims[UNSEEN_PLAYLIST_SELECTOR]).toBeCloseTo(dbFromGain(0.015848931924611134 / 0.630957344480193), 0);
  });

  it('over a version 1 mix (or a first import) it repairs as version 2 did', () => {
    for (const previousVersion of [1, null, undefined]) {
      const o = fitnessLegacyImport(fakeStorage({ ...KIOSK, ...STRAY_NO_SHOW_VIDEO }), { previousVersion });
      expect(o.channels).toEqual({ video: { level: 90 } });
      expect(o.replaces.channels.video).toEqual([{ level: 10 }, { level: 70 }]);
      expect(o.replaces.contentTrims['plex:11042']).toEqual([12]);
    }
  });

  it('the mix importer reads this screen\'s storage and the version the mix was imported at', () => {
    expect(fitnessMixLegacyImport.version).toBe(4);
    const o = fitnessMixLegacyImport({ previousVersion: 2 });
    expect(o.version).toBe(4);
    expect(o.channels).toEqual({});
  });
});

describe('fitness legacy import, version 4: the +20 dB trim range brings boosted shows back', () => {
  const storage = fakeStorage(KIOSK);
  it('the 5x-boosted show on the kiosk now keeps its full loudness (it was clamped at +12)', () => {
    const out = fitnessLegacyImport(storage);
    const mix = mixOf(out);
    const old = oldEpisodeGain(storage, '11039', '11040', '11042');
    expect(out.contentTrims['plex:11042']).toBeGreaterThan(12);
    expect(Math.abs(dB(newEpisodeGain(mix, '11039', '11042')) - dB(old))).toBeLessThanOrEqual(0.1);
  });

  it('over a version 3 mix it repairs exactly the clamped trims: a stored +12 for each, nothing else', () => {
    const out = fitnessLegacyImport(storage, { previousVersion: 3 });
    const clamped = Object.entries(out.contentTrims).filter(([, db]) => db > 12).map(([sel]) => sel).sort();
    expect(clamped.length).toBeGreaterThan(0);
    expect(Object.keys(out.replaces.contentTrims).sort()).toEqual(clamped);
    expect(out.replaces.contentTrims['plex:11042']).toEqual([12]);
  });
});

