// @vitest-environment dayside-dom
/**
 * The fitness app's sounds, moved onto the audio mix (spec §7 fitness rows):
 * at the device defaults the importer proposed (master 100, video 90,
 * music 90, background 25, effects 100, games 60) every sound reaches the
 * speaker at today's loudness, within 1 dB.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bindSource, __resetBindingsForTests } from '../../../../../__capabilities/audio-mix/browser/runtime/bindSource.js';
import { playCue, __resetCueOwnersForTests } from '../../../../../__capabilities/audio-mix/browser/runtime/playCue.js';
import { getMixStore, __resetMixStoreForTests } from '../../../../../__capabilities/audio-mix/browser/runtime/mixStore.js';
import { getDuckManager, __resetDuckManagerForTests } from '../../../../../__capabilities/audio-mix/browser/runtime/ducks.js';
import { __setMixLoggerForTests } from '../../../../../__capabilities/audio-mix/browser/runtime/mixLog.js';
import { dbFromGain, gainFromLevel } from '../../../../../shared/contracts/audio-mix/levels.mjs';
import { fitnessMixDeclaration } from './fitnessMixDeclaration.js';

const DEFAULTS = { master: 100, video: 90, music: 90, background: 25, effects: 100, games: 60 };

class FakeAudio extends EventTarget {
  constructor(src = '') { super(); this.src = src; this.volume = 1; this.muted = false; this.paused = true; this.duration = Number.NaN; }
  play() { this.paused = false; return Promise.resolve(); }
  pause() { this.paused = true; }
}

const setMix = (levels = DEFAULTS, muted = {}) => getMixStore().setView({
  deviceId: 'screen-a', revision: 1, curve: { kind: 'db', rangeDb: 40 }, step: 5, locks: [], contentTrims: {},
  channels: Object.fromEntries(Object.entries(levels).map(([c, level]) => [c, { level, muted: Boolean(muted[c]) }])),
}, { authoritative: true });

// Today's output gain for each fitness sound, and where it came from.
const TODAY = [
  ['governance.challenge_start', 1.0, 'cue volume unset → 1'],
  ['governance.challenge_hurry', 0.4, 'cue volume 0.4'],
  ['governance.challenge_complete', 0.6, 'cue volume 0.6'],
  ['governance.cycle_start', 1.0, 'cue volume unset → 1'],
  ['governance.cycle_end', 1.0, 'cue volume unset → 1'],
  ['governance.cycle_fail', 1.0, 'cue volume unset → 1'],
  ['governance.cycle_hurry', 0.7, 'cue volume 0.7'],
  ['governance.challenge_warning', 0.4, 'cue volume 0.4 (now a safety sound)'],
  ['emergency.powerdown', 1.0, 'full gain (safety sound)'],
  ['governance.lock_music', 0.85, 'GovernanceAudioPlayer default 0.85'],
  ['ring_celebration', 0.075, 'ring_celebrations.volume'],
  ['unlock', 0.15, 'unlock.volume'],
  ['coin', 0.8, 'coin/gem COIN_SOUND 0.8'],
  ['fire_celebration', 0.8, 'FIRE_TOAST_SFX_VOLUME'],
  ['ui_feedback', 0.5, 'useAudioFeedback default 0.5'],
  ['rest_timer', 0.1585, 'as loud as the cycle game plays the same files'],
  ['menu_music', 0.03, 'menu_music.volume'],
  ['dance_soundboard:airhorn', 1.0, 'new Audio(), no volume'],
  ['plex:123', 0.36, 'default video level 0.6, heard squared (element × amplifier gain)'],
  ['playlist:pl-1', 0.6, 'default music playlist level 0.6'],
  ['game:skyline-glider', 0.1585, 'game default level 60 on the log curve'],
  ['game:cycle', 0.55 * 0.1585, 'cycle music_volume 0.55 × game level 60'],
  ['game:cycle.sfx', 0.1585, 'cycle one-shots at the game level'],
  ['game:emulator:example-quest', 0.2512, 'emulator default level 70 on the log curve'],
];

describe('fitness sounds on the audio mix', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('Audio', FakeAudio);
    __resetMixStoreForTests();
    __resetDuckManagerForTests();
    __resetBindingsForTests();
    __resetCueOwnersForTests();
    __setMixLoggerForTests({ debug() {}, info() {}, warn() {}, error() {} });
    getMixStore().setDeclaration(fitnessMixDeclaration(null));
    setMix();
  });

  it.each(TODAY)('%s plays at today\'s %s within 1 dB (%s)', (assetId, today) => {
    const el = new FakeAudio();
    bindSource(el, assetId);
    expect(Math.abs(dbFromGain(el.volume) - dbFromGain(today))).toBeLessThanOrEqual(1);
  });

  it('a rest cue is as loud as the cycle game\'s, also where config names only its channel', () => {
    getMixStore().setDeclaration(fitnessMixDeclaration({ audio: { mix: { assets: { rest_timer: { channel: 'effects' } } } } }));
    const [rest, game] = ['rest_timer', 'game:cycle.sfx'].map((id) => { const el = new FakeAudio(); bindSource(el, id); return el.volume; });
    expect(dbFromGain(rest)).toBeCloseTo(dbFromGain(game), 5);
  });

  it('a governance cue with duck_to 0.2 now dips music and games as well as video (decision 4)', () => {
    playCue('governance.challenge_start', { src: '/a.mp3' });
    for (const c of ['video', 'music', 'games', 'background']) expect(getDuckManager().factorFor(c), c).toBe(0.2);
    expect(getDuckManager().factorFor('effects')).toBe(1);
  });

  it('the dance soundboard dips video too, not only the dance music', () => {
    playCue('dance_soundboard:airhorn', { src: '/b.mp3' });
    expect(getDuckManager().factorFor('video')).toBe(0.35);
    expect(getDuckManager().factorFor('music')).toBe(0.35);
  });

  it('a safety cue plays with master muted', () => {
    setMix(DEFAULTS, { master: true });
    const el = new FakeAudio();
    bindSource(el, 'governance.challenge_warning');
    expect(el.volume).toBeCloseTo(gainFromLevel(80), 5);
    expect(el.muted).toBe(false);
  });

  it('a video playing under a governance cue is dipped by it', () => {
    const video = new FakeAudio();
    bindSource(video, 'plex:123');
    const before = video.volume;
    playCue('governance.challenge_hurry', { src: '/a.mp3' });
    expect(video.volume).toBeCloseTo(before * 0.3, 6);
  });
});

describe('no fitness code writes an element volume itself', () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const root = join(here, '..');
  // Every fitness source is bound; nothing may write an element volume.
  const ALLOWED = new Set([]);

  const walk = (dir) => readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return name === 'node_modules' ? [] : walk(p);
    return /\.(jsx?|mjs)$/.test(name) && !/\.test\./.test(name) ? [p] : [];
  });

  it('finds no `.volume =` anywhere in the fitness browser', () => {
    const offenders = [];
    for (const file of walk(root)) {
      const rel = relative(root, file);
      if (ALLOWED.has(rel)) continue;
      readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
        if (/^\s*(\/\/|\*)/.test(line)) return;
        if (/\.volume\s*=(?!=)/.test(line)) offenders.push(`${rel}:${i + 1}: ${line.trim()}`);
      });
    }
    expect(offenders).toEqual([]);
  });
});
