import { expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { playlist, requirements } from '../../../../../../../tests/_lib/playback-ux/contract.mjs';
import MusicPlayer from './MusicPlayer.jsx';

vi.mock('../../PianoConfig.jsx', () => ({ usePianoKioskConfig: () => ({ config: {} }) }));
vi.mock('../../PianoMidiContext.jsx', () => ({
  usePianoMidi: () => ({}), usePianoMidiNotes: () => ({ activeNotes: new Map() }),
}));
vi.mock('../../usePianoPlayback.js', () => ({ usePianoPlayback: () => ({ setPlaying: vi.fn() }) }));
vi.mock('../../usePianoMix.js', () => ({ usePianoMix: () => ({ mediaLevel: 1 }) }));
vi.mock('../../useReloadGuard.js', () => ({ default: () => {} }));
vi.mock('../../../components/PianoKeyboard.jsx', () => ({ PianoKeyboard: () => null }));

it('selects a track from the album without requiring edits or speed controls', async () => {
  const snap = playlist({ music: true });
  const required = requirements('piano.music', 'local', snap);
  expect(required.queue.actions).toContain('jump');
  expect(required.queueEdit).toBeUndefined();
  const tracks = snap.queue.items.map((t, i) => ({ ...t, mediaUrl: '/track-' + i }));
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  try {
    const { container } = render(<MusicPlayer tracks={tracks} onBack={vi.fn()} />);
    expect(screen.queryByLabelText('Playback speed')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Queue' }));
    fireEvent.click(screen.getByRole('button', { name: /Second/ }));
    await waitFor(() => expect(container.querySelector('audio').getAttribute('src')).toBe('/track-1'));
  } finally {
    play.mockRestore();
  }
});
