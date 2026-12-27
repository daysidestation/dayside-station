// @vitest-environment dayside-dom
import React from 'react';
import { act, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const engraver = vi.hoisted(() => ({ calls: 0 }));
vi.mock('../../../../../__capabilities/music-notation/browser/renderers/osmdRender.js', () => ({
  osmdEngrave: async host => { engraver.calls++; host.innerHTML = '<svg></svg>'; return { osmd: {}, width: 800, height: 400 }; },
  extractMeasureBounds: () => [0, 1, 2, 3].map(i => ({ left: i * 100, right: i * 100 + 100, top: 20, bottom: 90, system: 0 })),
  extractPerStaffGeometry: () => [{ system: 0, staff: 0, top: 20, bottom: 90, left: 0, right: 400 }],
}));
import { ScoreFollowView, scoreFollow } from './ScoreFollowView.jsx';

const progress = { contentId: 'files:/a-small-tune.musicxml', unit: 'items', noun: 'measure', current: 2, to: 3, label: 'Step two', next: 'Step three' };
const settle = () => act(async () => { for (let i = 0; i < 6; i++) await new Promise(resolve => { setTimeout(resolve, 5); }); });
beforeEach(() => {
  engraver.calls = 0;
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(900);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(900);
});

describe('ScoreFollowView', () => {
  it('accepts a score only', () => {
    expect(scoreFollow.accepts(progress)).toBe(true);
    expect(scoreFollow.accepts({ ...progress, contentId: 'x:book/1' })).toBe(false);
    expect(scoreFollow.accepts({ ...progress, noun: undefined })).toBe(false);
  });
  it('shows the strip at once and keeps it alone when the score cannot be read', async () => {
    render(<ScoreFollowView progress={progress} load={() => Promise.reject(new Error('gone'))} />);
    expect(screen.getByText('Step two')).toBeTruthy();
    await settle();
    expect(document.querySelector('.companion-score').dataset.status).toBe('failed');
    expect(screen.getByText('Step three')).toBeTruthy();
    expect(screen.queryAllByTestId('companion-page')).toHaveLength(0);
  });
  it('engraves a document once, however often the place in it moves', async () => {
    const load = vi.fn(async () => '<score-partwise/>');
    const { rerender } = render(<ScoreFollowView progress={progress} load={load} />);
    await settle();
    expect(document.querySelector('.companion-score').dataset.status).toBe('ready');
    for (const current of [1, 3, 4]) rerender(<ScoreFollowView progress={{ ...progress, current, to: 4 }} load={load} />);
    await settle();
    expect(load).toHaveBeenCalledTimes(1);
    expect(engraver.calls).toBe(1);
    rerender(<ScoreFollowView progress={{ ...progress, contentId: 'files:/other.musicxml' }} load={load} />);
    await settle();
    expect(engraver.calls).toBe(2);
  });
});
