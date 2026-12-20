import React from 'react';
import { it, expect, vi, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import PartyGamesExperience from './PartyGamesExperience.jsx';
import { declaredAudioChannels } from './experienceShell.js';
import { EXPERIENCE_REGISTRY } from './experienceRegistry.js';

vi.mock('../../../../../__capabilities/screen-host/browser/input.mjs', () => ({
  subscribeGamepadInput: () => () => {},
  restoreGamepadRoleBindings: vi.fn(), clearGamepadRoleBindings: vi.fn(),
  gamepadPresence: () => ({ subscribe: () => () => {} }), acquireGamepadBuzzerCapture: () => () => {},
}));
afterEach(cleanup);

const audioSpy = () => ({ play: vi.fn(), stopChannel: vi.fn(), stopAll: vi.fn() });

// The channels the shell stops on exit are what experiences declare, not names of its own.
it('stops music and every channel the experiences declare when the game unmounts', () => {
  const audio = audioSpy();
  const { unmount } = render(<PartyGamesExperience component={() => null} seats={[]} audio={audio} audioChannels={['chan-a', 'chan-b']} sessionId="s" />);
  unmount();
  expect(audio.stopChannel.mock.calls.map(([channel]) => channel)).toEqual(['music', 'chan-a', 'chan-b']);
});

// Pins the channels stopped before the list moved into the registry: music, then clue-media.
it('the installed experiences declare the same channels the shell stopped before', () => {
  expect(declaredAudioChannels(EXPERIENCE_REGISTRY)).toEqual(['clue-media']);
  const audio = audioSpy();
  const { unmount } = render(<PartyGamesExperience component={() => null} seats={[]} audio={audio} audioChannels={declaredAudioChannels(EXPERIENCE_REGISTRY)} sessionId="s" />);
  unmount();
  expect(audio.stopChannel.mock.calls.map(([channel]) => channel)).toEqual(['music', 'clue-media']);
});
