import React from 'react';
import { expect, it, vi } from 'vitest';
import { render, fireEvent } from '@testing-library/react';
import { chapterAt, chapterTarget, chapterLabel } from './timeline.js';
import { decodeTimeline } from './useChapters.js';
import { ChapterRail, timeAt } from './ChapterRail.jsx';

const chapters = decodeTimeline({ durationMs: 934996, chapters: [
  { startMs: 0, endMs: 40239, title: '' },
  { startMs: 40239, endMs: 934996, title: 'Review' },
] });

it('derives the current chapter and routes transport in absolute seconds', () => {
  expect(chapterAt(chapters, 40.238)).toBe(0);
  expect(chapterAt(chapters, 40.239)).toBe(1);
  expect(chapterLabel(chapters, 0)).toBe('Chapter 1 of 2');
  expect(chapterTarget(chapters, 0, true)).toBe(40.239);
  expect(chapterTarget(chapters, 45.239, false)).toBe(0);
  expect(chapterTarget(chapters, 108, false)).toBe(40.239);
  expect(chapterTarget(chapters, 108, true)).toBeUndefined();
  expect(decodeTimeline({})).toEqual([]);
});
it('inverts painted geometry even when a short chapter is expanded', () => {
  const bounds = [{ left: 10, right: 210, width: 200 }, { left: 210, right: 260, width: 50 }];
  expect(timeAt(bounds, chapters, 110)).toBeCloseTo(20.1195);
  expect(timeAt(bounds, chapters, 210)).toBe(40.239);
  expect(timeAt(bounds, chapters, 265)).toBe(934.996);
});
it('keeps the chapter clock and exact jumps in the narrow layout', () => {
  const seek = vi.fn();
  const view = render(<ChapterRail chapters={chapters} seconds={108} seek={seek} />);
  expect(view.getByText('1:08 / 14:55')).toBeTruthy();
  fireEvent.click(view.getByText('Chapter 2 of 2 · Review'));
  fireEvent.click(view.getByText('Chapter 1'));
  expect(seek).toHaveBeenCalledWith(0);
});

it('keeps short markers visible and focus independent of playback on a wide screen', () => {
  const width = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1000);
  try {
    const seek = vi.fn();
    const marks = [{ start: 0, end: 1 }, { start: 1, end: 60 }, { start: 60, end: 3600 }];
    const view = render(<ChapterRail chapters={marks} seconds={10} seek={seek} />);
    const buttons = view.container.querySelectorAll('.book-strip button');
    expect(parseFloat(buttons[0].style.width)).toBeGreaterThanOrEqual(3);
    expect(parseFloat(buttons[1].style.width)).toBeGreaterThanOrEqual(17.99);
    fireEvent.keyDown(buttons[1], { key: 'ArrowRight' });
    expect(document.activeElement).toBe(buttons[2]);
    expect(seek).not.toHaveBeenCalled();
    fireEvent.click(buttons[2]);
    expect(seek).toHaveBeenCalledWith(60);
  } finally {
    width.mockRestore();
  }
});
