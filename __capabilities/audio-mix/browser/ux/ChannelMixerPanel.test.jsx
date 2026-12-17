import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, act, cleanup, screen, fireEvent } from '@testing-library/react';

vi.mock('../../../../frontend/src/lib/api.mjs', () => ({ DaysideAPI: vi.fn() }));
vi.mock('../../../../frontend/src/services/WebSocketService.js', () => {
  const wsService = { subscribe: vi.fn(() => () => {}), onStatusChange: vi.fn(() => () => {}) };
  return { wsService, default: wsService };
});

const { ChannelMixerPanel } = await import('./ChannelMixerPanel.jsx');
const { MixProvider } = await import('../runtime/MixProvider.jsx');
const { getMixStore, __resetMixStoreForTests } = await import('../runtime/mixStore.js');
const { getDuckManager, __resetDuckManagerForTests } = await import('../runtime/ducks.js');

const DECL = { channels: ['video', 'music', 'effects'], defaultChannel: 'effects', assets: {}, safety: {} };

const mount = (props = {}) => {
  const onClose = vi.fn();
  const utils = render(
    <MixProvider app="app-a" declaration={DECL} toast={false}>
      <ChannelMixerPanel open onClose={onClose} {...props} />
    </MixProvider>,
  );
  return { ...utils, onClose };
};

const rows = () => screen.getAllByTestId(/^mix-row-/);
const press = (key) => act(() => { fireEvent.keyDown(document.body, { key }); });

describe('ChannelMixerPanel', () => {
  beforeEach(() => {
    __resetMixStoreForTests();
    __resetDuckManagerForTests();
    localStorage.clear();
  });
  afterEach(() => cleanup());

  it('renders nothing when closed', () => {
    render(<MixProvider app="app-a" declaration={DECL} toast={false}><ChannelMixerPanel open={false} onClose={() => {}} /></MixProvider>);
    expect(screen.queryByTestId('channel-mixer-panel')).toBeNull();
  });

  it('rows are Master first, then the declared order', () => {
    mount();
    expect(rows().map((r) => r.dataset.channel)).toEqual(['master', 'video', 'music', 'effects']);
    expect(rows()[0].textContent).toContain('Master');
    expect(rows()[0].className).toContain('is-focused');
  });

  it('each row has −/+ and 20 level buttons on the grid of 5, and no slider', () => {
    mount();
    const row = rows()[2];
    expect(row.querySelectorAll('.mix-row__level')).toHaveLength(20);
    expect(row.querySelector('[aria-label="Music down"]')).not.toBeNull();
    expect(row.querySelector('[aria-label="Music up"]')).not.toBeNull();
    expect(document.querySelector('input[type=range]')).toBeNull();
  });

  it('ArrowDown then ArrowRight steps the second row by 5 with origin local-touch', () => {
    mount();
    const before = getMixStore().getView().channels.video.level;
    press('ArrowDown');
    expect(rows()[1].className).toContain('is-focused');
    press('ArrowRight');
    expect(getMixStore().getView().channels.video.level).toBe(before + 5);
    expect(getMixStore().lastChange()).toMatchObject({ channel: 'video', origin: 'local-touch' });
    press('ArrowLeft');
    expect(getMixStore().getView().channels.video.level).toBe(before);
  });

  it('focus stops at the first and last rows', () => {
    mount();
    press('ArrowUp');
    expect(rows()[0].className).toContain('is-focused');
    for (let i = 0; i < 6; i += 1) press('ArrowDown');
    expect(rows()[3].className).toContain('is-focused');
  });

  it('Enter toggles mute on the focused row', () => {
    mount();
    press('ArrowDown');
    press('ArrowDown');
    press('Enter');
    expect(getMixStore().getView().channels.music.muted).toBe(true);
    expect(rows()[2].textContent).toContain('Muted');
    press('Enter');
    expect(getMixStore().getView().channels.music.muted).toBe(false);
  });

  it('Escape calls onClose; keys do not reach the page while open', () => {
    const outer = vi.fn();
    window.addEventListener('keydown', outer);
    const { onClose } = mount();
    press('Escape');
    expect(onClose).toHaveBeenCalledTimes(1);
    press('ArrowDown');
    expect(outer).not.toHaveBeenCalled();
    window.removeEventListener('keydown', outer);
  });

  it('a touch on a level button sets that level', () => {
    mount();
    const row = rows()[2];
    fireEvent.click(row.querySelector('[aria-label="Music 35"]'));
    expect(getMixStore().getView().channels.music.level).toBe(35);
    expect(row.className).toContain('is-focused');
  });

  it('a ducked channel reads "under a cue" and its level text does not move', () => {
    mount();
    const level = String(getMixStore().getView().channels.music.level);
    act(() => { getDuckManager().start({ factor: 0.3, channels: ['music'], durationMs: 5000 }); });
    const row = rows()[2];
    expect(row.textContent).toContain('under a cue');
    expect(row.querySelector('.mix-row__readout').textContent).toBe(level);
    expect(rows()[1].textContent).not.toContain('under a cue');
  });

  it('a locked row says so and refuses', () => {
    mount();
    act(() => { getMixStore().setView({ ...getMixStore().getView(), revision: 9, locks: ['master'] }, { authoritative: true }); });
    const row = rows()[0];
    expect(row.textContent).toContain('Locked');
    const before = getMixStore().getView().channels.master.level;
    press('ArrowRight');
    expect(getMixStore().getView().channels.master.level).toBe(before);
  });

  it('focusChannel opens with that row focused', () => {
    mount({ focusChannel: 'music' });
    expect(rows()[2].className).toContain('is-focused');
  });
});
