// Where the elapsed time stands on the seek bar. jsdom has no layout, so the two widths are given.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, act } from '@testing-library/react';
import ContentScroller from './ContentScroller.jsx';

vi.mock('../../../../../frontend/src/lib/api.mjs', async (importOriginal) => ({
  ...await importOriginal(),
  DaysideAPI: vi.fn(() => Promise.resolve({}))
}));

const width = (name, className, value) => vi.spyOn(HTMLElement.prototype, name, 'get')
  .mockImplementation(function read() { return this.classList.contains(className) ? value : 0; });

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve());
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  width('clientWidth', 'seek-bar', 1000);
  width('offsetWidth', 'current-time', 60);
});
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

function open() {
  const { container } = render(
    <ContentScroller
      type="scriptures"
      title="Psalms 49"
      mainMediaUrl="/media/ps49.mp3"
      contentData={{ type: 'verses', data: [{ verse: 1, text: 'Hear this' }] }}
      parseContent={() => <div className="scripture-text"><p>Hear this</p></div>}
    />
  );
  const audio = container.querySelector('audio');
  Object.defineProperty(audio, 'duration', { configurable: true, value: 100 });
  Object.defineProperty(audio, 'paused', { configurable: true, value: false });
  act(() => { audio.dispatchEvent(new Event('loadedmetadata')); });
  const at = (seconds) => {
    audio.currentTime = seconds;
    act(() => { audio.dispatchEvent(new Event('timeupdate')); vi.advanceTimersByTime(300); });
    return container.querySelector('.current-time');
  };
  return { at, audio, container };
}

describe('the elapsed time on the seek bar', () => {
  it('stands outside the fill before anything has loaded', () => {
    const { container } = render(<ContentScroller type="talk" title="T" mainMediaUrl="/a.mp3" contentData={{ data: [] }} parseContent={() => null} />);
    expect(container.querySelector('.current-time').classList).toContain('outside');
  });

  it('stays outside until the fill can hold it, then goes inside', () => {
    const { at } = open();
    expect(at(0).classList).toContain('outside');
    expect(at(5.9).classList).toContain('outside');
    expect(at(6).classList).not.toContain('outside');
    expect(at(50).classList).not.toContain('outside');
  });

  it('goes outside again after a seek back to the start', () => {
    const { at } = open();
    at(50);
    expect(at(1).classList).toContain('outside');
  });

  it('follows a seek made while paused', () => {
    const { audio, container } = open();
    Object.defineProperty(audio, 'paused', { configurable: true, value: true });
    audio.currentTime = 50;
    act(() => { audio.dispatchEvent(new Event('seeked')); });
    expect(container.querySelector('.current-time').textContent).toBe('00:50');
    expect(container.querySelector('.current-time').classList).not.toContain('outside');
  });
});
