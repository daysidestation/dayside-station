// PianoVideoPlayer.parts.test.jsx — a long lesson in parts: the child is told up
// front, the break card owns every tap, and "Stop for today" leaves the lesson.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, act, fireEvent } from '@testing-library/react';
import PianoVideoPlayer from './PianoVideoPlayer.jsx';

const midiState = { activeNotes: new Map(), pressNote: vi.fn(), releaseNote: vi.fn() };
vi.mock('../../PianoMidiContext.jsx', () => ({
  usePianoMidi: () => midiState,
  usePianoMidiNotes: () => midiState,
}));
vi.mock('../../usePianoPlayback.js', () => ({
  usePianoPlayback: () => ({ setPlaying: vi.fn(), setVideoActive: vi.fn(), playing: false, videoActive: false }),
}));
vi.mock('../../usePianoMix.js', () => ({
  usePianoMix: () => ({ mediaLevel: 1, setMediaLevel: vi.fn() }),
}));
vi.mock('../../PianoBreadcrumbContext.jsx', () => ({ usePianoBreadcrumb: () => {} }));
vi.mock('../../PianoUserContext.jsx', () => ({ usePianoUser: () => ({ currentUser: 'user_1' }) }));
const api = vi.hoisted(() => ({ fn: null }));
vi.mock('../../../../../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: (...a) => api.fn(...a) }));
vi.mock('./LessonDrill.jsx', () => ({ default: (props) => <div data-testid="lesson-drill">drill {props.drill.reps}</div> }));

let fakeMedia = null;
const seekSpy = vi.fn();
const toggleSpy = vi.fn();
vi.mock('../../../../../../../__capabilities/playback/browser/player/Player.jsx', async () => {
  const { forwardRef, useImperativeHandle } = await import('react');
  return {
    default: forwardRef((props, ref) => {
      useImperativeHandle(ref, () => ({
        getMediaElement: () => fakeMedia,
        getCurrentTime: () => fakeMedia?.currentTime || 0,
        getDuration: () => fakeMedia?.duration || 0,
        play: vi.fn(),
        pause: vi.fn(),
        toggle: toggleSpy,
        seek: (target) => { seekSpy(target); fakeMedia.currentTime = target; },
      }), []);
      return <div data-testid="player-stub" />;
    }),
  };
});

const lecture = { plex: '243203', label: 'Lecture 3', userWatched: false, userPlayhead: 0, expectation: { enforced: true, preschool: false } };

beforeEach(() => {
  toggleSpy.mockClear();
  api.fn = vi.fn().mockResolvedValue({ userProgress: { credit: { outcome: 'credited' } } });
  fakeMedia = document.createElement('video');
  Object.defineProperty(fakeMedia, 'duration', { value: 863, configurable: true });
  Object.defineProperty(fakeMedia, 'currentTime', { value: 0, writable: true, configurable: true });
});

const at = async (seconds, type = 'timeupdate') => {
  fakeMedia.currentTime = seconds;
  await act(async () => { fakeMedia.dispatchEvent(new Event(type)); });
};

async function open(props = {}) {
  const onBack = vi.fn();
  const onStopForDay = vi.fn();
  const view = render(<PianoVideoPlayer lecture={lecture} source="Course" onBack={onBack} onStopForDay={onStopForDay} splitOverMinutes={12} {...props} />);
  await screen.findByTestId('player-stub');
  await act(async () => { await new Promise((r) => setTimeout(r, 150)); });
  await act(async () => { fakeMedia.dispatchEvent(new Event('durationchange')); fakeMedia.dispatchEvent(new Event('loadedmetadata')); });
  await at(0, 'playing');
  return { ...view, onBack, onStopForDay };
}

async function reachBreak(props) {
  const view = await open(props);
  await at(200);
  await at(432);
  await screen.findByTestId('part-break');
  return view;
}

describe('PianoVideoPlayer — a lesson in parts', () => {
  it('says which part is playing and marks where it ends', async () => {
    const { container } = await open();
    await at(30);
    expect(screen.getByText('Part 1 of 2')).toBeTruthy();
    const marks = container.querySelectorAll('.piano-video-chrome__mark--part');
    expect(marks).toHaveLength(1);
    expect(marks[0].style.left).toBe('50%');
  });

  it('hatches out everything after today\'s part and says to stop there', async () => {
    const { container } = await open();
    await at(30);
    const later = container.querySelector('.piano-video-chrome__later');
    expect(later.style.left).toBe('50%');
    expect(later.textContent).toBe('Stop here · the rest is for later');
  });

  it('opens the whole timeline once the child keeps going', async () => {
    const { container } = await reachBreak();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Keep going' })); });
    await at(436);
    expect(container.querySelector('.piano-video-chrome__later')).toBe(null);
  });

  it('names the same part as the lesson card once a part has counted', async () => {
    await open({ lecture: { ...lecture, userParts: [{ index: 0, of: 2 }] } });
    await at(400);
    expect(screen.getByText('Part 2 of 2')).toBeTruthy();
  });

  it('says nothing about parts on a short lesson or one already counted', async () => {
    await open({ lecture: { ...lecture, userWatched: true } });
    await at(30);
    expect(screen.queryByText(/Part \d of/)).toBe(null);
  });

  it('taps on the break card never reach the video', async () => {
    await reachBreak();
    fireEvent.click(screen.getByTestId('part-break'));
    fireEvent.click(screen.getByRole('button', { name: 'Keep going' }));
    expect(toggleSpy).not.toHaveBeenCalled();
  });

  it('keeps naming the part just finished while the card is up', async () => {
    await reachBreak();
    expect(screen.getByText('Part 1 of 2')).toBeTruthy();
  });

  it('holds the transport while the card is up', async () => {
    await reachBreak();
    expect(screen.getByRole('button', { name: /^(Play|Pause)$/ }).disabled).toBe(true);
  });

  it('"Stop for today" leaves the lesson, not just the video', async () => {
    const { onBack, onStopForDay } = await reachBreak();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Stop for today' })); });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(onStopForDay).toHaveBeenCalledTimes(1);
    expect(onBack).not.toHaveBeenCalled();
    expect(toggleSpy).not.toHaveBeenCalled();
  });
});
