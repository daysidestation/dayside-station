import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';

const connection = vi.hoisted(() => ({ health: { state: 'ready', copy: 'ready' } }));
const longPressSpy = vi.hoisted(() => vi.fn());
const breadcrumbBar = vi.hoisted(() => ({ crumbs: [] }));

vi.mock('./usePianoConnection.js', () => ({
  usePianoConnection: () => connection,
}));
vi.mock('./usePianoSound.js', () => ({ usePianoSound: () => ({ activeName: 'Grand Piano' }) }));
vi.mock('./PianoConfig.jsx', () => ({
  usePianoKioskConfig: () => ({ basePath: '/piano' }),
  usePianoKioskConfigOptional: () => ({ basePath: '/piano' }),
}));
vi.mock('./PianoBreadcrumbContext.jsx', () => ({ usePianoBreadcrumbBar: () => breadcrumbBar }));
vi.mock('../ui/icons/Icon.jsx', () => ({ default: ({ name }) => <span data-icon={name} /> }));
vi.mock('./PianoUserChip.jsx', () => ({ default: () => <button type="button">Player</button> }));
vi.mock('./PianoLinkBanner.jsx', () => ({ default: () => <div>Connection banner</div> }));
vi.mock('./SoundPanel.jsx', () => ({ default: ({ open }) => open ? <div>Sound sheet</div> : null }));
vi.mock('./OperatorDrawer.jsx', () => ({ default: ({ open }) => open ? <div>Piano maintenance</div> : null }));
vi.mock('./useLongPress.js', () => ({
  useLongPress: (onLongPress, options) => {
    longPressSpy(onLongPress, options);
    return { onPointerDown: vi.fn(), onPointerUp: vi.fn() };
  },
}));

import { PianoChrome } from './PianoChrome.jsx';
import ApproverUnlockContext from './ApproverUnlockContext.jsx';
import { FULLSCREEN_STORAGE_KEY, PianoFullscreenProvider, useHostedFullscreenToggle } from './PianoFullscreenContext.jsx';

const memoryStore = () => {
  const data = {};
  return {
    data,
    getItem: (key) => (key in data ? data[key] : null),
    setItem: (key, value) => { data[key] = String(value); },
    removeItem: (key) => { delete data[key]; },
  };
};

function HostingSurface() {
  useHostedFullscreenToggle(true);
  return null;
}

const renderChrome = (props = {}) => render(<MemoryRouter><PianoChrome {...props} /></MemoryRouter>);

describe('PianoChrome', () => {
  beforeEach(() => { longPressSpy.mockClear(); breadcrumbBar.crumbs = []; Object.assign(connection.health, { state: 'ready', copy: 'ready' }); });

  it('exposes one sound chip with canonical health copy and no Settings gear', () => {
    renderChrome();
    expect(screen.getByRole('button', { name: 'Change sound, Grand Piano. Piano ready' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Settings/i })).toBeNull();
  });

  it('outlines the piano icon while the tablet records the room, and the full-screen button in full screen', () => {
    window.dayside = { deviceId: 'piano', piano: { recorder: () => ({ ok: true, recording: true }) } };
    try {
      const plain = renderChrome();
      expect(screen.getByRole('button', { name: 'Home. Recording the room' }).className).toContain('is-room-recording');
      plain.unmount();
      const store = memoryStore();
      store.setItem(FULLSCREEN_STORAGE_KEY, 'true');
      render(<MemoryRouter><PianoFullscreenProvider storage={store}><PianoChrome /></PianoFullscreenProvider></MemoryRouter>);
      expect(screen.queryByRole('button', { name: /Home/ })).toBeNull();
      expect(screen.getByRole('button', { name: 'Full screen' }).className).toContain('is-room-recording');
    } finally { delete window.dayside; }
  });

  it('opens Sound on tap and Piano maintenance on the 550ms hold contract', () => {
    renderChrome();
    const [onHold, options] = longPressSpy.mock.calls[0];
    expect(options.holdMs ?? 550).toBe(550);
    act(() => options.onTap());
    expect(screen.getByText('Sound sheet')).toBeTruthy();
    act(() => onHold());
    expect(screen.getByText('Piano maintenance')).toBeTruthy();
  });

  it('uses partial health in the accessible name without exposing maintenance hints', () => {
    connection.health.state = 'input-only';
    connection.health.copy = 'input-only';
    renderChrome();
    const chip = screen.getByRole('button', { name: /Piano input-only/ });
    expect(chip.getAttribute('aria-label')).not.toMatch(/hold|maintenance|operator/i);
  });

  it('keeps breadcrumb thumbnails, icons, and current actions intact', () => {
    const action = vi.fn();
    breadcrumbBar.crumbs = [{ label: 'Song', image: '/song.jpg' }, { label: 'Listen', icon: 'mode-listen', onClick: action }];
    renderChrome({ modeLabel: 'Music', modeKey: 'music' });
    expect(screen.getByText('Music')).toBeTruthy();
    expect(document.querySelector('img')).toHaveAttribute('src', '/song.jpg');
    fireEvent.click(screen.getByRole('button', { name: /Listen/i }));
    expect(action).toHaveBeenCalledTimes(1);
  });

  it('has no full-screen toggle outside the kiosk provider', () => {
    renderChrome();
    expect(screen.queryByRole('button', { name: 'Full screen' })).toBeNull();
  });

  it('carries the toggle in the header, then floats it once the header is gone', () => {
    const store = memoryStore();
    const { container } = render(
      <MemoryRouter><PianoFullscreenProvider storage={store}><PianoChrome /></PianoFullscreenProvider></MemoryRouter>,
    );
    const inHeader = screen.getByRole('button', { name: 'Full screen' });
    expect(inHeader.closest('header')).toBeTruthy();
    expect(inHeader.getAttribute('aria-pressed')).toBe('false');

    fireEvent.click(inHeader);
    expect(container.querySelector('.piano-chrome')).toBeNull();
    const floating = screen.getByRole('button', { name: 'Full screen' });
    expect(floating.classList.contains('piano-fullscreen-toggle--floating')).toBe(true);
    expect(floating.getAttribute('aria-pressed')).toBe('true');
    expect(store.data[FULLSCREEN_STORAGE_KEY]).toBe('true');
    // A lost piano must still say so with the header gone.
    expect(screen.getByText('Connection banner')).toBeTruthy();

    fireEvent.click(floating);
    expect(container.querySelector('.piano-chrome')).toBeTruthy();
  });

  it('draws no copy of its own while a surface hosts the toggle', () => {
    render(
      <MemoryRouter>
        <PianoFullscreenProvider storage={memoryStore()}>
          <HostingSurface />
          <PianoChrome />
        </PianoFullscreenProvider>
      </MemoryRouter>,
    );
    expect(screen.queryByRole('button', { name: 'Full screen' })).toBeNull();
  });

  it('says where the way out goes once the header is gone, even beside a hosted toggle', () => {
    const store = memoryStore();
    store.setItem(FULLSCREEN_STORAGE_KEY, 'true');
    const { rerender } = render(
      <MemoryRouter initialEntries={['/piano/games/tetris']}>
        <PianoFullscreenProvider storage={store}><PianoChrome modeLabel="Games" modeKey="games" /></PianoFullscreenProvider>
      </MemoryRouter>,
    );
    const exit = screen.getByRole('button', { name: 'Back to Games' });
    expect(exit.textContent).toContain('Games');
    expect(exit.closest('.piano-fullscreen-corner')).toBeTruthy();
    rerender(
      <MemoryRouter initialEntries={['/piano/games/tetris']}>
        <PianoFullscreenProvider storage={store}><HostingSurface /><PianoChrome modeLabel="Games" modeKey="games" /></PianoFullscreenProvider>
      </MemoryRouter>,
    );
    // A board game carries the toggle AND the exit in its own rail; the corner draws neither.
    expect(screen.queryByRole('button', { name: 'Back to Games' })).toBeNull();
  });

  it('draws no exit while the header is up — the breadcrumb is the way out', () => {
    render(
      <MemoryRouter initialEntries={['/piano/games/tetris']}>
        <PianoFullscreenProvider storage={memoryStore()}><PianoChrome modeLabel="Games" modeKey="games" /></PianoFullscreenProvider>
      </MemoryRouter>,
    );
    expect(screen.queryByRole('button', { name: 'Back to Games' })).toBeNull();
  });

  it('shows Lock in the header and in the full-screen corner while something is unlocked, never otherwise', () => {
    const lockParent = vi.fn(() => true);
    const store = memoryStore();
    const chrome = (approverUnlocked) => (
      <MemoryRouter initialEntries={['/piano/games/tetris']}>
        <ApproverUnlockContext.Provider value={{ anyUnlocked: approverUnlocked, lockAll: lockParent }}>
          <PianoFullscreenProvider storage={store}><PianoChrome modeLabel="Games" modeKey="games" /></PianoFullscreenProvider>
        </ApproverUnlockContext.Provider>
      </MemoryRouter>
    );
    const { rerender } = render(chrome(true));
    const inHeader = screen.getByRole('button', { name: 'Lock' });
    expect(inHeader.closest('header')).toBeTruthy();
    fireEvent.click(inHeader);
    expect(lockParent).toHaveBeenCalledWith('header');

    fireEvent.click(screen.getByRole('button', { name: 'Full screen' }));
    const inCorner = screen.getByRole('button', { name: 'Lock' });
    expect(inCorner.closest('.piano-fullscreen-corner')).toBeTruthy();

    rerender(chrome(false));
    expect(screen.queryByRole('button', { name: 'Lock' })).toBeNull();
  });
});
