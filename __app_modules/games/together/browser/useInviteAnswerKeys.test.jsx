import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render } from '@testing-library/react';
import { useSoloKeyTap } from '../../../learning/piano/browser/game-platform/input/useSoloKeyTap.js';
import { useInviteAnswerKeys } from './useInviteAnswerKeys.js';

const held = (...notes) => new Map(notes.map((note) => [note, { velocity: 80 }]));

function Probe({ notes, enabled = true, onPlay, onNotNow }) {
  useInviteAnswerKeys({ soloKeyTap: useSoloKeyTap, activeNotes: notes, enabled, onPlay, onNotNow });
  return null;
}

describe('useInviteAnswerKeys', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  const setup = (first = held(), props = {}) => {
    const onPlay = vi.fn();
    const onNotNow = vi.fn();
    const view = render(<Probe notes={first} onPlay={onPlay} onNotNow={onNotNow} {...props} />);
    const show = (notes) => view.rerender(<Probe notes={notes} onPlay={onPlay} onNotNow={onNotNow} {...props} />);
    return { onPlay, onNotNow, show };
  };
  const armed = () => act(() => { vi.advanceTimersByTime(800); });

  it('plays on a solo tap of C7 and declines on a solo tap of G6, decided on release', async () => {
    const { onPlay, onNotNow, show } = setup();
    await armed();
    show(held(96));
    expect(onPlay).not.toHaveBeenCalled();
    show(held());
    expect(onPlay).toHaveBeenCalledTimes(1);
    show(held(91));
    show(held());
    expect(onNotNow).toHaveBeenCalledTimes(1);
    expect(onPlay).toHaveBeenCalledTimes(1);
  });

  it('ignores a key that is down with another, whichever came first', async () => {
    const { onPlay, onNotNow, show } = setup();
    await armed();
    show(held(96, 60)); show(held(96)); show(held());
    show(held(60)); show(held(60, 91)); show(held(60)); show(held());
    show(held(91, 95, 98)); show(held());
    expect(onPlay).not.toHaveBeenCalled();
    expect(onNotNow).not.toHaveBeenCalled();
  });

  it('ignores the first 700 ms, a key already down when it arms, and a disabled layer', async () => {
    const { onPlay, show } = setup();
    show(held(96)); show(held());
    expect(onPlay).not.toHaveBeenCalled();
    show(held(96));
    await armed();
    show(held());
    expect(onPlay).not.toHaveBeenCalled();
    show(held(96)); show(held());
    expect(onPlay).toHaveBeenCalledTimes(1);
    const off = setup(held(), { enabled: false });
    await armed();
    off.show(held(96)); off.show(held());
    expect(off.onPlay).not.toHaveBeenCalled();
  });

  it('does not answer to the old G5 and F5', async () => {
    const { onPlay, onNotNow, show } = setup();
    await armed();
    show(held(79)); show(held()); show(held(77)); show(held());
    expect(onPlay).not.toHaveBeenCalled();
    expect(onNotNow).not.toHaveBeenCalled();
  });
});
