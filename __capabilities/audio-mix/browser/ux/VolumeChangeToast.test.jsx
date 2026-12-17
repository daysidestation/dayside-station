import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, act, cleanup, screen } from '@testing-library/react';
import { VolumeChangeToast } from './VolumeChangeToast.jsx';
import { getMixStore, __resetMixStoreForTests } from '../runtime/mixStore.js';

const view = (revision, levels) => ({
  deviceId: 'screen-a',
  revision,
  curve: { kind: 'db', rangeDb: 40 },
  step: 5,
  locks: [],
  channels: Object.fromEntries(Object.entries(levels).map(([c, l]) => [c, { level: l, muted: false }])),
});

const toastEl = () => screen.queryAllByTestId('volume-change-toast');

describe('VolumeChangeToast', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    __resetMixStoreForTests();
    getMixStore().setView(view(1, { master: 70, music: 50, video: 80 }));
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('shows a remote change as "Music · 60" with an SVG icon and a 20-segment bar', () => {
    render(<VolumeChangeToast />);
    expect(toastEl()).toHaveLength(0);
    act(() => { getMixStore().applyLocal({ channel: 'music', level: 60 }, 'remote'); });
    const [el] = toastEl();
    expect(el.textContent).toContain('Music');
    expect(el.textContent).toContain('· 60');
    expect(el.querySelector('svg')).not.toBeNull();
    const segments = el.querySelectorAll('.mix-toast__segment');
    expect(segments).toHaveLength(20);
    expect(el.querySelectorAll('.mix-toast__segment.is-on')).toHaveLength(12);
    expect(/\p{Extended_Pictographic}/u.test(el.textContent)).toBe(false);
    expect(el.className).toContain('mix-toast--top-right');
  });

  it('the server echo of the same revision does not toast again (Review Focus 3)', () => {
    render(<VolumeChangeToast />);
    act(() => { getMixStore().applyLocal({ channel: 'music', level: 60 }, 'remote'); });
    act(() => { vi.advanceTimersByTime(1000); });
    act(() => {
      getMixStore().setView(view(2, { master: 70, music: 60, video: 80 }), { change: { channel: 'music', origin: 'remote', revision: 2 } });
    });
    expect(toastEl()).toHaveLength(1);
    act(() => { vi.advanceTimersByTime(500); });
    expect(toastEl()).toHaveLength(0); // the echo did not reset the timer
  });

  it('an echo with another revision than the optimistic change does not toast twice (Review Focus 3)', () => {
    render(<VolumeChangeToast />);
    act(() => { getMixStore().applyLocal({ channel: 'music', level: 60 }, 'remote'); });
    act(() => { vi.advanceTimersByTime(1000); });
    act(() => {
      getMixStore().setView(view(9, { master: 70, music: 60, video: 80 }), { change: { channel: 'music', origin: 'remote', revision: 9 } });
    });
    act(() => { vi.advanceTimersByTime(500); });
    expect(toastEl()).toHaveLength(0); // neither shown again nor extended
  });

  it('a different level on the same channel still updates the toast', () => {
    render(<VolumeChangeToast />);
    act(() => { getMixStore().applyLocal({ channel: 'music', level: 60 }, 'remote'); });
    act(() => {
      getMixStore().setView(view(9, { master: 70, music: 65, video: 80 }), { change: { channel: 'music', origin: 'remote', revision: 9 } });
    });
    expect(toastEl()[0].textContent).toContain('· 65');
  });

  it('local-touch, system and migration changes never toast', () => {
    render(<VolumeChangeToast />);
    act(() => { getMixStore().applyLocal({ channel: 'music', level: 60 }, 'local-touch'); });
    expect(toastEl()).toHaveLength(0);
    act(() => { getMixStore().setView(view(5, { master: 70, music: 20 }), { change: { channel: null, origin: 'migration', revision: 5 } }); });
    expect(toastEl()).toHaveLength(0);
    act(() => { getMixStore().setView(view(6, { master: 50, music: 20 }), { change: { channel: 'master', origin: 'migration', revision: 6 } }); });
    expect(toastEl()).toHaveLength(0);
    act(() => { getMixStore().setView(view(7, { master: 50, music: 25 }), { change: { channel: 'music', origin: 'system', revision: 7 } }); });
    expect(toastEl()).toHaveLength(0);
  });

  it('a second change on the same channel updates and resets the 1.5 s timer', () => {
    render(<VolumeChangeToast />);
    act(() => { getMixStore().applyLocal({ channel: 'music', step: 1 }, 'local-key'); });
    act(() => { vi.advanceTimersByTime(1000); });
    act(() => { getMixStore().applyLocal({ channel: 'music', step: 1 }, 'local-key'); });
    expect(toastEl()[0].textContent).toContain('· 60');
    act(() => { vi.advanceTimersByTime(1499); });
    expect(toastEl()).toHaveLength(1);
    act(() => { vi.advanceTimersByTime(1); });
    expect(toastEl()).toHaveLength(0);
  });

  it('another channel replaces it', () => {
    render(<VolumeChangeToast />);
    act(() => { getMixStore().applyLocal({ channel: 'music', level: 60 }, 'remote'); });
    act(() => { getMixStore().applyLocal({ channel: 'video', level: 30 }, 'remote'); });
    expect(toastEl()).toHaveLength(1);
    expect(toastEl()[0].textContent).toContain('Video');
    expect(toastEl()[0].textContent).not.toContain('Music');
  });

  it('a mute reads "Muted"', () => {
    render(<VolumeChangeToast corner="bottom-left" />);
    act(() => { getMixStore().applyLocal({ channel: 'master', toggleMute: true }, 'remote'); });
    expect(toastEl()[0].textContent).toContain('Master · Muted');
    expect(toastEl()[0].className).toContain('mix-toast--bottom-left');
  });

  it('a change made before it mounted is not shown', () => {
    getMixStore().applyLocal({ channel: 'music', level: 60 }, 'remote');
    render(<VolumeChangeToast />);
    expect(toastEl()).toHaveLength(0);
  });
});
