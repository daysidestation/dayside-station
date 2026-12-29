import React from 'react';
import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

// A Dance Party or ambience plays its songs over a looping backdrop video. The
// songs are what was played; the backdrop is decoration, so its Player is
// auxiliary and posts no play/log. Before, both Players reported under the
// screen's one device id, and the play ledger (one session per screen) opened a
// new row on every heartbeat, alternating song and backdrop.
const playerProps = vi.hoisted(() => []);
vi.mock('../../../../../media/media-library/browser/playback.mjs', () => ({
  Player: (props) => { if (props) playerProps.push(props); return null; },
}));
vi.mock('@/lib/api.mjs', () => ({ ContentDisplayUrl: (id) => `/display/${id}`, DaysideAPI: vi.fn().mockResolvedValue({}), DaysideMediaPath: (p) => p }));
vi.mock('../../context/FitnessContext.jsx', () => ({ useFitnessContext: () => ({}) }));
vi.mock('./useDanceLighting.js', () => ({ useDanceLighting: () => ({ lightsOn: false, toggleLights: vi.fn(), accent: vi.fn() }) }));
vi.mock('./useAmbienceLighting.js', () => ({ useAmbienceLighting: () => ({ lightsOn: false, toggleLights: vi.fn() }) }));
vi.mock('./useDanceStrobe.js', () => ({ useDanceStrobe: () => ({ strobeStyle: null }) }));
vi.mock('./useDanceBpm.js', () => ({ useDanceBpm: () => ({ detectedBpm: null }) }));
vi.mock('./useBpmPublisher.js', () => ({ useBpmPublisher: () => {} }));
const bindings = vi.hoisted(() => []);
vi.mock('../../audio/usePlayerElementBinding.js', () => ({
  usePlayerElementBinding: (ref, assetId, opts) => {
    const onMediaRef = () => {};
    bindings.push({ assetId, selectors: opts?.contentSelectors ?? [], trimSelector: opts?.trimSelector ?? null, onMediaRef });
    return { onMediaRef, startVolume: 0.25 };
  },
}));
vi.mock('lottie-web', () => ({ default: { loadAnimation: () => ({ destroy() {} }) } }));
import DancePartyWidget from './DancePartyWidget.jsx';

const byType = (type) => playerProps.filter((p) => p.playerType === type).at(-1);

describe('Dance Party Players', () => {
  it('a party: the backdrop video is auxiliary, the music is not', () => {
    playerProps.length = 0;
    const view = render(<DancePartyWidget config={{ dance_party: { audio_playlist_id: 11, video_playlist_id: 12 } }} />);
    expect(byType('video')).toMatchObject({ auxiliary: true });
    expect(byType('audio')?.auxiliary).not.toBe(true);
    view.unmount();
  });

  it('an ambience: the looping video is auxiliary, the playlist is not', () => {
    playerProps.length = 0;
    const view = render(<DancePartyWidget config={{ ambience: { id: 'test-scene', video: 'plex:21', playlist: 'plex:22', video_audio: true } }} />);
    expect(byType('video')).toMatchObject({ auxiliary: true });
    expect(byType('audio')?.auxiliary).not.toBe(true);
    view.unmount();
  });

  it('an ambience video with its own sound binds its own asset (never an episode plex:* trim); the music binds its playlist', () => {
    bindings.length = 0;
    const view = render(<DancePartyWidget config={{ ambience: { id: 'test-scene', video: 'plex:21', playlist: 'plex:22', video_audio: true } }} />);
    const ids = bindings.map((b) => b.assetId).filter(Boolean);
    expect(ids).toContain('ambience_video:21');
    expect(ids).toContain('playlist:22');
    expect(ids.some((id) => id.startsWith('plex:'))).toBe(false);
    expect(bindings.find((b) => b.assetId === 'ambience_video:21').selectors).toEqual(['ambience_video:21']);
    // Each volume strip moves what it plays: the ambience video's own trim, the playlist's (then the unseen-playlist one).
    expect(bindings.findLast((b) => b.assetId === 'ambience_video:21').trimSelector).toBe('ambience_video:21');
    const music = bindings.findLast((b) => b.assetId === 'playlist:22');
    expect(music).toMatchObject({ selectors: ['playlist:22', 'playlist:*'], trimSelector: 'playlist:22' });
    // Both Players start at the mixed gain and hand their elements to the binding.
    expect(byType('video')).toMatchObject({ play: { volume: 0.25 }, onMediaRef: expect.any(Function) });
    expect(byType('audio')).toMatchObject({ play: { volume: 0.25 }, onMediaRef: expect.any(Function) });
    view.unmount();
  });
});
