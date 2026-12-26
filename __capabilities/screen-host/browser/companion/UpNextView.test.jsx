// @vitest-environment dayside-dom
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UpNextView, clock, positionNow, startsIn, until } from './UpNextView.jsx';

const item = { contentId: 'x:2', queueItemId: 'q2', title: 'Second', duration: 200, thumbnail: '/api/art' };
const on = (more, payload) => ({ id: 'm', state: 'playing', item, payload: { state: 'playing', position: 80, currentItem: item, config: { playbackRate: 1 }, ...payload }, ...more });
const items = ['First', 'Second', 'Third', 'Fourth'].map((title, i) => ({ activityId: 'm', queueItemId: `q${i + 1}`, title, duration: 600 }));

beforeEach(() => { vi.useFakeTimers({ now: 1_000_000 }); });
afterEach(() => { vi.useRealTimers(); });

it('writes times the way a person would', () => {
  expect([clock(5), clock(125), clock(3725), clock(-3)]).toEqual(['0:05', '2:05', '1:02:05', '0:00']);
  expect([until(20), until(120), until(3600), until(5400)]).toEqual(['in a moment', 'in 2 min', 'in 1 h', 'in 1 h 30 min']);
});

it('moves a position on with the clock only while it plays, at its speed, and not past the end', () => {
  expect(positionNow(on(), 1000, 11_000)).toBe(90);
  expect(positionNow(on({}, { config: { playbackRate: 2 } }), 1000, 11_000)).toBe(100);
  expect(positionNow(on({ state: 'paused' }), 1000, 11_000)).toBe(80);
  expect(positionNow(on(), 0, 9_000_000)).toBe(200);
  expect(positionNow(on({}, { position: undefined }), 0, 0)).toBeNull();
});

it('says when a row starts only while every length before it is known', () => {
  expect(startsIn(60, [{ duration: 100 }, { duration: null }, { duration: 5 }])).toEqual([60, 160, null]);
  expect(startsIn(null, [{ duration: 1 }])).toEqual([null]);
});

describe('UpNextView', () => {
  it('shows what is on, its place in the list and what follows', () => {
    render(<UpNextView activity={on()} items={items} readAt={1_000_000} />);
    expect(screen.getByRole('heading').textContent).toBe('Second');
    expect(screen.getByText('2 of 4')).toBeTruthy();
    expect(screen.getByText('2:00 left')).toBeTruthy();
    expect(screen.getAllByRole('listitem').map(row => row.textContent)).toEqual(['in 2 minThird', 'in 12 minFourth']);
  });
  it('stands with nothing but a title, and without artwork that does not load', () => {
    const bare = { title: 'Only', contentId: 'x:9' };
    const { container, rerender } = render(<UpNextView activity={on({ item: bare }, { position: undefined, currentItem: bare })} items={[]} readAt={0} />);
    expect(container.textContent).toBe('Only');
    rerender(<UpNextView activity={on()} items={[]} readAt={0} />);
    fireEvent.error(container.querySelector('img'));
    expect(container.querySelector('img')).toBeNull();
  });
  it('names an activity that plays no item', () => {
    render(<UpNextView activity={{ id: 'a', name: 'x', label: 'Agenda', payload: {} }} items={[]} readAt={0} />);
    expect(screen.getByRole('heading').textContent).toBe('Agenda');
  });
});
