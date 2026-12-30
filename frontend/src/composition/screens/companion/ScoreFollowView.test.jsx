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
    expect(screen.getByText('Next: Step three')).toBeTruthy();
    expect(screen.queryAllByTestId('companion-page')).toHaveLength(0);
  });
  it('shows the cover, and where in the whole piece the bars are', () => {
    const never = () => new Promise(() => {});
    const { rerender, container } = render(<ScoreFollowView progress={{ ...progress, current: 11, to: 15, total: 50 }} picture="/art/tune.jpg" load={never} />);
    expect(screen.getByText('Measures 11–15 of 50')).toBeTruthy();
    const lit = container.querySelector('.companion-score__line span').style;
    expect([lit.left, lit.width]).toEqual(['20%', '10%']);
    expect(container.querySelector('.companion-score__cover').getAttribute('src')).toContain('/art/tune.jpg');
    rerender(<ScoreFollowView progress={progress} load={never} />);
    expect(container.querySelector('.companion-score__place, .companion-score__cover')).toBeNull();
  });
  it('lights nothing when the other screen has the whole piece, and the bar being played when it is told', async () => {
    const load = async () => '<score-partwise/>';
    const { rerender, container } = render(<ScoreFollowView progress={{ ...progress, current: 1, to: 4, total: 4 }} load={load} />);
    await settle();
    expect(container.querySelectorAll('.companion-score__here, .companion-score__line')).toHaveLength(0);
    expect(screen.getByText('All 4 measures')).toBeTruthy();
    rerender(<ScoreFollowView progress={{ ...progress, current: 3, to: undefined, total: 4 }} load={load} />);
    expect(container.querySelectorAll('.companion-score__here')).toHaveLength(1);
    expect(screen.getByText('Measure 3 of 4')).toBeTruthy();
  });
  it('shares no style with another page beside a screen: both sheets are on the page at once', async () => {
    const { readFileSync } = await import('node:fs');
    const blocks = path => new Set([...readFileSync(path, 'utf8').matchAll(/^\.([\w-]+)/gm)].map(([, name]) => name));
    const other = blocks('__capabilities/screen-host/browser/companion/ScreenCompanion.scss');
    const own = blocks('frontend/src/composition/screens/companion/Companion.scss');
    expect(own.has('companion-score')).toBe(true);
    expect([...own].filter(name => other.has(name))).toEqual([]);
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
