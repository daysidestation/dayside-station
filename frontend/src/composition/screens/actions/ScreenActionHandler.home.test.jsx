import { render, act, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { getActionBus, resetActionBus } from '../../../../../__capabilities/screen-host/browser/input/ActionBus.js';
import { ScreenOverlayProvider, useScreenOverlay } from '../../../../../__capabilities/screen-host/browser/overlays/ScreenOverlayProvider.jsx';
import { MenuNavigationProvider } from '../../../../../__capabilities/screen-host/browser/menu-context.mjs';
import { useMenuNavigationContext } from '../../../../../__capabilities/screen-host/browser/menu-navigation.mjs';
import { ScreenActionHandler } from './ScreenActionHandler.jsx';

const logs = vi.hoisted(() => []);
vi.mock('../../../lib/logging/Logger.js', () => {
  const make = () => {
    const log = (level) => (event, data) => logs.push({ level, event, data });
    const logger = { debug: log('debug'), info: log('info'), warn: log('warn'), error: log('error'), sampled: log('sampled') };
    logger.child = () => logger;
    return logger;
  };
  return { default: () => make(), getLogger: () => make() };
});

vi.mock('../../../../../__app_modules/media/media-library/browser/menu.mjs', () => ({
  default: () => <div data-testid="menu-stack">MenuStack</div>,
}));
vi.mock('../../../../../__capabilities/playback/browser/player/Player.jsx', () => ({
  default: React.forwardRef(function MockPlayer(_props, ref) {
    return <div ref={ref} data-testid="player">Player</div>;
  }),
}));

// A menu stack that unwinds on Back the way MenuStack does: an escape interceptor
// that pops one level per press while the stack is deeper than its root.
let nav;
function FakeMenuStack() {
  nav = useMenuNavigationContext();
  const { registerEscapeInterceptor, unregisterEscapeInterceptor } = useScreenOverlay();
  const { depth, pop } = nav;
  React.useEffect(() => {
    registerEscapeInterceptor(() => { if (depth > 0) { pop(); return true; } return false; });
    return () => unregisterEscapeInterceptor();
  }, [depth, pop, registerEscapeInterceptor, unregisterEscapeInterceptor]);
  return <div data-testid="depth">{depth}</div>;
}

function Screen({ actions }) {
  return (
    <MenuNavigationProvider>
      <ScreenOverlayProvider>
        <FakeMenuStack />
        <ScreenActionHandler actions={actions} />
      </ScreenOverlayProvider>
    </MenuNavigationProvider>
  );
}

const homeLog = () => logs.filter(l => l.event === 'screen.home').map(l => l.data);
const escapes = () => {
  const seen = [];
  getActionBus().subscribe('*', (action, payload) => { if (action === 'escape') seen.push(payload); });
  return seen;
};

describe('ScreenActionHandler: home', () => {
  beforeEach(() => { resetActionBus(); logs.length = 0; nav = null; window.sessionStorage.clear(); });

  it('unwinds a nested menu to its root in one press', async () => {
    const view = render(<Screen />);
    act(() => { nav.push({ type: 'menu', props: {} }); nav.push({ type: 'menu', props: {} }); nav.push({ type: 'menu', props: {} }); });
    expect(view.getByTestId('depth').textContent).toBe('3');
    act(() => { getActionBus().emit('home', {}); });
    await waitFor(() => expect(homeLog()).toEqual([{ levels: 3, stopped: 'root', reason: 'press' }]));
    expect(view.getByTestId('depth').textContent).toBe('0');
  });

  it('closes the player overlay and the menu under it, each as Back does', async () => {
    const view = render(<Screen />);
    act(() => { nav.push({ type: 'menu', props: {} }); });
    act(() => { getActionBus().emit('media:play', { contentId: 'plex:1' }); });
    expect(view.getByTestId('player')).toBeTruthy();
    const sent = escapes();
    act(() => { getActionBus().emit('home', {}); });
    await waitFor(() => expect(homeLog()).toHaveLength(1));
    expect(view.queryByTestId('player')).toBeNull();
    expect(view.getByTestId('depth').textContent).toBe('0');
    expect(homeLog()[0].stopped).toBe('root');
    expect(sent.every(p => p.home === true)).toBe(true);
  });

  it('closes a modal that owns Back, then the overlay beneath it', async () => {
    const view = render(<Screen />);
    act(() => { getActionBus().emit('menu:open', { menuId: 'tv' }); });
    let release = null;
    act(() => { release = getActionBus().capture(['escape'], () => { release(); return true; }); });
    act(() => { getActionBus().emit('home', {}); });
    await waitFor(() => expect(homeLog()).toEqual([{ levels: 2, stopped: 'root', reason: 'press' }]));
    expect(view.queryByTestId('menu-stack')).toBeNull();
  });

  it('is a no-op at the root: no Back is sent', async () => {
    render(<Screen actions={{ escape: [{ when: 'idle', do: 'reload' }] }} />);
    const sent = escapes();
    act(() => { getActionBus().emit('home', {}); });
    await waitFor(() => expect(homeLog()).toEqual([{ levels: 0, stopped: 'root', reason: 'press' }]));
    expect(sent).toEqual([]);
  });

  it('closes what is left by hand when Back changes nothing (an owner blocks it)', async () => {
    const view = render(<Screen />);
    act(() => { getActionBus().emit('menu:open', { menuId: 'tv' }); });
    act(() => { getActionBus().capture(['escape'], () => true); });
    const sent = escapes();
    act(() => { getActionBus().emit('home', {}); });
    await waitFor(() => expect(homeLog()).toEqual([{ levels: 0, stopped: 'unhandled', reason: 'press' }]), { timeout: 2000 });
    expect(sent).toHaveLength(1);
    // Home always ends at the root with no player: the blocked level is closed by hand.
    await waitFor(() => expect(view.queryByTestId('menu-stack')).toBeNull());
    expect(logs.some(l => l.event === 'screen.home.forced' && l.data.stopped === 'unhandled')).toBe(true);
  });

  it('is bounded: an owner that keeps changing state is cut off at 20 levels', async () => {
    render(<Screen />);
    act(() => { getActionBus().emit('menu:open', { menuId: 'tv' }); });
    // Every Back opens another modal: the screen never repeats a state and never reaches root.
    const open = () => getActionBus().capture(['escape'], () => { open(); return true; });
    act(() => { open(); });
    const sent = escapes();
    act(() => { getActionBus().emit('home', {}); });
    await waitFor(() => expect(homeLog()).toEqual([{ levels: 20, stopped: 'cap', reason: 'press' }]), { timeout: 5000 });
    expect(sent).toHaveLength(20);
  });

  it('never runs the idle step of the escape chain (no reload)', async () => {
    const reload = vi.fn();
    const original = window.location;
    Object.defineProperty(window, 'location', { configurable: true, value: { ...original, reload } });
    try {
      const view = render(<Screen actions={{ escape: [{ when: 'overlay_active', do: 'dismiss_overlay' }, { when: 'idle', do: 'reload' }] }} />);
      act(() => { getActionBus().emit('menu:open', { menuId: 'tv' }); });
      act(() => { getActionBus().emit('home', { reason: 'reset' }); });
      await waitFor(() => expect(homeLog()).toEqual([{ levels: 1, stopped: 'root', reason: 'reset' }]));
      expect(view.queryByTestId('menu-stack')).toBeNull();
      expect(reload).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(window, 'location', { configurable: true, value: original });
    }
  });
  it('reloads the page when the unwind itself fails, and not twice within 30 s', async () => {
    const reload = vi.fn();
    const original = window.location;
    Object.defineProperty(window, 'location', { configurable: true, value: { ...original, reload } });
    try {
      render(<Screen />);
      vi.spyOn(getActionBus(), 'captureCount').mockImplementation(() => { throw new Error('probe broke'); });
      act(() => { getActionBus().emit('home', {}); });
      await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
      expect(logs.some(l => l.event === 'screen.home.failed')).toBe(true);
      act(() => { getActionBus().emit('home', {}); });
      await waitFor(() => expect(logs.some(l => l.event === 'screen.home.reload-skipped')).toBe(true));
      expect(reload).toHaveBeenCalledTimes(1);
    } finally {
      Object.defineProperty(window, 'location', { configurable: true, value: original });
    }
  });

  describe('an app that keeps Back for itself (a game that asks before leaving)', () => {
    const address = '/screen/living-room/sample-app/sample-item:x?return_to=%2Fscreen%2Fliving-room&session=game%3A1';
    const holdBack = () => { getActionBus().emit('menu:open', { menuId: 'tv' }); getActionBus().capture(['escape'], () => true); };
    const withReload = async (run) => {
      const original = window.location;
      const reload = vi.fn();
      window.history.replaceState({}, '', address);
      Object.defineProperty(window, 'location', { configurable: true, value: { ...original, pathname: original.pathname, search: original.search, reload } });
      const replaced = vi.spyOn(window.history, 'replaceState').mockImplementation(() => {});
      try { await run({ reload, replaced }); } finally {
        replaced.mockRestore();
        Object.defineProperty(window, 'location', { configurable: true, value: original });
        window.history.replaceState({}, '', '/');
      }
    };

    it('leaves the address of the app it closed, so a reload does not open it again', () => withReload(async ({ replaced }) => {
      render(<Screen />);
      act(() => holdBack());
      act(() => { getActionBus().emit('home', {}); });
      await waitFor(() => expect(logs.some(l => l.event === 'screen.home.forced')).toBe(true), { timeout: 5000 });
      expect(replaced).toHaveBeenCalledWith({}, '', '/screen/living-room');
    }));

    it('does not reload when something new is put up right after it closed the app', () => withReload(async ({ reload }) => {
      const view = render(<Screen />);
      act(() => holdBack());
      act(() => { getActionBus().emit('home', {}); });
      await waitFor(() => expect(logs.some(l => l.event === 'screen.home.forced')).toBe(true), { timeout: 5000, interval: 5 });
      act(() => { getActionBus().emit('media:play', { contentId: 'plex:1' }); });
      await waitFor(() => expect(logs.some(l => l.event === 'screen.home.replaced')).toBe(true));
      expect(view.getByTestId('player')).toBeTruthy();
      expect(reload).not.toHaveBeenCalled();
    }));
  });
});
