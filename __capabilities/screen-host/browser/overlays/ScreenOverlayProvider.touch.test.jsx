import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act, fireEvent } from '@testing-library/react';
import { ScreenOverlayProvider, useScreenOverlay, CHROME_IDLE_MS } from './ScreenOverlayProvider.jsx';
import { useHasMenuNavigationContext, useMenuNavigationContext } from "../navigation/useMenuNavigationContext.js";
import { getActionBus } from '../input/ActionBus.js';
import { holdOwnControls } from '../../../../frontend/src/lib/ui/ownControls.js';

// The provider emits `screen:overlay-mounted` on the real bus; mock it so the
// surface-tap tests can assert on emissions without side effects.
vi.mock('../input/ActionBus.js', () => {
  const emit = vi.fn();
  return { getActionBus: () => ({ emit }) };
});

// The provider is used both standalone (tests) and nested inside a real
// MenuNavigationProvider (ScreenRenderer.jsx). Mock the nav context module so
// each test can control whether nav context exists and what it reports,
// without needing a real MenuNavigationProvider ancestor.
vi.mock("../navigation/useMenuNavigationContext.js", () => ({
  useHasMenuNavigationContext: vi.fn(() => false),
  useMenuNavigationContext: vi.fn(() => ({ currentContent: null })),
  useOptionalMenuNavigationContext: () => null,
}));

function Dummy() { return <div data-testid="dummy">content</div>; }

// Exposes showOverlay to the test without needing a real screen.
let api;
function Harness() {
  api = useScreenOverlay();
  return null;
}

function renderWith(inputType) {
  return render(
    <ScreenOverlayProvider inputType={inputType}>
      <Harness />
    </ScreenOverlayProvider>
  );
}

describe('ScreenOverlayProvider touch chrome', () => {
  beforeEach(() => {
    // Default: no nav context present (matches standalone-provider tests).
    vi.mocked(useHasMenuNavigationContext).mockReturnValue(false);
    vi.mocked(useMenuNavigationContext).mockReturnValue({ currentContent: null });
  });

  it('renders no chrome and no touch shell when input is not touch', () => {
    const { container } = renderWith('remote');
    act(() => { api.showOverlay(Dummy, {}, { chrome: 'media' }); });
    expect(screen.getByTestId('dummy')).toBeInTheDocument();
    expect(screen.queryByTestId('touch-chrome-back')).toBeNull();
    expect(container.querySelector('.screen-overlay--touch-shell')).toBeNull();
  });

  it('renders Back-only chrome by default on a touch screen', () => {
    renderWith('touch');
    act(() => { api.showOverlay(Dummy, {}); });
    expect(screen.getByTestId('touch-chrome-back')).toBeInTheDocument();
    expect(screen.queryByTestId('touch-chrome-playpause')).toBeNull();
  });

  it('renders media chrome when the overlay declares it', () => {
    renderWith('touch');
    act(() => { api.showOverlay(Dummy, {}, { chrome: 'media' }); });
    expect(screen.getByTestId('touch-chrome-playpause')).toBeInTheDocument();
  });

  // The lane is CONTENT-only: with nothing over the screen's own layout there
  // is nothing to get back OUT of, and the layout (the Portal's School app)
  // owns its own header and back-navigation. Drawing the lane there only cost
  // 80px of an 800px panel and letterboxed 16:9 video.
  it('draws no rail over content that has its own way out, and leaves its taps alone', () => {
    const { container } = renderWith('touch');
    act(() => { api.showOverlay(Dummy, {}, { chrome: 'media' }); });
    let release;
    act(() => { release = holdOwnControls(); });
    expect(screen.queryByTestId('touch-chrome')).toBeNull();
    getActionBus().emit.mockClear();
    fireEvent.click(screen.getByTestId('dummy'));
    expect(getActionBus().emit).not.toHaveBeenCalled();
    expect(container.querySelector('.screen-overlay--touch-shell')).not.toBeNull();
    act(() => { release(); });
    expect(screen.getByTestId('touch-chrome-back')).toBeInTheDocument();
  });

  it('draws no lane on a touch screen with no overlay and no nav content', () => {
    const { container } = renderWith('touch');
    expect(screen.queryByTestId('touch-chrome-back')).toBeNull();
    // The shell itself still wraps the screen — only the lane is absent.
    expect(container.querySelector('.screen-overlay--touch-content')).toBeInTheDocument();
  });

  it('draws the lane again as soon as an overlay covers the layout', () => {
    renderWith('touch');
    act(() => { api.showOverlay(Dummy, {}); });
    expect(screen.getByTestId('touch-chrome-back')).toBeInTheDocument();
    act(() => { api.dismissOverlay('fullscreen'); });
    expect(screen.queryByTestId('touch-chrome-back')).toBeNull();
  });

  // Regression case this task exists to fix: MenuStack pushes the Player onto
  // the MenuNavigation nav stack directly (MenuStack.jsx:126), not via
  // showOverlay, so there is no fullscreen record at all. The lane must still
  // detect "media" mode from currentContent.
  it('nav-stack currentContent of type player yields media mode with no fullscreen overlay', () => {
    vi.mocked(useHasMenuNavigationContext).mockReturnValue(true);
    vi.mocked(useMenuNavigationContext).mockReturnValue({ currentContent: { type: 'player', props: {} } });
    renderWith('touch');
    expect(screen.getByTestId('touch-chrome-playpause')).toBeInTheDocument();
  });

  it('nav-stack currentContent of type menu yields back mode (no transport)', () => {
    vi.mocked(useHasMenuNavigationContext).mockReturnValue(true);
    vi.mocked(useMenuNavigationContext).mockReturnValue({ currentContent: { type: 'menu', props: {} } });
    renderWith('touch');
    expect(screen.getByTestId('touch-chrome-back')).toBeInTheDocument();
    expect(screen.queryByTestId('touch-chrome-playpause')).toBeNull();
  });
});

// The whole content surface doubles as a play/pause target on touch screens,
// so a user watching something can tap anywhere rather than hunting for the
// 60px disc. Arming it is mode-gated for a correctness reason, not comfort.
describe('ScreenOverlayProvider touch surface play/pause', () => {
  beforeEach(() => {
    vi.mocked(useHasMenuNavigationContext).mockReturnValue(false);
    vi.mocked(useMenuNavigationContext).mockReturnValue({ currentContent: null });
    getActionBus().emit.mockClear();
  });

  it('emits a play/pause toggle when the surface is tapped in media mode', () => {
    const { container } = renderWith('touch');
    act(() => { api.showOverlay(Dummy, {}, { chrome: 'media' }); });

    fireEvent.click(container.querySelector('.screen-overlay--touch-content'));

    expect(getActionBus().emit).toHaveBeenCalledWith('media:playback', { command: 'toggle' });
  });

  it('stays disarmed while browsing, so a stray tap cannot activate a menu item', () => {
    // toggle becomes a synthetic Enter downstream; on a menu Enter launches the
    // highlighted item. Browsing must never arm the surface.
    const { container } = renderWith('touch');

    fireEvent.click(container.querySelector('.screen-overlay--touch-content'));

    expect(getActionBus().emit).not.toHaveBeenCalledWith('media:playback', { command: 'toggle' });
  });

  it('stays disarmed for nav-stack browse content', () => {
    vi.mocked(useHasMenuNavigationContext).mockReturnValue(true);
    vi.mocked(useMenuNavigationContext).mockReturnValue({ currentContent: { type: 'menu' } });
    const { container } = renderWith('touch');

    fireEvent.click(container.querySelector('.screen-overlay--touch-content'));

    expect(getActionBus().emit).not.toHaveBeenCalledWith('media:playback', { command: 'toggle' });
  });

  it('arms for a nav-stack player even with no fullscreen overlay', () => {
    vi.mocked(useHasMenuNavigationContext).mockReturnValue(true);
    vi.mocked(useMenuNavigationContext).mockReturnValue({ currentContent: { type: 'player' } });
    const { container } = renderWith('touch');

    fireEvent.click(container.querySelector('.screen-overlay--touch-content'));

    expect(getActionBus().emit).toHaveBeenCalledWith('media:playback', { command: 'toggle' });
  });

  it('ignores taps that land on a control, so seeking does not also toggle', () => {
    function WithControls() {
      return (
        <div>
          <div className="seek-bar" data-testid="seek" />
          <button data-testid="inner-btn">go</button>
          <span data-testid="plain">plain</span>
        </div>
      );
    }
    render(
      <ScreenOverlayProvider inputType="touch">
        <Harness />
        <WithControls />
      </ScreenOverlayProvider>
    );
    act(() => { api.showOverlay(Dummy, {}, { chrome: 'media' }); });

    fireEvent.click(screen.getByTestId('seek'));
    expect(getActionBus().emit).not.toHaveBeenCalledWith('media:playback', { command: 'toggle' });

    fireEvent.click(screen.getByTestId('inner-btn'));
    expect(getActionBus().emit).not.toHaveBeenCalledWith('media:playback', { command: 'toggle' });

    // A non-interactive descendant still toggles — that is the whole point.
    fireEvent.click(screen.getByTestId('plain'));
    expect(getActionBus().emit).toHaveBeenCalledWith('media:playback', { command: 'toggle' });
  });

  it('never arms on a non-touch screen', () => {
    const { container } = renderWith('remote');
    act(() => { api.showOverlay(Dummy, {}, { chrome: 'media' }); });

    expect(container.querySelector('.screen-overlay--touch-content')).toBeNull();
    expect(getActionBus().emit).not.toHaveBeenCalledWith('media:playback', { command: 'toggle' });
  });
});

// Media mode lays the rail over the picture and gets it out of the way while
// something plays: standard video-player behaviour, so a fireplace or a film is
// not framed by controls nobody is touching.
describe('ScreenOverlayProvider media rail auto-hide', () => {
  function VideoContent() { return <video data-testid="vid" />; }

  function setPaused(video, paused) {
    Object.defineProperty(video, 'paused', { configurable: true, get: () => paused });
    fireEvent(video, new Event(paused ? 'pause' : 'play'));
  }

  function renderMedia() {
    const utils = render(
      <ScreenOverlayProvider inputType="touch">
        <Harness />
      </ScreenOverlayProvider>
    );
    act(() => { api.showOverlay(VideoContent, {}, { chrome: 'media' }); });
    return utils;
  }

  const rail = () => screen.getByTestId('touch-chrome');
  const isHidden = () => rail().classList.contains('touch-chrome--hidden');

  beforeEach(() => {
    vi.useFakeTimers();
    vi.mocked(useHasMenuNavigationContext).mockReturnValue(false);
    vi.mocked(useMenuNavigationContext).mockReturnValue({ currentContent: null });
    getActionBus().emit.mockClear();
  });
  afterEach(() => { vi.useRealTimers(); });

  it('overlays the content instead of reserving a lane under it', () => {
    const { container } = renderMedia();
    expect(rail().classList.contains('touch-chrome--overlay')).toBe(true);
    expect(container.querySelector('.screen-overlay--touch-shell-overlay')).toBeInTheDocument();
  });

  it('keeps the rail in flow while browsing', () => {
    renderWith('touch');
    act(() => { api.showOverlay(Dummy, {}); });
    expect(rail().classList.contains('touch-chrome--overlay')).toBe(false);
  });

  it('fades out after the idle delay while playing', () => {
    renderMedia();
    act(() => { setPaused(screen.getByTestId('vid'), false); });
    expect(isHidden()).toBe(false);
    act(() => { vi.advanceTimersByTime(CHROME_IDLE_MS - 1); });
    expect(isHidden()).toBe(false);
    act(() => { vi.advanceTimersByTime(1); });
    expect(isHidden()).toBe(true);
    expect(rail()).toHaveAttribute('aria-hidden', 'true');
  });

  it('stays up while paused, and comes back when playback pauses', () => {
    renderMedia();
    act(() => { vi.advanceTimersByTime(CHROME_IDLE_MS * 3); });
    expect(isHidden()).toBe(false);

    const vid = screen.getByTestId('vid');
    act(() => { setPaused(vid, false); });
    act(() => { vi.advanceTimersByTime(CHROME_IDLE_MS); });
    expect(isHidden()).toBe(true);

    act(() => { setPaused(vid, true); });
    expect(isHidden()).toBe(false);
    act(() => { vi.advanceTimersByTime(CHROME_IDLE_MS * 3); });
    expect(isHidden()).toBe(false);
  });

  it('a tap while hidden only reveals the rail; the next tap toggles', () => {
    const { container } = renderMedia();
    act(() => { setPaused(screen.getByTestId('vid'), false); });
    act(() => { vi.advanceTimersByTime(CHROME_IDLE_MS); });
    expect(isHidden()).toBe(true);

    const surface = container.querySelector('.screen-overlay--touch-content');
    fireEvent.pointerDown(surface);
    fireEvent.click(surface);
    expect(isHidden()).toBe(false);
    expect(getActionBus().emit).not.toHaveBeenCalledWith('media:playback', { command: 'toggle' });

    fireEvent.pointerDown(surface);
    fireEvent.click(surface);
    expect(getActionBus().emit).toHaveBeenCalledWith('media:playback', { command: 'toggle' });
  });

  it('a touch on a control restarts the idle countdown', () => {
    renderMedia();
    act(() => { setPaused(screen.getByTestId('vid'), false); });
    act(() => { vi.advanceTimersByTime(CHROME_IDLE_MS - 500); });
    fireEvent.pointerDown(screen.getByTestId('touch-chrome-fwd'));
    fireEvent.click(screen.getByTestId('touch-chrome-fwd'));
    act(() => { vi.advanceTimersByTime(CHROME_IDLE_MS - 500); });
    expect(isHidden()).toBe(false);
    act(() => { vi.advanceTimersByTime(500); });
    expect(isHidden()).toBe(true);
    expect(getActionBus().emit).toHaveBeenCalledWith('media:playback', { command: 'fwd' });
  });

  it('never hides the browse lane', () => {
    renderWith('touch');
    act(() => { api.showOverlay(Dummy, {}); });
    act(() => { vi.advanceTimersByTime(CHROME_IDLE_MS * 5); });
    expect(isHidden()).toBe(false);
  });
});
