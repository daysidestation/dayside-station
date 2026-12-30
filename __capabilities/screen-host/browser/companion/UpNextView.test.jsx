// @vitest-environment dayside-dom
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UpNextView, differs, startsIn, until } from './UpNextView.jsx';
import cases from '../../../../shared/contracts/device-activity/reader-cases.json';
import { readSnapshot } from '../../../../shared/contracts/device-activity/registry.mjs';
import { readActivity } from './companionView.js';

const item = { contentId: 'x:2', queueItemId: 'q2', title: 'Second', duration: 200, thumbnail: '/api/art' };
const seconds = { key: 'playback', unit: 'seconds', direction: 'up', current: 80, total: 200, advancing: true, rate: 1 };
const on = more => ({ id: 'm', state: 'playing', item, picture: more?.item ? more.item.thumbnail : item.thumbnail, progress: seconds, payload: {}, ...more });
const items = ['First', 'Second', 'Third', 'Fourth'].map((title, i) => ({ activityId: 'm', queueItemId: `q${i + 1}`, title, duration: 600 }));

beforeEach(() => { vi.useFakeTimers({ now: 1_000_000 }); });
afterEach(() => { vi.useRealTimers(); });

it('writes times the way a person would', () => {
  expect([until(20), until(120), until(3600), until(5400)]).toEqual(['in a moment', 'in 2 min', 'in 1 h', 'in 1 h 30 min']);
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
    const { container, rerender } = render(<UpNextView activity={on({ item: bare, progress: null })} items={[]} readAt={0} />);
    expect(container.textContent).toBe('Only');
    rerender(<UpNextView activity={on()} items={[]} readAt={0} />);
    fireEvent.error(container.querySelector('img'));
    expect(container.querySelector('img')).toBeNull();
  });
  const covers = container => [...container.querySelectorAll('.companion-next__cover')].map(cell => cell.querySelector('img')?.getAttribute('src') ?? null);
  const list = (...rows) => ['q1', 'q2', 'q3', 'q4'].map((queueItemId, i) => ({ activityId: 'm', queueItemId, title: `Song ${i + 1}`, duration: 60, ...rows[i] }));
  it('an album: its cover, artist and name once, and only titles in the list', () => {
    const same = { thumbnail: '/api/art', artist: 'Band', album: 'Record' };
    const one = { ...item, ...same };
    const { container } = render(<UpNextView activity={on({ item: one })} items={list(same, same, same, same)} readAt={1_000_000} />);
    expect(container.querySelectorAll('img')).toHaveLength(1);
    expect(screen.getAllByText('Band')).toHaveLength(1);
    expect(screen.getAllByText('Record')).toHaveLength(1);
  });
  it('a mixed list: a cover and an artist on every row, the place kept where a picture is missing or broken', () => {
    const one = { ...item, artist: 'Band' };
    const { container } = render(<UpNextView activity={on({ item: one })}
      items={list({}, {}, { thumbnail: '/api/b', artist: 'Choir' }, { artist: 'Duo' })} readAt={1_000_000} />);
    expect(covers(container)).toEqual([expect.stringContaining('/api/b'), null]);
    expect(screen.getByText('Choir')).toBeTruthy();
    expect(screen.getByText('Duo')).toBeTruthy();
    fireEvent.error(container.querySelector('.companion-next__cover img'));
    expect(covers(container)).toEqual([null, null]);
  });
  it('looks at the list and the item that is on, and never at a field no row has', () => {
    expect(differs('thumbnail', { thumbnail: 'a' }, [{ thumbnail: 'a' }])).toBe(false);
    expect(differs('thumbnail', { thumbnail: 'a' }, [{ thumbnail: 'b' }, { thumbnail: 'b' }])).toBe(true);
    expect(differs('thumbnail', { thumbnail: 'a' }, [{}, {}])).toBe(false);
  });
  it('shows the pages of a document, the part they are in and the part after it', () => {
    const progress = { key: 'page', unit: 'pages', direction: 'up', current: 4, to: 5, total: 50, advancing: false, rate: 0, label: 'Letters home', next: 'The harbour' };
    const { container } = render(<UpNextView activity={{ id: 'r', schema: 'reading.session', version: 1, label: 'Reading', payload: {}, progress }} items={[]} readAt={0} />);
    expect(container.textContent).toBe('ReadingLetters homePages 4–5 of 50Next: The harbour');
    expect(container.querySelector('.companion-next__bar i').style.transform).toBe('scaleX(0.1)');
    expect(container.querySelector('img')).toBeNull();
  });
  it('shows the cover of a document beside its title', () => {
    const { container } = render(<UpNextView activity={{ id: 'r', schema: 'reading.session', version: 1, label: 'Reading', payload: { title: 'A magazine' }, picture: '/api/cover' }} items={[]} readAt={0} />);
    expect(container.querySelector('.companion-next--alone .companion-next__art').getAttribute('src')).toContain('/api/cover');
    expect(screen.getByRole('heading').textContent).toBe('A magazine');
  });
  it('counts what starts next at the speed it plays, and not while it is paused', () => {
    const { rerender } = render(<UpNextView activity={on({ progress: { ...seconds, rate: 2 } })} items={items} readAt={1_000_000} />);
    expect(screen.getAllByRole('listitem')[0].textContent).toBe('in 1 minThird');
    rerender(<UpNextView activity={on({ state: 'paused', progress: { ...seconds, advancing: false } })} items={items} readAt={1_000_000} />);
    expect(screen.getAllByRole('listitem')[0].textContent).toBe('NextThird');
    expect(screen.getByText('Paused')).toBeTruthy();
  });
  it('names an activity that plays no item', () => {
    render(<UpNextView activity={{ id: 'a', name: 'x', label: 'Agenda', payload: {} }} items={[]} readAt={0} />);
    expect(screen.getByRole('heading').textContent).toBe('Agenda');
  });
});

describe('a game for several teams', () => {
  const game = payload => ({ id: 'g', schema: 'game.session', version: 1, name: 'game', label: 'Jeopardy', progress: null,
    payload: { gameId: 'jeopardy', title: 'Jeopardy', phase: 'playing', ...payload } });

  it('shows every score, who leads and whose turn it is', () => {
    render(<UpNextView activity={game({ scores: [400, 1200, -200], turn: 'Team 3' })} items={[]} readAt={1_000_000} />);
    const rows = screen.getAllByRole('listitem');
    expect(rows.map(row => row.textContent)).toEqual(['Team 1400', 'Team 21,200', 'Team 3Playing now-200']);
    expect(rows.map(row => [row.dataset.leads, row.dataset.turn])).toEqual([[undefined, undefined], ['true', undefined], [undefined, 'true']]);
  });

  it('names no leader while all are level, and shows no board for one score', () => {
    const { rerender } = render(<UpNextView activity={game({ scores: [0, 0] })} items={[]} readAt={1_000_000} />);
    expect(screen.getAllByRole('listitem').some(row => row.dataset.leads)).toBe(false);
    rerender(<UpNextView activity={game({ scores: [900] })} items={[]} readAt={1_000_000} />);
    expect(screen.queryByRole('list')).toBeNull();
    expect(screen.getByRole('heading').textContent).toBe('Jeopardy');
  });
});

it('beside a document, shows the pages around the open ones and marks those', () => {
  const nearby = [97, 98, 99, 100].map(page => ({ page, picture: `/api/v1/t/${page}` }));
  render(<UpNextView items={[]} readAt={1_000_000} activity={{ id: 'd', schema: 'reading.session', version: 1, name: 'reading', label: 'Reading',
    payload: { workId: 'b', title: 'August 2010', nearby }, progress: { kind: 'pages', unit: 'pages', current: 98, to: 99, total: 128 } }} />);
  expect(screen.getAllByRole('listitem').map(row => [row.textContent, row.getAttribute('aria-current')]))
    .toEqual([['97', null], ['98', 'page'], ['99', 'page'], ['100', null]]);
});

// The Devices page, the phone and Admin are held to these same cases (viewers.test.mjs, DeviceActivitiesTest.java).
const shared = cases.filter(c => c.says).flatMap(({ name, snapshot, says }) => readSnapshot(snapshot).activities
  .filter(row => says[row.id] && row.schema !== 'media.playback')
  .map(row => [`${name}: ${row.id}`, row, says[row.id]]));
it.each(shared)('says what every other viewer says, %s', (_name, row, { title, line }) => {
  const now = Date.now();
  const { container } = render(<UpNextView activity={readActivity(row)} items={[]} readAt={now} />);
  expect(container.querySelector('h1').textContent).toBe(title);
  // A timed bar writes its two ends apart, `1:20` and `3:40 left`.
  const timed = /^(\d+:\d+) of [\d:]+/.exec(line);
  for (const part of (timed ? line.replace(timed[0], timed[1]) : line).split(' · ').filter(Boolean)) expect(container.textContent).toContain(part);
});
