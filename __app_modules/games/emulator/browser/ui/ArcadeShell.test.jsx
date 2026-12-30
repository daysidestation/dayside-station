import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { render, fireEvent, screen, waitFor } from '@testing-library/react';
import { ArcadeShell } from "./ArcadeShell.jsx";
import { ConsoleTabs } from "./ConsoleTabs.jsx";
import { GameCover } from "./GameCover.jsx";

const consoles = [
  { system: 'gb', label: 'Game Boy', placeholder: false },
  { system: null, label: null, placeholder: true },
  { system: null, label: null, placeholder: true },
];
const games = [
  { id: 'example-quest', system: 'gb', title: 'Example Quest', coverUrl: '/cover/red', saveMode: 'battery' },
  { id: 'mario-land', system: 'gb', title: 'Super Mario Land', coverUrl: '/cover/mario', saveMode: 'state' },
  { id: 'kart', system: 'snes', title: 'Mario Kart', coverUrl: '/cover/kart', saveMode: 'none' },
];

describe('ConsoleTabs', () => {
  it('renders real tabs as buttons and placeholders as inert blanks', () => {
    const { container } = render(<ConsoleTabs consoles={consoles} activeSystem="gb" onSelect={() => {}} />);
    expect(container.querySelectorAll('button.emu-console-tab').length).toBe(1);
    expect(container.querySelectorAll('.emu-console-tab--placeholder').length).toBe(2);
    expect(container.querySelector('.emu-console-tab.is-active').textContent).toBe('Game Boy');
  });

  it('fires onSelect with the system on tap', () => {
    const onSelect = vi.fn();
    const { container } = render(<ConsoleTabs consoles={consoles} activeSystem="gb" onSelect={onSelect} />);
    fireEvent.pointerDown(container.querySelector('button.emu-console-tab'));
    expect(onSelect).toHaveBeenCalledWith('gb');
  });
});

describe('GameCover', () => {
  it('renders cover art, falls back to the title on error', () => {
    const { container, rerender } = render(<GameCover game={games[0]} onActivate={() => {}} />);
    const img = container.querySelector('img.emu-cover__img');
    expect(img.getAttribute('src')).toBe('/cover/red');
    fireEvent.error(img);
    expect(container.querySelector('.emu-cover__fallback').textContent).toBe('Example Quest');
    // a game with no coverUrl renders the fallback immediately
    rerender(<GameCover game={{ id: 'x', title: 'No Cover' }} onActivate={() => {}} />);
    expect(container.querySelector('.emu-cover__fallback').textContent).toBe('No Cover');
  });
});

describe('ArcadeShell', () => {
  it('shows only the active console\'s games', () => {
    const { container } = render(<ArcadeShell consoles={consoles} games={games} />);
    // default active = first real console (gb) → 2 gb games, not the snes one
    const covers = container.querySelectorAll('.emu-cover');
    expect(covers.length).toBe(2);
  });

  it('launches the focused game on the select intent (Enter)', () => {
    const onSelectGame = vi.fn();
    render(<ArcadeShell consoles={consoles} games={games} onSelectGame={onSelectGame} />);
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(onSelectGame).toHaveBeenCalledWith(expect.objectContaining({ id: 'example-quest' }));
  });

  it('right intent moves focus before launching', () => {
    const onSelectGame = vi.fn();
    render(<ArcadeShell consoles={consoles} games={games} onSelectGame={onSelectGame} />);
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(onSelectGame).toHaveBeenCalledWith(expect.objectContaining({ id: 'mario-land' }));
  });

  it('back intent exits the shell', () => {
    const onExit = vi.fn();
    render(<ArcadeShell consoles={consoles} games={games} onExit={onExit} />);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onExit).toHaveBeenCalled();
  });

  it('switching console tab swaps the visible games', () => {
    const { container, getByText } = render(<ArcadeShell consoles={[{ system: 'gb', label: 'Game Boy', placeholder: false }, { system: 'snes', label: 'SNES', placeholder: false }]} games={games} />);
    expect(container.querySelectorAll('.emu-cover').length).toBe(2); // gb
    fireEvent.pointerDown(getByText('SNES'));
    expect(container.querySelectorAll('.emu-cover').length).toBe(1); // snes: mario kart
  });
});

describe('ArcadeShell controller indicator', () => {
  const controllers = [
    { id: 'a', label: '8BitDo', match: '8bitdo', address: 'AA:BB:CC:DD:EE:FF' },
  ];
  const connectedPad = () => [{ index: 0, id: '8BitDo SN30 Pro', buttons: [], axes: [] }];
  const noPads = () => [];

  it('reflects connected state on the indicator (data-connected="1")', () => {
    const { container } = render(
      <ArcadeShell
        consoles={consoles}
        games={games}
        controllers={controllers}
        getGamepads={connectedPad}
      />,
    );
    const indicator = container.querySelector('.emu-controller-indicator');
    expect(indicator).toBeTruthy();
    expect(indicator.getAttribute('data-connected')).toBe('1');
  });

  it('reflects not-connected state on the indicator (data-connected="0")', () => {
    const { container } = render(
      <ArcadeShell
        consoles={consoles}
        games={games}
        controllers={controllers}
        getGamepads={noPads}
      />,
    );
    const indicator = container.querySelector('.emu-controller-indicator');
    expect(indicator).toBeTruthy();
    expect(indicator.getAttribute('data-connected')).toBe('0');
  });

  const bt = () => ({
    inventory: [{ address: 'AA:BB:CC:11:22:33', name: 'R1', kind: 'keyboard', hid: true, paired: true, connected: true, input: true }],
    scan: null, pairing: null, forgetResult: null,
    requestInventory: vi.fn(), startScan: vi.fn(), stopScan: vi.fn(), pairAddress: vi.fn(), forget: vi.fn(),
  });

  it('the chip opens the Bluetooth screen; Escape closes it', () => {
    const { container } = render(<ArcadeShell consoles={consoles} games={games} controllers={controllers} bluetooth={bt()} getGamepads={noPads} />);
    expect(screen.queryByRole('navigation', { name: 'Paired devices' })).toBeNull();
    fireEvent.click(container.querySelector('.emu-controller-chip'));
    expect(screen.getByRole('navigation', { name: 'Paired devices' })).toBeTruthy();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(screen.queryByRole('navigation', { name: 'Paired devices' })).toBeNull();
  });

  it('the chip counts connected Bluetooth input devices, not browser pads', () => {
    const { container } = render(<ArcadeShell consoles={consoles} games={games} controllers={controllers} bluetooth={bt()} getGamepads={noPads} />);
    expect(container.querySelector('.emu-controller-chip').textContent).toBe('🎮 Bluetooth · 1 connected');
    expect(container.querySelector('.emu-controller-indicator').getAttribute('data-connected')).toBe('1');
  });

  it('Up from the top row reaches the chip, Enter opens it, and the grid ignores keys while it is open', () => {
    const onSelectGame = vi.fn();
    const { container } = render(<ArcadeShell consoles={consoles} games={games} controllers={controllers} bluetooth={bt()} getGamepads={noPads} onSelectGame={onSelectGame} />);
    fireEvent.keyDown(window, { key: 'ArrowUp' });
    expect(container.querySelector('.emu-controller-chip').className).toContain('is-focused');
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(screen.getByRole('navigation', { name: 'Paired devices' })).toBeTruthy();
    fireEvent.keyDown(document.body, { key: 'ArrowDown' });
    fireEvent.keyDown(document.body, { key: 'Enter' });
    expect(onSelectGame).not.toHaveBeenCalled();
  });
});

import * as economy from '../../../../money/economy/browser/public.mjs';
import { DaysideAPI } from '@/lib/api.mjs';
import { useRewards } from '../../../../money/economy/browser/rewards/useRewards.js';
vi.mock('@/lib/api.mjs', async (original) => ({ ...await original(), DaysideAPI: vi.fn() }));
vi.mock('../../../../money/economy/browser/rewards/useRewards.js', () => ({ useRewards: vi.fn() }));

describe('Arcade rewards', () => {
  const key = key => fireEvent.keyDown(window, { key });
  function show(available, { shared = false, expired = false, getGamepads } = {}) {
    const view = { learnerId: shared ? null : 'kid', wallet: { available }, period: { earned: 444 },
      learners: [{ learnerId: 'kid', available }], actions: shared ? ['room.view'] : ['earnings.history'],
      goals: [], contests: [], freshness: { fresh: true } };
    useRewards.mockReturnValue({ view, refresh: vi.fn() });
    DaysideAPI.mockReset().mockImplementation(async path => {
      if (path.endsWith('/quotes')) return { offer: 'block', product: 'game-time', currency: 'silver',
        amount: 10, units: 15, outcome: 'allow', expiresAt: new Date(Date.now() + (expired ? -100 : 60000)).toISOString() };
      if (path.endsWith('/intents')) return { id: 'i', state: 'open' };
      if (path.endsWith('/intents/i')) return { id: 'i', state: 'done' };
      throw Error('Unexpected call');
    });
    const select = vi.fn();
    render(<ArcadeShell games={games} consoles={consoles} onSelectGame={select} getGamepads={getGamepads}
      rewards={<economy.ArcadeRewards learnerId={view.learnerId} />} />);
    key('ArrowUp'); key('ArrowLeft'); key('Enter');
    return select;
  }
  it.each([[60, 90], [80, 120]])('Honor per-learner quotes without spending on view (%i Silver)', async (available, minutes) => {
    const select = show(available);
    expect(await screen.findByText(new RegExp('about ' + minutes + ' minutes'))).toBeTruthy();
    expect(screen.getByLabelText('Available balance').textContent).toContain(String(available));
    expect(useRewards.mock.calls.at(-1)[0]).toMatchObject({ context: 'arcade', learnerId: 'kid' });
    expect(DaysideAPI.mock.calls.map(([path]) => path)).toEqual(['api/v1/economy/market/quotes']);
    key('ArrowRight');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /Buy/ }));
    key('Enter');
    expect(await screen.findByText(/time added/i)).toBeTruthy();
    expect(DaysideAPI.mock.calls[1][1]).toMatchObject({ owner: 'kid', action: 'purchase', offer: 'block',
      currency: 'silver', details: { arcadeQuote: { amount: 10, units: 15 } } });
    expect(select).not.toHaveBeenCalled();
    key('Escape'); key('ArrowDown'); key('Enter');
    expect(select).toHaveBeenCalledOnce();
  });
  it.each([[5, false, /not enough silver/i], [60, true, /price expired/i]])('blocks unavailable prices (%i)', async (balance, expired, reason) => {
    show(balance, { expired });
    expect(await screen.findByText(reason)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /buy/i })).toBeNull();
    expect(DaysideAPI).toHaveBeenCalledTimes(1);
  });
  it('requires explicit Buy focus and a fresh Select after scrolling', async () => {
    show(60);
    const buy = await screen.findByRole('button', { name: /Buy/ });
    fireEvent.keyDown(window, { key: 'Enter', repeat: true });
    key('Enter');
    expect(DaysideAPI).toHaveBeenCalledTimes(1);
    key('ArrowRight');
    expect(document.activeElement).toBe(buy);
    fireEvent.keyDown(window, { key: 'Enter', repeat: true });
    expect(DaysideAPI).toHaveBeenCalledTimes(1);
    key('ArrowDown'); key('Enter');
    expect(DaysideAPI).toHaveBeenCalledTimes(1);
    key('ArrowRight');
    const panel = screen.getByRole('dialog');
    panel.scrollTop = 300;
    fireEvent.scroll(panel);
    key('Enter');
    expect(DaysideAPI).toHaveBeenCalledTimes(1);
    key('ArrowRight'); key('Enter');
    expect(await screen.findByText(/time added/i)).toBeTruthy();
  });
  it('gamepad Start ignores an unfocused or scrolled price and needs a fresh press after focus', async () => {
    const pad = { index: 0, id: 'Sample', mapping: 'standard', axes: [], buttons: [] };
    let reads = 0;
    show(60, { getGamepads: () => { reads++; return [pad]; } });
    const buy = await screen.findByRole('button', { name: /Buy/ });
    const press = async (...buttons) => {
      const before = reads;
      pad.buttons = Array.from({ length: 16 }, (_, i) => ({ pressed: buttons.includes(i) }));
      await waitFor(() => expect(reads).toBeGreaterThan(before + 1));
    };
    await press(9);
    expect(DaysideAPI).toHaveBeenCalledTimes(1);
    await press();
    await press(9, 15);
    expect(document.activeElement).toBe(buy);
    expect(DaysideAPI).toHaveBeenCalledTimes(1);
    await press(13);
    await press(9);
    expect(DaysideAPI).toHaveBeenCalledTimes(1);
    await press(15);
    await press(9);
    expect(await screen.findByText(/time added/i)).toBeTruthy();
  });
  it('cancels an opening purchase on Back and restores the rewards trigger', async () => {
    show(60);
    await screen.findByRole('button', { name: /Buy/ });
    let opened;
    DaysideAPI.mockImplementationOnce(() => new Promise(resolve => { opened = resolve; }));
    key('ArrowRight'); key('Enter');
    key('Escape');
    expect(document.activeElement.textContent).toBe('Rewards & game time');
    opened({ id: 'pending', state: 'open' });
    await waitFor(() => expect(DaysideAPI).toHaveBeenCalledWith('api/v1/economy/market/intents/pending', {}, 'DELETE'), { timeout: 500 });
  });
  it('keeps shared Arcade standings and balances read only', () => {
    show(37, { shared: true });
    expect(screen.getByLabelText('37 Silver').textContent.trim()).toBe('37');
    expect(DaysideAPI).not.toHaveBeenCalled();
  });
});
