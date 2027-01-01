import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import DocumentReader from './DocumentReader.jsx';
import { useOwnControls } from '../../../../../../frontend/src/lib/ui/ownControls.js';
import { useReadingActivity } from '../../useReadingActivity.js';

let box = { width: 1080, height: 1920 };
vi.mock('./useBoxSize.js', () => ({ useBoxSize: () => [() => {}, box, null] }));
vi.mock('../../useReadingActivity.js', () => ({ useReadingActivity: vi.fn() }));
vi.mock('../../../../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: vi.fn().mockResolvedValue({}) }));

const manifest = (n = 6, wide = []) => ({
  title: 'August 2010', totalPages: n, readingDirection: 'ltr', credits: [],
  pages: Array.from({ length: n }, (_, i) => ({
    index: i + 1, url: `/api/v1/proxy/komga/page/book/${i + 1}`,
    width: wide.includes(i + 1) ? 4269 : 3200, height: wide.includes(i + 1) ? 3200 : 4810,
    label: `Page ${i + 1}`, description: `Scanned page ${i + 1} of ${n}`,
  })),
});

const serve = (body, ok = true) => vi.stubGlobal('fetch', vi.fn(async () => ({ ok, json: async () => body })));
const shown = () => screen.queryAllByRole('img').map((img) => Number(new URL(img.src, 'http://x').pathname.split('/').pop()));
const mount = async (props = {}) => {
  const view = render(<DocumentReader contentId="komga:book" manifestUrl="/api/v1/content/readable/komga:book/manifest" {...props} />);
  await waitFor(() => expect(screen.queryByRole('status', { name: 'Loading document' })).toBeNull());
  return view;
};
const key = (name) => act(() => { fireEvent.keyDown(window, { key: name }); });

beforeEach(() => { box = { width: 1080, height: 1920 }; serve(manifest()); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('DocumentReader', () => {
  it('shows the first page of a manifest on a tall screen', async () => {
    await mount();
    expect(shown()).toEqual([1]);
    expect(screen.getByRole('status').textContent).toBe('Page 1 of 6');
  });

  it('shows two pages side by side on a wide screen, the cover alone', async () => {
    box = { width: 1920, height: 1080 };
    await mount();
    expect(shown()).toEqual([1]);
    key('ArrowRight');
    expect(shown()).toEqual([2, 3]);
    expect(screen.getByRole('status').textContent).toBe('Pages 2–3 of 6');
  });

  it('asks for a page image at the width it is drawn', async () => {
    await mount();
    const src = new URL(screen.getByRole('img').src, 'http://x');
    expect(Number(src.searchParams.get('w'))).toBeGreaterThanOrEqual(1080);
  });

  it('turns pages with the keyboard and stops at the ends', async () => {
    await mount();
    key('ArrowLeft');
    expect(shown()).toEqual([1]);
    key('ArrowRight'); key('PageDown'); key(' ');
    expect(shown()).toEqual([4]);
    key('PageUp');
    expect(shown()).toEqual([3]);
    key('End');
    expect(shown()).toEqual([6]);
    key('ArrowRight');
    expect(shown()).toEqual([6]);
    key('Home');
    expect(shown()).toEqual([1]);
  });

  it('turns pages with its buttons', async () => {
    await mount();
    expect(screen.getByRole('button', { name: 'Previous page' }).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(shown()).toEqual([2]);
  });

  it('opens at the page it is given, clamped to the book', async () => {
    await mount({ page: 4 });
    expect(shown()).toEqual([4]);
    cleanup();
    await mount({ page: 900 });
    expect(shown()).toEqual([6]);
  });

  it('opens at the start of a range and counts article pages inside it', async () => {
    await mount({ range: [3, 5] });
    expect(shown()).toEqual([3]);
    expect(screen.getByRole('status').textContent).toBe('Article page 1 of 3 · Page 3 of 6');
    key('End'); key('ArrowLeft');
    expect(screen.getByRole('status').textContent).toBe('Article page 3 of 3 · Page 5 of 6');
    key('ArrowRight');
    expect(screen.getByRole('status').textContent).toBe('Page 6 of 6');
  });

  it('zooms with keys and buttons', async () => {
    await mount();
    key('+');
    expect(screen.getByTestId('document-reader-spread').style.transform).toContain('scale(1.5)');
    fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }));
    expect(screen.getByTestId('document-reader-spread').style.transform).toContain('scale(1)');
  });

  it('switches between fitting the page and fitting the width', async () => {
    await mount();
    fireEvent.click(screen.getByRole('button', { name: 'Fit to width' }));
    expect(screen.getByTestId('document-reader-spread').className).toContain('--width');
    fireEvent.click(screen.getByRole('button', { name: 'Fit to page' }));
    expect(screen.getByTestId('document-reader-spread').className).not.toContain('--width');
  });

  it('takes the commands a remote sends', async () => {
    const control = { current: null };
    await mount({ controlRef: control });
    act(() => { control.current({ action: 'goTo', page: 5 }); });
    expect(shown()).toEqual([5]);
    act(() => { control.current({ action: 'turn', to: 'prev' }); });
    expect(shown()).toEqual([4]);
    act(() => { control.current({ action: 'pan', direction: 'right' }); });
    expect(shown()).toEqual([5]);
    act(() => { control.current({ action: 'pan', direction: 'up' }); });
    expect(shown()).toEqual([4]);
    box = { width: 1920, height: 1080 };
    act(() => { control.current({ action: 'layout', to: 'single' }); });
    expect(shown()).toEqual([4]);
  });

  it('closes on the close command', async () => {
    const clear = vi.fn();
    const control = { current: null };
    await mount({ controlRef: control, clear });
    act(() => { control.current({ action: 'close' }); });
    expect(clear).toHaveBeenCalledTimes(1);
  });

  it('reports the place it is at', async () => {
    const onPlace = vi.fn();
    box = { width: 1920, height: 1080 };
    await mount({ onPlace, range: [2, 5] });
    expect(onPlace).toHaveBeenLastCalledWith({ page: 2, pages: [2, 3], pageCount: 6, range: [2, 5], zoom: 1, fit: 'page', layout: 'double' }, false);
  });

  it('swaps left and right for a right-to-left book', async () => {
    serve({ ...manifest(), readingDirection: 'rtl' });
    await mount();
    key('ArrowLeft');
    expect(shown()).toEqual([2]);
  });

  it('says a page is unavailable when its image fails, and keeps its neighbour', async () => {
    box = { width: 1920, height: 1080 };
    await mount({ page: 2 });
    fireEvent.error(screen.getAllByRole('img')[0]);
    expect(shown()).toEqual([3]);
    expect(screen.getByText('Page unavailable')).toBeTruthy();
  });

  it('readies the pages around the one on screen once that one has arrived', async () => {
    await mount({ page: 3 });
    const ready = () => screen.queryAllByTestId('document-reader-ready').map((spread) => Number(new URL(spread.querySelector('img').src, 'http://x').pathname.split('/').pop()));
    expect(ready()).toEqual([]);
    act(() => { fireEvent.load(screen.getByRole('img', { name: /Scanned page 3/ })); });
    expect(ready()).toEqual([4, 5, 6, 2]);
    // The picture that was waiting is the one shown, so nothing is loaded again.
    const waiting = screen.getAllByTestId('document-reader-ready')[0].querySelector('img');
    key('ArrowRight');
    expect(shown()).toContain(4);
    expect(screen.getByTestId('document-reader-spread').querySelector('img')).toBe(waiting);
  });

  it('says which issue and article is open', async () => {
    serve({ ...manifest(), series: 'Example Magazine', cover: '/api/v1/cover', contents: [{ title: 'Tail Power', page: 2 }, { title: 'Kaziranga', page: 4 }] });
    await mount();
    expect(document.querySelector('.document-reader__heading p').textContent).toBe('Example Magazine · August 2010');
    expect(screen.queryByRole('heading')).toBeNull();
    key(']');
    expect(shown()).toEqual([2]);
    expect(screen.getByRole('heading').textContent).toBe('Tail Power');
    key(']'); key('ArrowRight'); key('[');
    expect(shown()).toEqual([4]);
    expect(screen.getByRole('heading').textContent).toBe('Kaziranga');
  });

  it('opens all pages with G, goes to the one chosen, and comes back with Escape', async () => {
    await mount({ page: 2 });
    key('g');
    expect(screen.getByRole('dialog', { name: 'Pages and contents' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Page 5' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(shown()).toEqual([5]);
    key('g');
    act(() => { fireEvent.keyDown(document.activeElement, { key: 'Escape' }); });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(shown()).toEqual([5]);
  });

  it('goes back with Shift+Space, and lists its shortcuts', async () => {
    await mount({ page: 3 });
    act(() => { fireEvent.keyDown(window, { key: ' ', shiftKey: true }); });
    expect(shown()).toEqual([2]);
    key('?');
    expect(screen.getByRole('dialog', { name: 'Shortcuts' })).toBeTruthy();
    act(() => { fireEvent.keyDown(document.body, { key: 'Escape' }); });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('closes on Escape, once, and leaves the key to the screen when it cannot close', async () => {
    const clear = vi.fn();
    const host = vi.fn();
    window.addEventListener('keydown', host);
    await mount({ clear });
    act(() => { fireEvent.keyDown(document.body, { key: 'Escape' }); });
    expect(clear).toHaveBeenCalledTimes(1);
    expect(host).not.toHaveBeenCalled();
    cleanup();
    await mount();
    act(() => { fireEvent.keyDown(document.body, { key: 'Escape' }); });
    expect(host).toHaveBeenCalledTimes(1);
    window.removeEventListener('keydown', host);
  });

  it('is worked from the number pad, and gives way to a pad the screen has programmed', async () => {
    const pad = (key, code) => act(() => { fireEvent.keyDown(document.activeElement, { key, code }); });
    const programmed = vi.fn((event) => { if (event.key === '/' && programmed.on) event.stopImmediatePropagation(); });
    programmed.on = true;
    window.addEventListener('keydown', programmed);
    const clear = vi.fn();
    await mount({ page: 3, clear });
    pad('6', 'Numpad6');
    expect(shown()).toEqual([4]);
    pad('4', 'Numpad4'); pad('4', 'Numpad4');
    expect(shown()).toEqual([2]);
    pad('5', 'Numpad5'); pad('6', 'Numpad6'); pad('5', 'Numpad5');
    expect(shown()).toEqual([3]);
    pad('5', 'Numpad5'); pad('/', 'NumpadDivide');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(clear).not.toHaveBeenCalled();
    pad('/', 'NumpadDivide');
    expect(clear).not.toHaveBeenCalled();
    programmed.on = false;
    pad('/', 'NumpadDivide');
    expect(clear).toHaveBeenCalledTimes(1);
    window.removeEventListener('keydown', programmed);
  });

  it('says the document is unavailable for a manifest that does not validate', async () => {
    serve({ title: 'x', totalPages: 3, pages: [] });
    await mount();
    expect(screen.getByText('Document unavailable')).toBeTruthy();
    expect(shown()).toEqual([]);
  });

  it('ignores keys typed into a field', async () => {
    await mount();
    const input = document.body.appendChild(document.createElement('input'));
    act(() => { fireEvent.keyDown(input, { key: 'ArrowRight' }); });
    expect(shown()).toEqual([1]);
    input.remove();
  });
});

describe('DocumentReader: a place, a pinch and a bad image', () => {
  it('reports no place until its box is measured, and says whether a page was turned', async () => {
    const onPlace = vi.fn();
    box = { width: 0, height: 0 };
    const { rerender } = await mount({ page: 3, onPlace });
    expect(onPlace).not.toHaveBeenCalled();
    box = { width: 1920, height: 1080 };
    rerender(<DocumentReader contentId="komga:book" manifestUrl="/api/v1/content/readable/komga:book/manifest" page={3} onPlace={onPlace} />);
    expect(onPlace.mock.lastCall).toEqual([expect.objectContaining({ page: 2, pages: [2, 3] }), false]);
    key('ArrowRight');
    expect(onPlace.mock.lastCall).toEqual([expect.objectContaining({ pages: [4, 5] }), true]);
  });

  it('keeps the zoom when one finger of a pinch lifts, and does not take the other for a swipe', async () => {
    await mount({ page: 3 });
    const stage = document.querySelector('.document-reader__stage');
    const spread = screen.getByTestId('document-reader-spread');
    const point = (type, pointerId, clientX) => act(() => {
      const event = new MouseEvent(type, { bubbles: true, clientX, clientY: 500 });
      Object.defineProperty(event, 'pointerId', { value: pointerId });
      stage.dispatchEvent(event);
    });
    point('pointerdown', 1, 500); point('pointerdown', 2, 600); point('pointermove', 2, 640);
    expect(spread.style.transform).toContain('scale(1.5)');
    point('pointerup', 2, 640); point('pointermove', 1, 400); point('pointerup', 1, 300);
    expect(spread.style.transform).toContain('scale(1.5)');
    expect(shown()).toEqual([3]);
  });

  it('reports the page and how many there are', async () => {
    await mount({ page: 3 });
    expect(useReadingActivity.mock.lastCall[0]).toMatchObject({ workId: 'komga:book', page: 3, pageCount: 6 });
  });

  it('reports what a remote needs: the title, the open pages, the article and the next, and how it is shown', async () => {
    box = { width: 1920, height: 1080 };
    serve({ ...manifest(), contents: [{ title: 'Wolves', page: 2 }, { title: 'Lost Giants', page: 5 }] });
    await mount({ page: 2 });
    expect(useReadingActivity.mock.lastCall[0].open).toEqual({ nearby: [], title: 'August 2010', to: 3, label: 'Wolves', next: 'Lost Giants',
      view: { zoom: 1, fit: 'page', layout: 'double', x: 0.5, y: 0.5 } });
    key('ArrowRight');
    expect(useReadingActivity.mock.lastCall[0].open).toMatchObject({ to: 5, label: 'Lost Giants', next: undefined });
  });

  it('tries a page again when it is turned back to', async () => {
    await mount();
    fireEvent.error(screen.getByRole('img'));
    expect(screen.getByText('Page unavailable')).toBeTruthy();
    key('ArrowRight'); key('ArrowLeft');
    expect(shown()).toEqual([1]);
  });
});

describe('from across the room', () => {
  const transform = () => screen.getByTestId('document-reader-spread').style.transform;
  beforeEach(() => {
    box = { width: 1920, height: 1080 };
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
  });

  it('steps in from a pair to one page as wide as the screen, at its top, and back out to the pair', async () => {
    await mount({ page: 2 });
    expect(shown()).toEqual([2, 3]);
    key('+');
    expect(shown()).toEqual([2]);
    expect(screen.getByRole('img').style.width).toBe('1920px');
    expect(transform()).toMatch(/^translate\((-?0)px, 9\d\d(\.\d+)?px\) scale\(1\)$/);
    key('-');
    expect(shown()).toEqual([2, 3]);
  });

  it('shows the exact part a remote asks for, stays inside the picture, and never turns a page', async () => {
    const control = { current: null };
    await mount({ page: 2, controlRef: control });
    const view = (more) => act(() => { control.current({ action: 'view', page: 2, zoom: 2, x: 0.5, y: 0.5, ...more }); });
    view();
    expect(shown()).toEqual([2, 3]);
    expect(transform()).toMatch(/^translate\(-?0px, -?0px\) scale\(2\)$/);
    view({ y: 0 });
    expect(transform()).toMatch(/^translate\(-?0px, 540px\) scale\(2\)$/);
    view({ y: 1, zoom: 2.35 });
    expect(transform()).toMatch(/, -729px\) scale\(2\.35\)$/);
    const before = transform();
    let took;
    act(() => { took = control.current({ action: 'view', page: 4, zoom: 3, x: 0.5, y: 0.5 }); });
    expect([took, transform(), shown()]).toEqual([false, before, [2, 3]]);
    key('+');
    expect(transform()).toMatch(/scale\(3\)$/);
    view({ zoom: 1 });
    expect(transform()).toMatch(/^translate\(-?0px, -?0px\) scale\(1\)$/);
  });

  it('reads on with Down alone: foot of the page, then the top of the next, and Up is the reverse', async () => {
    await mount({ page: 2 });
    key('+');
    const top = transform();
    let presses = 0;
    while (shown()[0] === 2 && presses < 12) { key('ArrowDown'); presses += 1; }
    expect(shown()).toEqual([3]);
    expect(presses).toBeGreaterThan(2);
    expect(transform()).toBe(top);
    key('ArrowUp');
    expect(shown()).toEqual([2]);
    expect(transform()).toMatch(/, -9\d\d(\.\d+)?px\)/);
  });

  it('tells a remote that full width is a zoom in, and Fit to page gives the pair back', async () => {
    const onPlace = vi.fn(); const controlRef = { current: null };
    await mount({ page: 2, onPlace, controlRef });
    act(() => { controlRef.current({ action: 'zoom', to: 'in' }); });
    expect(onPlace.mock.lastCall[0]).toMatchObject({ pages: [2], fit: 'width' });
    expect(onPlace.mock.lastCall[0].zoom).toBeGreaterThan(2);
    act(() => { controlRef.current({ action: 'fit', to: 'page' }); });
    expect(onPlace.mock.lastCall[0]).toMatchObject({ pages: [2, 3], zoom: 1, layout: 'double' });
  });

  it('is a household screen run by a computer with a mouse, too', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
    vi.stubGlobal('__DAYSIDE_DEVICE_ID', 'den-tv');
    await mount({ page: 2 });
    key('+');
    expect(shown()).toEqual([2]);
    expect(screen.getByRole('img').style.width).toBe('1920px');
  });

  it('leaves a laptop alone: zooming in keeps the pair', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
    await mount({ page: 2 });
    key('+');
    expect(shown()).toEqual([2, 3]);
    expect(transform()).toContain('scale(1.5)');
  });
});

/** The reader, with what a touch screen would draw over it. */
function Shell({ clear }) {
  const own = useOwnControls();
  return <><DocumentReader contentId="komga:book" manifestUrl="/api/v1/content/manifest/komga/book" clear={clear} />{!own && <p>the bar</p>}</>;
}

describe('what is drawn around the page', () => {
  const root = () => document.querySelector('.document-reader');
  const buttons = () => screen.queryAllByRole('button');
  const touch = (points) => vi.stubGlobal('navigator', { maxTouchPoints: points });

  it('has no buttons on a television, also when its page is scaled up and so measures small', async () => {
    box = { width: 1280, height: 720 };
    vi.stubGlobal('__DAYSIDE_DEVICE_ID', 'den-tv');
    touch(0);
    await mount({ page: 2 });
    expect(buttons()).toEqual([]);
    expect(screen.getByRole('status').textContent).toBe('Pages 2–3 of 6');
    key('+');
    expect(shown()).toEqual([2]);
    expect(screen.getByRole('img').style.width).toBe('1280px');
    // The page fills the screen, so there is no heading either.
    expect(root().className).toContain('document-reader--none');
    expect(document.querySelector('.document-reader__heading')).toBeNull();
  });

  it('keeps its buttons on a small household screen with touch', async () => {
    box = { width: 1280, height: 720 };
    vi.stubGlobal('__DAYSIDE_DEVICE_ID', 'den-tablet');
    touch(5);
    await mount({ page: 2 });
    expect(buttons().map((node) => node.getAttribute('aria-label'))).toContain('Next page');
  });

  it('keeps its buttons on a paired computer that somebody sits at', async () => {
    box = { width: 1440, height: 810 };
    vi.stubGlobal('__DAYSIDE_DEVICE_ID', 'study-mac');
    vi.stubGlobal('__DAYSIDE_NEAR', true);
    touch(0);
    await mount({ page: 2 });
    expect(buttons().map((node) => node.getAttribute('aria-label'))).toContain('Next page');
  });

  it.each([[1280, 800], [800, 1120]])('on a touch panel of %i by %i it shows Close at once and asks for no bar over the page', async (width, height) => {
    box = { width, height };
    vi.stubGlobal('__DAYSIDE_DEVICE_ID', 'den-panel');
    touch(5);
    const clear = vi.fn();
    const view = render(<Shell clear={clear} />);
    await waitFor(() => expect(screen.queryByRole('status', { name: 'Loading document' })).toBeNull());
    expect(screen.queryByText('the bar')).toBeNull();
    expect(root().className).toContain('document-reader--handy');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(clear).toHaveBeenCalledTimes(1);
    view.unmount();
  });

  it('keeps the bar of the screen while a document does not load', async () => {
    serve({}, false);
    touch(5);
    render(<Shell clear={() => {}} />);
    await waitFor(() => expect(screen.queryByRole('status', { name: 'Loading document' })).toBeNull());
    expect(screen.getByText('the bar')).toBeTruthy();
  });

  it('uses the bars beside the page, else the bands above and below, else makes room', async () => {
    for (const [width, height, room, titled] of [[1440, 810, 'side', true], [1200, 810, 'side', false], [1080, 1920, 'band', true], [1090, 810, 'none', false]]) {
      box = { width, height };
      await mount({ page: 2 });
      expect(root().className).toContain(`document-reader--${room}`);
      expect(document.querySelector('.document-reader__heading') !== null).toBe(titled);
      cleanup();
    }
  });

  it('brings the buttons for the pointer and not for a turned page', async () => {
    await mount({ page: 2 });
    key('ArrowRight');
    expect(root().className).toContain('document-reader--awake');
    expect(root().className).not.toContain('document-reader--handy');
    const stage = document.querySelector('.document-reader__stage');
    act(() => { stage.dispatchEvent(Object.assign(new MouseEvent('pointermove', { bubbles: true }), { pointerType: 'mouse', pointerId: 1 })); });
    expect(root().className).toContain('document-reader--handy');
  });
});

describe('PagedReader', () => {
  it('reads a Komga item from its manifest, at the page and range it is opened with', async () => {
    const { default: PagedReader } = await import('../PagedReader.jsx');
    render(<PagedReader contentId="komga:book" initialData={{ manifestUrl: '/api/v1/content/readable/komga:book/manifest', totalPages: 6 }} page={4} range={[4, 5]} />);
    await waitFor(() => expect(shown()).toEqual([4]));
    expect(screen.getByRole('status').textContent).toBe('Article page 1 of 2 · Page 4 of 6');
  });

  it('returns to the saved page when no page is asked for, and to the asked page when one is', async () => {
    const { default: PagedReader } = await import('../PagedReader.jsx');
    const data = { manifestUrl: '/api/v1/content/manifest/komga/book', totalPages: 6, resume_position: 5 };
    render(<PagedReader contentId="komga:book" initialData={data} />);
    await waitFor(() => expect(shown()).toEqual([5]));
    cleanup();
    render(<PagedReader contentId="komga:book" initialData={data} page={2} />);
    await waitFor(() => expect(shown()).toEqual([2]));
  });

  it('keeps the placeholder for an item with no manifest, or one outside this server', async () => {
    const { default: PagedReader } = await import('../PagedReader.jsx');
    render(<PagedReader contentId="komga:book" initialData={{}} />);
    expect(screen.getByText('Paged Reader')).toBeTruthy();
    cleanup();
    render(<PagedReader contentId="komga:book" initialData={{ manifestUrl: 'https://elsewhere.example/manifest' }} />);
    expect(screen.getByText('Paged Reader')).toBeTruthy();
  });
});
