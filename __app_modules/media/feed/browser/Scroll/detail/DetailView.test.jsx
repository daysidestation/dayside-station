import { MantineProvider } from '@mantine/core';
import { act, fireEvent, render as mount, screen } from '@testing-library/react';
import { beforeAll, describe, expect, test, vi } from 'vitest';
import DetailView from "./DetailView.jsx";

const render = (ui) => mount(ui, { wrapper: MantineProvider });

vi.mock("../../offline/useOfflineEdition.js", () => ({ useOfflineEdition: () => ({ available: true, label: 'Download', disabled: false, toggle: () => {}, said: '' }) }));
vi.mock("./sections/index.jsx", () => ({ renderSection: () => null }));
vi.mock("../../players/FeedPlayback.jsx", () => ({
  FeedVideo: () => null,
  FeedRead: ({ reading, title, original, onRead }) => <>{original && <a href={original.href}>{original.label}</a>}<button onClick={() => onRead('here')}>Read</button><button data-reading={JSON.stringify(reading)} onClick={() => onRead('screen')}>Read {title} on…</button></>,
}));
vi.mock("./DocumentOverlay.jsx", () => ({
  default: ({ reading, title, onClose }) => <div role="dialog" aria-label={title}>
    <output>{JSON.stringify(reading)}</output><button onClick={onClose}>Close reader</button>
  </div>,
}));
vi.mock("../feedLog.js", async (original) => {
  const actual = await original();
  return { ...actual, feedLog: { ...actual.feedLog, interaction: vi.fn() } };
});

const article = {
  id: 'story',
  title: 'Blocked publisher story',
  source: 'News',
  link: 'https://news.example/story',
  state: {},
};

function touch(identifier, x, y) {
  return { identifier, clientX: x, clientY: y };
}

function dispatchTouch(target, type, touches, changedTouches) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'touches', { value: touches });
  Object.defineProperty(event, 'changedTouches', { value: changedTouches });
  act(() => target.dispatchEvent(event));
}

describe('DetailView: reading a page-based document', () => {
  const magazine = {
    id: 'komga:book-abc:119', title: 'Kaziranga', source: 'komga', state: {},
    link: 'https://komga.example/book/book-abc/read?page=119', meta: { bookId: 'book-abc', page: 119 },
  };
  const reading = { contentId: 'komga:book-abc', page: 119, range: [119, 124] };
  const pages = [{ type: 'media', data: { images: [], reading } }];

  test('offers Read, and hands it the browser link', () => {
    render(<DetailView item={magazine} sections={pages} loading={false} onBack={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Read' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open in browser' })).toHaveAttribute('href', magazine.link);
  });

  test('Read opens the document at the article, and closing returns to the article', async () => {
    const { feedLog } = await import('../feedLog.js');
    render(<DetailView item={magazine} sections={pages} loading={false} onBack={vi.fn()} />);
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Read' }));
    expect(screen.getByRole('dialog', { name: 'Kaziranga' }).querySelector('output').textContent).toBe(JSON.stringify(reading));
    expect(feedLog.interaction).toHaveBeenCalledWith('read', { id: magazine.id, source: 'komga', page: 119 });
    fireEvent.click(screen.getByRole('button', { name: 'Close reader' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  test('an item with nothing to read in the reader gets no Read button', () => {
    render(<DetailView item={article} sections={[{ type: 'media', data: { images: [] } }]} loading={false} onBack={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Read' })).toBeNull();
  });

  test('offers to read the same pages on a screen, and only for a document', () => {
    const { rerender } = render(<DetailView item={magazine} sections={pages} loading={false} onBack={vi.fn()} />);
    expect(JSON.parse(screen.getByRole('button', { name: 'Read Kaziranga on…' }).dataset.reading)).toEqual(reading);
    fireEvent.click(screen.getByRole('button', { name: 'Read Kaziranga on…' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    rerender(<DetailView item={magazine} sections={[]} loading={false} onBack={vi.fn()} />);
    expect(screen.queryByRole('button', { name: /on…$/ })).toBeNull();
  });

  test('ignores a reading target that is not a content id with a page', () => {
    for (const bad of [{ contentId: 'https://x.example', page: 1 }, { contentId: 'komga:book', page: 0 }, { contentId: 'komga:book' }, 'komga:book']) {
      const { unmount } = render(<DetailView item={magazine} sections={[{ type: 'media', data: { reading: bad } }]} loading={false} onBack={vi.fn()} />);
      expect(screen.queryByRole('button', { name: 'Read' }), JSON.stringify(bad)).toBeNull();
      unmount();
    }
  });
});

describe('DetailView recovery and navigation', () => {
  beforeAll(() => {
    HTMLElement.prototype.getAnimations = () => [];
    HTMLElement.prototype.animate = () => ({ onfinish: null });
  });
  test('keeps an original-link escape hatch beside the iframe fallback', () => {
    render(<DetailView item={article} sections={[]} loading={false} onBack={vi.fn()} />);
    expect(screen.getByRole('link', { name: 'Open in browser' })).toHaveAttribute('href', article.link);
    expect(screen.getByTitle(article.title)).toHaveAttribute('src', article.link);
    expect(screen.getByText(/publisher blocks the embedded page/i)).toBeInTheDocument();
  });

  test('renders a non-web link as plain text: no anchor, no iframe', () => {
    for (const link of ['javascript:alert(1)', 'data:text/html,<script>1</script>', '/api/v1/admin/ws/restart']) {
      const { unmount, container } = render(<DetailView item={{ ...article, link }} sections={[]} loading={false} onBack={vi.fn()} />);
      expect(screen.queryByRole('link', { name: 'Open in browser' }), link).toBeNull();
      expect(container.querySelector('iframe'), link).toBeNull();
      expect(screen.getByText(link)).toBeInTheDocument();
      unmount();
    }
  });

  test('never frames a link on the app\'s own origin (scripts + same-origin would escape the sandbox)', () => {
    const link = `${window.location.origin}/admin`;
    const { container } = render(<DetailView item={{ ...article, link }} sections={[]} loading={false} onBack={vi.fn()} />);
    expect(container.querySelector('iframe')).toBeNull();
    expect(screen.getByRole('link', { name: 'Open in browser' })).toHaveAttribute('href', link);
  });

  test('checks the paywall-proxied URL, not just the link', () => {
    const item = { ...article, meta: { paywall: true, paywallProxy: 'javascript:alert(1)//' } };
    const { container } = render(<DetailView item={item} sections={[]} loading={false} onBack={vi.fn()} />);
    expect(container.querySelector('iframe')).toBeNull();
    expect(screen.queryByRole('link', { name: 'Open via archive' })).toBeNull();
  });

  test('shows a recoverable reader error and explicit previous/next controls', () => {
    const onRetry = vi.fn();
    const onNext = vi.fn();
    render(<DetailView item={{ ...article, link: null }} sections={[]} loading={false} error="Reader failed." onRetry={onRetry} onBack={vi.fn()} onNext={onNext} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Reader failed.');
    fireEvent.click(screen.getByRole('button', { name: 'Try reader view again' }));
    expect(onRetry).toHaveBeenCalledOnce();
    expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Next' })).toBeEnabled();
  });

  test('announces the pending read and holds the reader error until it settles', () => {
    render(<DetailView item={article} sections={[]} loading error="Reader failed." onRetry={vi.fn()} onBack={vi.fn()} />);
    expect(screen.getByRole('status', { name: 'Loading the article' })).toHaveAttribute('aria-busy', 'true');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.getByRole('button', { name: 'Save' })).toHaveClass('ds-touch--plain');
    fireEvent.click(screen.getByRole('button', { name: 'More' }));
    expect(screen.getByRole('menuitem', { name: 'Create note' }).getAttribute('href')).toMatch(/^\/notes\?new=/);
    expect(screen.getAllByRole('menuitem').map((entry) => entry.textContent)).toEqual(['Create note', 'Download', 'Mark read', 'Archive']);
  });

  test('leaves shifted arrow keys to text selection but keeps plain arrow navigation', () => {
    const matchMedia = vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: true, addEventListener() {}, removeEventListener() {} });
    const onNext = vi.fn();
    const { container } = render(<DetailView item={article} sections={[]} loading={false} onBack={vi.fn()} onNext={onNext} />);
    const detail = container.querySelector('.detail-view');
    const shiftedArrow = new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true, bubbles: true, cancelable: true });

    try {
      act(() => detail.dispatchEvent(shiftedArrow));
      expect(shiftedArrow.defaultPrevented).toBe(false);
      expect(onNext).not.toHaveBeenCalled();

      const plainArrow = new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true });
      act(() => detail.dispatchEvent(plainArrow));
      expect(plainArrow.defaultPrevented).toBe(true);
      expect(onNext).toHaveBeenCalledOnce();
    } finally {
      matchMedia.mockRestore();
    }
  });

  test('only advances for a complete single-finger swipe', () => {
    const matchMedia = vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: true, addEventListener() {}, removeEventListener() {} });
    const onNext = vi.fn();
    const { container } = render(<DetailView item={article} sections={[]} loading={false} onBack={vi.fn()} onNext={onNext} />);
    const header = container.querySelector('.detail-source-bar');
    const firstFinger = touch(1, 300, 100);
    const secondFinger = touch(2, 170, 100);

    try {
      dispatchTouch(header, 'touchstart', [firstFinger], [firstFinger]);
      dispatchTouch(header, 'touchstart', [firstFinger, secondFinger], [secondFinger]);
      dispatchTouch(header, 'touchend', [firstFinger], [secondFinger]);
      dispatchTouch(header, 'touchend', [], [firstFinger]);
      expect(onNext).not.toHaveBeenCalled();

      const canceledFinger = touch(3, 300, 100);
      dispatchTouch(header, 'touchstart', [canceledFinger], [canceledFinger]);
      dispatchTouch(header, 'touchcancel', [], [canceledFinger]);
      dispatchTouch(header, 'touchend', [], [touch(3, 100, 100)]);
      expect(onNext).not.toHaveBeenCalled();

      const swipeFinger = touch(4, 300, 100);
      dispatchTouch(header, 'touchstart', [swipeFinger], [swipeFinger]);
      dispatchTouch(header, 'touchend', [], [touch(4, 100, 100)]);
      expect(onNext).toHaveBeenCalledOnce();
    } finally {
      matchMedia.mockRestore();
    }
  });

  test('starts the shared player even without detail sections', () => {
    const video = { ...article, id: 'youtube:abc', title: 'Video', contentType: 'youtube', meta: { videoId: 'abc' } };
    const onPlay = vi.fn();
    render(<DetailView item={video} onPlay={onPlay} sections={[]} loading={false} onBack={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Play video' }));
    expect(onPlay).toHaveBeenCalledWith(video, 'youtube:abc');
    expect(document.querySelector('iframe')).toBeNull();
  });
});
