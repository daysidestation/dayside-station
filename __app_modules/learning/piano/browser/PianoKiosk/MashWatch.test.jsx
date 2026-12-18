// @vitest-environment dayside-dom
import { render, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect, vi } from 'vitest';

const info = vi.fn();
vi.mock('../../../../../frontend/src/lib/logging/Logger.js', () => ({
  default: () => ({ child: () => ({ info, warn: vi.fn(), sampled: vi.fn(), debug: vi.fn() }) }),
}));
vi.mock('../../../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: vi.fn(async () => ({})) }));
let emit = null;
vi.mock('./PianoMidiContext.jsx', () => ({
  usePianoMidi: () => ({ subscribe: (f) => { emit = f; return () => { emit = null; }; }, sendLocalControl: () => true, outputConnected: true }),
}));
vi.mock('./PianoUserContext.jsx', () => ({ usePianoUser: () => ({ currentUser: 'kid', currentProfile: { name: 'Kid' } }) }));
vi.mock('./usePianoPlayback.js', () => ({ usePianoPlayback: () => ({ playing: false, videoActive: false }) }));
vi.mock('./PianoConfig.jsx', () => ({
  usePianoKioskConfig: () => ({ basePath: '/piano', config: { mashing: { enabled: true, on: [{ do: 'toast', message: 'Gentle hands.' }] } } }),
}));
const { default: MashWatch } = await import('./MashWatch.jsx');

describe('MashWatch (shell mount)', () => {
  it('a burst on the home screen fires piano.mash.burst and shows the toast', () => {
    const { getByTestId } = render(<MemoryRouter initialEntries={['/piano']}><MashWatch /></MemoryRouter>);
    act(() => { for (let i = 0; i < 9; i++) emit({ type: 'note_on', note: 40 + i, velocity: 90, time: 1000 + i * 10 }); });
    const call = info.mock.calls.find(([e]) => e === 'piano.mash.burst');
    expect(call[1]).toMatchObject({ screen: 'home', learner: 'kid', kind: 'cluster' });
    expect(getByTestId('mash-toast').textContent).toBe('Gentle hands.');
  });

  it('also fires on a deep screen, reporting which one', () => {
    info.mockClear();
    render(<MemoryRouter initialEntries={['/piano/sheetmusic/view/x']}><MashWatch /></MemoryRouter>);
    act(() => { for (let i = 0; i < 9; i++) emit({ type: 'note_on', note: 40 + i, velocity: 90, time: 1000 + i * 10 }); });
    expect(info.mock.calls.find(([e]) => e === 'piano.mash.burst')[1].screen).toBe('sheetmusic');
  });
});
