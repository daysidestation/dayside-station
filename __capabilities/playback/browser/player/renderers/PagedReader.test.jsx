import React from 'react';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getActionBus, resetActionBus } from '../../../../../frontend/src/lib/input/ActionBus.js';
import { deliverPress } from '../../../../screen-host/browser/input.mjs';
import { DaysideAPI } from '../../../../../frontend/src/lib/api.mjs';
import PagedReader from './PagedReader.jsx';

let box = { width: 1080, height: 1920 };
vi.mock('./paged/useBoxSize.js', () => ({ useBoxSize: () => [() => {}, box, null] }));
vi.mock('../useReadingActivity.js', () => ({ useReadingActivity: vi.fn() }));
vi.mock('../../../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: vi.fn().mockResolvedValue({}) }));

const manifest = (n = 6) => ({
  title: 'August 2010', totalPages: n, readingDirection: 'ltr', credits: [],
  pages: Array.from({ length: n }, (_, i) => ({
    index: i + 1, url: `/api/v1/proxy/komga/page/book/${i + 1}`, width: 3200, height: 4810,
    label: `Page ${i + 1}`, description: `Scanned page ${i + 1} of ${n}`,
  })),
});
const shown = () => screen.queryAllByRole('img').map((img) => Number(new URL(img.src, 'http://x').pathname.split('/').pop()));
const data = { manifestUrl: '/api/v1/content/readable/komga:book/manifest', totalPages: 6 };

let handled;
const mount = async (props = {}) => {
  const view = render(<PagedReader contentId="komga:book" initialData={data} {...props} />);
  await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());
  return view;
};
const send = (command, commandId = 'c1') => act(() => { getActionBus().emit('reading:command', { ...command, commandId }); });

beforeEach(() => {
  box = { width: 1080, height: 1920 };
  resetActionBus();
  handled = [];
  getActionBus().subscribe('reading:handled', (answer) => handled.push(answer));
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => manifest() })));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('PagedReader: reading commands from the screen receiver', () => {
  it('turns to the next pages, goes to a page and zooms, and answers each command', async () => {
    await mount();
    send({ action: 'turn', to: 'next' }, 'c1');
    expect(shown()).toEqual([2]);
    send({ action: 'goTo', page: 5 }, 'c2');
    expect(shown()).toEqual([5]);
    send({ action: 'zoom', to: 'in' }, 'c3');
    expect(screen.getByTestId('document-reader-spread').style.transform).toContain('scale(1.5)');
    expect(handled).toEqual([{ commandId: 'c1', ok: true }, { commandId: 'c2', ok: true }, { commandId: 'c3', ok: true }]);
  });

  it('turns the page on a pan right at the right edge', async () => {
    await mount({ page: 3 });
    send({ action: 'pan', direction: 'right' });
    expect(shown()).toEqual([4]);
    expect(handled).toEqual([{ commandId: 'c1', ok: true }]);
  });

  it('keeps the place under the id the item has, not the older one it was opened by', async () => {
    await mount({ contentId: 'komga:series:old', initialData: { ...data, id: 'komga:book' } });
    send({ action: 'goTo', page: 4 });
    cleanup();
    expect(DaysideAPI).toHaveBeenLastCalledWith('api/v1/content/progress/komga/book', { seconds: 4, duration: 6 });
  });

  it('says so when the document did not take the command', async () => {
    await mount({ page: 6 });
    send({ action: 'turn', to: 'next' });
    expect(shown()).toEqual([6]);
    expect(handled).toEqual([{ commandId: 'c1', ok: false }]);
  });

  it('closes through the close it was given', async () => {
    const clear = vi.fn();
    await mount({ clear });
    send({ action: 'close' });
    expect(clear).toHaveBeenCalledTimes(1);
    expect(handled).toEqual([{ commandId: 'c1', ok: true }]);
  });

  it('listens only while a document is open', async () => {
    expect(getActionBus().hasSubscribers('reading:command')).toBe(false);
    const { unmount } = await mount();
    expect(getActionBus().hasSubscribers('reading:command')).toBe(true);
    unmount();
    expect(getActionBus().hasSubscribers('reading:command')).toBe(false);
    render(<PagedReader contentId="komga:book" initialData={{}} />);
    expect(getActionBus().hasSubscribers('reading:command')).toBe(false);
  });

  it('turns the page on a remote press, delivered the way the receiver delivers one', async () => {
    await mount();
    let went;
    act(() => { went = deliverPress(getActionBus(), { action: 'navigate', payload: { direction: 'right' } }, { __remoteSynthetic: true }); });
    expect(went).toBe('keydown');
    expect(shown()).toEqual([2]);
    act(() => { deliverPress(getActionBus(), { action: 'navigate', payload: { direction: 'left' } }, { __remoteSynthetic: true }); });
    expect(shown()).toEqual([1]);
  });
});

describe('PagedReader: the place it publishes', () => {
  it('gives the Player its place, and a new one after a turn', async () => {
    let access = {};
    const onRegisterMediaAccess = vi.fn((next) => { access = next; });
    box = { width: 1920, height: 1080 };
    const { unmount } = await mount({ onRegisterMediaAccess, page: 2, range: [2, 5] });
    const place = access.getReading();
    expect(place).toEqual({ page: 2, pages: [2, 3], pageCount: 6, range: [2, 5], zoom: 1, fit: 'page', layout: 'double' });
    send({ action: 'turn', to: 'next' });
    expect(access.getReading()).toMatchObject({ page: 4, pages: [4, 5] });
    send({ action: 'layout', to: 'single' }, 'c2');
    expect(access.getReading()).toMatchObject({ page: 4, pages: [4], layout: 'single' });
    unmount();
    expect(onRegisterMediaAccess).toHaveBeenLastCalledWith({});
  });

  it('gives the Player its way out: closed by a Stop as by its own Close', async () => {
    let access = {};
    const clear = vi.fn();
    await mount({ onRegisterMediaAccess: (next) => { access = next; }, clear });
    let closed;
    act(() => { closed = access.closeDocument(); });
    expect(closed).toBe(true);
    expect(clear).toHaveBeenCalledTimes(1);
  });
});
