import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getActionBus, resetActionBus } from '../../../../../frontend/src/lib/input/ActionBus.js';
import { DaysideAPI } from '../../../../../frontend/src/lib/api.mjs';
import { useReadingActivity } from '../useReadingActivity.js';
import FlowReader from './FlowReader.jsx';

const measured = vi.hoisted(() => [() => {}, { width: 390, height: 780 }, null]);
vi.mock('./paged/useBoxSize.js', () => ({ useBoxSize: () => measured }));
vi.mock('../useReadingActivity.js', () => ({ useReadingActivity: vi.fn() }));
vi.mock('../../../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: vi.fn().mockResolvedValue({}) }));
// Two chapters: pages 1–2 over three screens, and pages 3–4 over two.
vi.mock('./flow/epubBook.js', async (original) => ({
  ...(await original()),
  openEpub: async () => ({
    title: 'A Sample Book', rtl: false, fixed: false, pageCount: 4,
    sections: [{ path: 'one', firstPage: 1, pages: 2 }, { path: 'two', firstPage: 3, pages: 2 }],
    contents: [{ title: 'One', page: 1, section: 0, anchor: null }, { title: 'Two', page: 3, section: 1, anchor: null }],
  }),
  createResources: () => ({ release() {} }),
  sectionPage: async (_book, _resources, index) => ({ html: `<p>${index}</p>`, size: null }),
}));
vi.mock('./flow/flowLayout.js', async (original) => ({
  ...(await original()),
  measureSection: (_doc, _geometry, pages) => ({ pages, screenOf: () => 0, ...(globalThis.__chapter === 1 ? { screens: 2, pageScreens: [0, 1] } : { screens: 3, pageScreens: [0, 2] }) }),
}));

const data = { contentUrl: '/api/v1/proxy/abs/items/book/ebook', title: 'A Sample Book', metadata: { fileFormat: 'epub' } };
const said = () => screen.queryAllByRole('status').map((node) => node.textContent).find((text) => /^Page/.test(text));
/** jsdom does not load a `srcdoc` by itself. */
const settle = async (chapter = 0) => {
  globalThis.__chapter = chapter;
  await waitFor(() => expect(document.querySelector('iframe')?.getAttribute('srcdoc')).toBe(`<p>${chapter}</p>`));
  await act(async () => { fireEvent.load(document.querySelector('iframe')); });
  await waitFor(() => expect(said()).toBeTruthy());
};
const mount = (props = {}) => render(<FlowReader contentId="abs:book" initialData={data} {...props} />);
const press = (key) => act(async () => { fireEvent.keyDown(window, { key }); });

beforeEach(() => {
  resetActionBus();
  DaysideAPI.mockClear();
  window.localStorage.clear();
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(8) })));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('an ebook on screen', () => {
  it('turns by screens, on into the next chapter, and says the page', async () => {
    mount();
    await settle();
    expect(said()).toBe('Page 1 of 4');
    await press('ArrowRight');
    expect(said()).toBe('Page 1 of 4');
    await press('ArrowRight');
    expect(said()).toBe('Page 2 of 4');
    await press('ArrowRight');
    await settle(1);
    expect(said()).toBe('Page 3 of 4');
  });

  it('opens where it was left, and saves only once a page is turned', async () => {
    const view = mount({ initialData: { ...data, resume_position: 3 } });
    await settle(1);
    expect(said()).toBe('Page 3 of 4');
    view.unmount();
    expect(DaysideAPI).not.toHaveBeenCalled();
    const again = mount({ initialData: { ...data, resume_position: 3 } });
    await settle(1);
    await press('ArrowRight');
    again.unmount();
    expect(DaysideAPI).toHaveBeenCalledWith('api/v1/content/progress/abs/book', { seconds: 4, duration: 4 });
  });

  it('takes a remote’s commands, and offers no fit', async () => {
    const clear = vi.fn();
    const handled = [];
    getActionBus().subscribe('reading:handled', ({ ok }) => handled.push(ok));
    mount({ clear });
    await settle();
    const send = (command) => act(async () => { getActionBus().emit('reading:command', { ...command, commandId: 'c' }); });
    await send({ action: 'goTo', page: 2 });
    expect(said()).toBe('Page 2 of 4');
    await send({ action: 'zoom', to: 'in' });
    await send({ action: 'fit', to: 'width' });
    await send({ action: 'close' });
    expect(handled).toEqual([true, true, false, true]);
    expect(clear).toHaveBeenCalled();
    const { open } = useReadingActivity.mock.calls.at(-1)[0];
    expect(open.actions).not.toContain('fit');
    expect(open.view.zoom).toBe(1.15);
  });

  it('says why it cannot open one', async () => {
    const view = mount({ initialData: { ...data, metadata: { fileFormat: 'mobi' } } });
    expect(screen.getByRole('status')).toHaveTextContent('This book is a MOBI file, which can’t be opened here yet.');
    view.unmount();
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404 })));
    mount();
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('This book’s file is missing from the library.'));
  });
});
