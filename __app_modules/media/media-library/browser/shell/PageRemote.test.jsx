import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { beforeEach, expect, it, vi } from 'vitest';
import { DaysideAPI } from '@/lib/api.mjs';
import { FleetContext } from '../fleet/FleetProvider.jsx';
import { READ_WAIT_MS } from '../fleet/useConnection.js';
import { PeekContext } from '../peek/PeekContext.js';
import PageRemote from './PageRemote.jsx';

vi.mock('@/lib/api.mjs', async (original) => ({ ...await original(), DaysideAPI: vi.fn() }));

const page = (index) => ({ index, url: `/api/v1/proxy/komga/page/a/${index}`, width: 900, height: 1200, label: `Page ${index}`, description: `Page ${index}` });
const manifest = { title: 'Bees', totalPages: 5, readingDirection: 'ltr', contents: [{ title: 'Dances', page: 4 }], pages: [1, 2, 3, 4, 5].map(page) };
let reading;
const transport = { play: vi.fn(async () => {}), pause: vi.fn(async () => {}) };
function mount(item, { queue, words, stale, state = 'paused', hotkeys } = {}) {
  const snapshot = { state, currentItem: item, queue: queue ?? { items: [{ ...item, page: 1 }], currentIndex: 0 } };
  const controller = { reading, transport, subscribe: () => () => {}, getSnapshot: () => snapshot };
  const registry = { byId: new Map(words ? [['fleet:tv', { capabilities: { reading: words } }]] : []) };
  return render(<MantineProvider><FleetContext.Provider value={{ registry }}><PeekContext.Provider value={{ getController: () => controller }}>
    <PageRemote deviceId="tv" name="Study" title={item.title} stale={stale} hotkeys={hotkeys} otherwise={<p>Play and stop</p>}><button>Elsewhere</button></PageRemote>
  </PeekContext.Provider></FleetContext.Provider></MantineProvider>);
}
const press = (name) => fireEvent.click(screen.getByRole('button', { name }));
const book = { contentId: 'komga:a', format: 'readable_paged', title: 'Bees' };
const photo = { contentId: 'immich:b', format: 'image', title: 'Lake' };

beforeEach(() => {
  localStorage.clear();
  reading = Object.fromEntries(['turn', 'goTo', 'view', 'close'].map((name) => [name, vi.fn(async () => {})]));
  DaysideAPI.mockReset().mockResolvedValue(manifest);
});

it('turns, jumps and closes, and names the article that is open', async () => {
  mount(book);
  await screen.findByText('1 of 5');
  expect(screen.getByRole('button', { name: 'Previous page' }).disabled).toBe(true);
  press('Next page');
  await screen.findByText('2–3 of 5');
  expect(reading.goTo).toHaveBeenLastCalledWith(2);
  press('Pages 4 and 5');
  await screen.findByText('Dances');
  await waitFor(() => expect(reading.goTo).toHaveBeenLastCalledWith(4));
  expect(screen.getByRole('button', { name: 'Next page' }).disabled).toBe(true);
  press('Close on Study');
  expect(reading.close).toHaveBeenCalled();
});

it('fits the width, steps the zoom and goes back to the whole page, from the keys as well', async () => {
  mount(book);
  await screen.findByText('1 of 5');
  press('Fit to width');
  await waitFor(() => expect(reading.view).toHaveBeenLastCalledWith({ page: 1, zoom: expect.closeTo(2.37), x: 0.5, y: expect.closeTo(0.211) }));
  expect(screen.getByTestId('page-frame').style.width).toBe('100%');
  fireEvent.keyDown(screen.getByRole('button', { name: 'Zoom in' }), { key: '+' });
  await waitFor(() => expect(reading.view).toHaveBeenLastCalledWith(expect.objectContaining({ zoom: 3 })));
  press('Whole page');
  await waitFor(() => expect(reading.view).toHaveBeenLastCalledWith({ page: 1, zoom: 1, x: 0.5, y: 0.5 }));
  expect(screen.queryByTestId('page-frame')).toBeNull();
});

it('has no page to turn for one photo, and turns several on the screen', async () => {
  DaysideAPI.mockResolvedValue({ imageUrl: '/api/v1/proxy/immich/b', metadata: { width: 1500, height: 1000 } });
  const one = mount(photo);
  await screen.findByRole('button', { name: 'Whole photo' });
  expect(screen.queryByRole('button', { name: /photo$|photo before/ , hidden: false })?.getAttribute('aria-label')).toBe('Whole photo');
  one.unmount();
  mount(photo, { queue: { items: [photo, photo, photo], currentIndex: 1 } });
  await screen.findByText('2 of 3');
  await act(async () => press('Photo before'));
  expect(reading.turn).toHaveBeenCalledWith('prev');
});

it('says what went wrong under the title, and keeps the way to another screen', async () => {
  reading.goTo.mockRejectedValue(new Error('no'));
  mount(book);
  await screen.findByText('1 of 5');
  expect(screen.getByText('Elsewhere')).toBeTruthy();
  press('Next page');
  await screen.findByText('Study did not follow. Press again.');
  expect(screen.getByText('Elsewhere')).toBeTruthy();
  expect(screen.getByText('1 of 5')).toBeTruthy();
});

it('leaves the other controls to a screen that takes no exact view, and to pages that cannot be shown', async () => {
  const old = mount(book, { words: ['turn', 'zoom'] });
  expect(screen.getByText('Play and stop')).toBeTruthy();
  old.unmount();
  DaysideAPI.mockRejectedValue(new Error('gone'));
  mount(book);
  await screen.findByText('Play and stop');
});

it('pauses a slideshow, and offers that for nothing else', async () => {
  const row = { items: [photo, { ...photo, contentId: 'immich:c' }], currentIndex: 0 };
  DaysideAPI.mockResolvedValue({ imageUrl: '/a.jpg', metadata: { width: 4, height: 3 } });
  const { unmount } = mount(photo, { queue: row, state: 'playing' });
  await screen.findByText('1 of 2');
  press('Pause the slideshow');
  expect(transport.pause).toHaveBeenCalledOnce();
  unmount();
  mount(photo);
  await screen.findByRole('button', { name: 'Whole photo' });
  expect(screen.queryByRole('button', { name: /slideshow/ })).toBeNull();
});

it('takes its keys from the whole page where it is asked to, and leaves scrolling alone', async () => {
  mount(book, { hotkeys: true });
  await screen.findByText('1 of 5');
  expect(fireEvent.keyDown(document.body, { key: 'ArrowDown' })).toBe(true);
  expect(fireEvent.keyDown(document.body, { key: 'PageDown' })).toBe(true);
  expect(reading.goTo).not.toHaveBeenCalled();
  expect(fireEvent.keyDown(document.body, { key: 'ArrowRight' })).toBe(false);
  await waitFor(() => expect(reading.goTo).toHaveBeenCalledExactlyOnceWith(2));
});

it('zooms with the wheel at the pointer, and opens the next page whole', async () => {
  mount(book);
  await screen.findByText('1 of 5');
  const pages = document.querySelector('.page-remote__pages');
  pages.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 100 });
  const wheel = (deltaY) => { const event = new window.Event('wheel', { bubbles: true, cancelable: true }); Object.assign(event, { deltaY, clientX: 50, clientY: 25 }); let kept; act(() => { kept = pages.dispatchEvent(event); }); return kept; };
  // Nothing is further out than the whole page, so that turn of the wheel is the window's.
  expect(wheel(100)).toBe(true);
  for (let n = 0; n < 4; n++) expect(wheel(-100)).toBe(false);
  await waitFor(() => expect(reading.view.mock.lastCall[0].zoom).toBeGreaterThan(3));
  expect(reading.view.mock.lastCall[0].y).toBeLessThan(0.4);
  press('Next page');
  await screen.findByText('2–3 of 5');
  expect(screen.queryByTestId('page-frame')).toBeNull();
  await waitFor(() => expect(reading.view).toHaveBeenLastCalledWith({ page: 2, zoom: 1, x: 0.5, y: 0.5 }));
});

it('pages that never answer leave the ordinary remote', async () => {
  vi.useFakeTimers();
  try {
    DaysideAPI.mockImplementation(() => new Promise(() => {}));
    mount(book);
    expect(screen.getByTestId('pages-loading')).toBeTruthy();
    await act(async () => { vi.advanceTimersByTime(READ_WAIT_MS); });
    await act(async () => {});
    expect(screen.getByText('Play and stop')).toBeTruthy();
    expect(screen.getByText('Couldn’t load the pages')).toBeTruthy();
    // Retry asks again and shows it.
    let answer;
    DaysideAPI.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    press('Retry');
    expect(screen.getByTestId('pages-loading')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    // Pages that come after the time is up still take their place.
    await act(async () => { vi.advanceTimersByTime(READ_WAIT_MS); });
    await act(async () => {});
    expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
    await act(async () => { answer(manifest); });
    expect(screen.getByText('1 of 5')).toBeTruthy();
  } finally { vi.useRealTimers(); }
});

it('something with no pages to show has the ordinary remote and no Retry', async () => {
  DaysideAPI.mockResolvedValue({});
  mount(photo);
  await screen.findByText('Play and stop');
  expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
});

it.each([[401, 'Sign in to see the pages', 'Sign in'], [403, 'This account can’t see the pages', null]])('pages refused with %i leave the ordinary remote and say why, without Retry', async (status, words, action) => {
  DaysideAPI.mockRejectedValue(Object.assign(new Error('refused'), { status }));
  mount(book);
  expect(await screen.findByRole('alert')).toHaveTextContent(words + (action ?? ''));
  expect(screen.getByText('Play and stop')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
});
