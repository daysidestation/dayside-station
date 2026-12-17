import { describe, it, expect } from 'vitest';
import { proposeFitnessMix } from './fitness.mjs';
import { normalizeMixDeclaration, resolveAsset } from '../../../../shared/contracts/audio-mix/assetMap.mjs';
import { resolveGain } from '../../../../shared/contracts/audio-mix/gainResolver.mjs';
import { dbFromGain } from '../../../../shared/contracts/audio-mix/levels.mjs';

// A fitness config with the shape the app reads today (generic fixture).
const CONFIG = {
  governance: {
    audio_cues: [
      { id: 'challenge_start', trigger: 'challenge_start', sound: 'x/start.mp3', duck_to: 0.2 },
      { id: 'challenge_hurry', trigger: 'challenge_remaining', sound: 'x/hurry.mp3', volume: 0.4, duck_to: 0.3 },
      { id: 'challenge_complete', trigger: 'challenge_complete', sound: 'x/complete.mp3', volume: 0.6, duck_to: 0.2 },
      { id: 'challenge_warning', trigger: 'governance_warning', sound: 'x/warning.mp3', volume: 0.4, duck_to: 0.15 },
      { id: 'cycle_hurry', trigger: 'cycle_hurry', sound: 'x/hurry.mp3', volume: 0.7, duck_to: 0.1 },
      { id: 'cycle_end', trigger: 'cycle_end', sound: 'x/complete.mp3' },
    ],
  },
  ring_celebrations: { sound: 'x/ring.mp3', volume: 0.075 },
  unlock: { sound: 'x/unlock.mp3', volume: 0.15 },
  cycle_game: { music_volume: 0.55 },
  menu_music: { volume: 0.03 },
  emergency: { audio: 'x/powerdown.mp3' },
};

// Today's games default: the fitness log curve at level 60 (10% at level 50).
const LEGACY_GAME_DEFAULT = 10 ** ((60 - 100) / 50);

const proposal = proposeFitnessMix(CONFIG);
const decl = normalizeMixDeclaration(proposal.app);
const mix = {
  curve: { rangeDb: 40 },
  channels: Object.fromEntries(Object.entries(proposal.device.defaults).map(([c, level]) => [c, { level, muted: false }])),
};
const gainOf = (assetId) => resolveGain({ mix, asset: resolveAsset(decl, assetId) });

describe('proposeFitnessMix', () => {
  it('device defaults reproduce today (planning ruling 1)', () => {
    expect(proposal.device.defaults).toEqual({ master: 100, video: 90, music: 90, background: 25, effects: 100, games: 60 });
  });

  it('the app block declares every channel its assets use and normalizes cleanly', () => {
    expect(decl.errors).toEqual([]);
    const used = new Set([...Object.values(decl.assets).map((a) => a.channel), decl.defaultChannel]);
    for (const c of used) expect(proposal.app.channels).toContain(c);
  });

  // Spec §7: converted trims reproduce today's gain at the proposed defaults.
  it.each([
    ['governance.challenge_start', 1.0],
    ['governance.challenge_hurry', 0.4],
    ['governance.challenge_complete', 0.6],
    ['governance.cycle_hurry', 0.7],
    ['governance.cycle_end', 1.0],
    ['ring_celebration', 0.075],
    ['unlock', 0.15],
    ['coin', 0.8],
    ['ui_feedback', 0.5],
    ['rest_timer', 1.0],
    ['game:cycle', 0.55 * LEGACY_GAME_DEFAULT],
    ['game:some-game', LEGACY_GAME_DEFAULT],
    ['menu_music', 0.03],
    ['plex:12345', 0.6],
    ['playlist:777', 0.6],
    ['emergency.powerdown', 1.0],
    ['governance.challenge_warning', 0.4],
  ])('%s stays within 1 dB of today (%s)', (assetId, today) => {
    expect(Math.abs(dbFromGain(gainOf(assetId)) - dbFromGain(today))).toBeLessThanOrEqual(1);
  });

  it('known assets resolve to a declared key, not the fallback', () => {
    for (const id of ['governance.challenge_hurry', 'ring_celebration', 'unlock', 'coin', 'menu_music', 'game:cycle', 'plex:1', 'playlist:1', 'dance_soundboard:air-horn']) {
      expect(resolveAsset(decl, id).key).not.toBe(null);
    }
  });

  it('cue ducks carry over, including the engine default 0.1', () => {
    expect(resolveAsset(decl, 'governance.challenge_hurry').duck).toBe(0.3);
    expect(resolveAsset(decl, 'governance.cycle_end').duck).toBe(0.1);
    expect(resolveAsset(decl, 'dance_soundboard:air-horn')).toMatchObject({ channel: 'effects', duck: 0.35 });
  });

  it('safety ids land in safety and not in assets', () => {
    expect(Object.keys(proposal.app.safety).sort()).toEqual(['emergency.powerdown', 'governance.challenge_warning']);
    for (const id of Object.keys(proposal.app.safety)) expect(proposal.app.assets[id]).toBeUndefined();
    expect(proposal.app.safety['governance.challenge_warning']).toEqual({ level: 80, duck: 0.15 });
    expect(resolveAsset(decl, 'emergency.powerdown').kind).toBe('safety');
  });

  it('a safety cue plays at its level with master muted', () => {
    const muted = { ...mix, channels: { ...mix.channels, master: { level: 100, muted: true } } };
    expect(resolveGain({ mix: muted, asset: resolveAsset(decl, 'governance.challenge_warning') })).toBeGreaterThan(0.3);
  });

  it('the safety triggers are configurable', () => {
    const p = proposeFitnessMix(CONFIG, { safetyTriggers: [] });
    expect(Object.keys(p.app.safety)).toEqual(['emergency.powerdown']);
    expect(p.app.assets['governance.challenge_warning']).toMatchObject({ channel: 'effects' });
  });

  it('a config without audio keys still proposes the code-level assets', () => {
    const p = proposeFitnessMix({});
    expect(normalizeMixDeclaration(p.app).errors).toEqual([]);
    expect(p.app.assets.coin).toEqual({ channel: 'effects', trim: -1.9 });
    expect(p.app.safety).toEqual({});
  });
});
