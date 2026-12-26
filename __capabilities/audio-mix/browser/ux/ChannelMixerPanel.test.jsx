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
const { bindSource, __resetBindingsForTests } = await import('../runtime/bindSource.js');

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
    __resetBindingsForTests();
    localStorage.clear();
  });
  afterEach(() => cleanup());

  it('renders nothing when closed', () => {
    render(<MixProvider app="app-a" declaration={DECL} toast={false}><ChannelMixerPanel open={false} onClose={() => {}} /></MixProvider>);
    expect(screen.queryByTestId('channel-mixer-panel')).toBeNull();
  });

  it('rows are only the channels the app declares, in its order', () => {
    mount();
    expect(rows().map((r) => r.dataset.channel)).toEqual(['video', 'music', 'effects']);
    expect(rows()[0].textContent).toContain('Video');
    expect(rows()[0].className).toContain('is-focused');
  });

  it('is compact: a narrow panel on the side it is given, not a centred sheet', () => {
    mount({ side: 'left' });
    const panel = screen.getByTestId('channel-mixer-panel');
    expect(panel.className).toContain('mix-panel--compact');
    expect(panel.className).toContain('mix-panel--left');
  });

  it('each row has −/+, a 20-segment bar on the grid of 5 that only shows the level, and no slider', () => {
    mount();
    const row = rows()[1];
    expect(row.querySelectorAll('.mix-row__level')).toHaveLength(20);
    expect(row.querySelectorAll('.mix-row__levels button')).toHaveLength(0);
    expect(row.querySelector('[aria-label="Music down"]')).not.toBeNull();
    expect(row.querySelector('[aria-label="Music up"]')).not.toBeNull();
    expect(document.querySelector('input[type=range]')).toBeNull();
  });

  it('ArrowDown then ArrowRight steps the second row by 5 with origin local-touch', () => {
    mount();
    const before = getMixStore().getView().channels.video.level;
    press('ArrowDown');
    press('ArrowUp');
    expect(rows()[0].className).toContain('is-focused');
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
    expect(rows()[2].className).toContain('is-focused');
  });

  it('Enter toggles mute on the focused row', () => {
    mount();
    press('ArrowDown');
    press('Enter');
    expect(getMixStore().getView().channels.music.muted).toBe(true);
    expect(rows()[1].textContent).toContain('Muted');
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

  it('a touch on the bar changes nothing; − and + step the row and focus it', () => {
    mount();
    const row = rows()[1];
    const before = getMixStore().getView().channels.music.level;
    fireEvent.click(row.querySelectorAll('.mix-row__level')[6]);
    fireEvent.pointerDown(row.querySelector('.mix-row__levels'));
    expect(getMixStore().getView().channels.music.level).toBe(before);
    fireEvent.click(row.querySelector('[aria-label="Music up"]'));
    expect(getMixStore().getView().channels.music.level).toBe(before + 5);
    expect(row.className).toContain('is-focused');
  });

  it('a ducked channel reads "under a cue" and its level text does not move', () => {
    mount();
    const level = String(getMixStore().getView().channels.music.level);
    act(() => { getDuckManager().start({ factor: 0.3, channels: ['music'], durationMs: 5000 }); });
    const row = rows()[1];
    expect(row.textContent).toContain('under a cue');
    expect(row.querySelector('.mix-row__readout').textContent).toBe(level);
    expect(rows()[0].textContent).not.toContain('under a cue');
  });

  it('a locked row says so and refuses', () => {
    mount();
    act(() => { getMixStore().setView({ ...getMixStore().getView(), revision: 9, locks: ['video'] }, { authoritative: true }); });
    const row = rows()[0];
    expect(row.textContent).toContain('Locked');
    const before = getMixStore().getView().channels.video.level;
    press('ArrowRight');
    expect(getMixStore().getView().channels.video.level).toBe(before);
  });

  it('focusChannel opens with that row focused', () => {
    mount({ focusChannel: 'music' });
    expect(rows().find((r) => r.className.includes('is-focused')).dataset.channel).toBe('music');
  });

  it('with gamepad on, the pad drives it: D-pad down + right steps Music, A mutes, B closes', () => {
    let pressed = new Set();
    const pad = () => ({ id: 'pad', index: 0, mapping: 'standard', axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: pressed.has(i), value: pressed.has(i) ? 1 : 0 })) });
    const frames = [];
    vi.stubGlobal('requestAnimationFrame', (fn) => { frames.push(fn); return frames.length; });
    vi.stubGlobal('cancelAnimationFrame', () => {});
    const getGamepads = vi.fn(() => [pad()]);
    Object.defineProperty(navigator, 'getGamepads', { value: getGamepads, configurable: true });
    const tick = () => act(() => { const fns = frames.splice(0); fns.forEach((fn) => fn(0)); });
    const hit = (b) => { pressed = new Set([b]); tick(); pressed = new Set(); tick(); };
    const { onClose } = mount({ gamepad: true });
    tick();
    const before = getMixStore().getView().channels.music.level;
    hit(13); // down
    expect(rows()[1].className).toContain('is-focused');
    hit(15); // right
    expect(getMixStore().getView().channels.music.level).toBe(before + 5);
    hit(0);
    expect(getMixStore().getView().channels.music.muted).toBe(true);
    hit(1);
    expect(onClose).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
    delete navigator.getGamepads;
  });

  describe('rows are what is sounding now, plus the pressed channel', () => {
    const LIVE_DECL = { channels: ['video', 'music', 'background', 'effects', 'games'], defaultChannel: 'effects', safety: {},
      assets: { 'show:a': { channel: 'video' }, 'song:a': { channel: 'music' }, 'menu:a': { channel: 'background' }, 'cue:a': { channel: 'effects' } } };
    const el = (paused = false) => ({ volume: 1, muted: false, paused, ended: false, play: () => Promise.resolve(), pause() {} });
    const mountLive = (props) => render(
      <MixProvider app="app-a" declaration={LIVE_DECL} toast={false}><ChannelMixerPanel open onClose={() => {}} {...props} /></MixProvider>,
    );

    it('a workout video with music shows Video and Music, in declared order, and nothing else', () => {
      const offs = [bindSource(el(), 'song:a'), bindSource(el(), 'show:a'), bindSource(el(true), 'menu:a')];
      mountLive({ focusChannel: 'video' });
      expect(rows().map((r) => r.dataset.channel)).toEqual(['video', 'music']);
      expect(rows()[0].className).toContain('is-focused');
      offs.forEach((off) => off());
    });

    it('the pressed channel is always there, even with nothing playing on it', () => {
      const off = bindSource(el(), 'show:a');
      mountLive({ focusChannel: 'games' });
      expect(rows().map((r) => r.dataset.channel)).toEqual(['video', 'games']);
      expect(rows()[1].className).toContain('is-focused');
      off();
    });

    it('a cue does not bring in Effects; menu music that plays brings in Background', () => {
      const offs = [bindSource(el(), 'show:a'), bindSource(el(), 'cue:a', { transient: true }), bindSource(el(), 'menu:a')];
      mountLive({ focusChannel: 'video' });
      expect(rows().map((r) => r.dataset.channel)).toEqual(['video', 'background']);
      offs.forEach((off) => off());
    });

    it('an unbound source leaves the rows', () => {
      const off = bindSource(el(), 'song:a');
      off();
      mountLive({ focusChannel: 'video' });
      expect(rows().map((r) => r.dataset.channel)).toEqual(['video']);
    });
  });
  it('lists the saved levels of what is playing by name, in plain words, and clears one', async () => {
    const { normalizeMixDeclaration } = await import('../../../../shared/contracts/audio-mix/assetMap.mjs');
    render(
      <MixProvider app="app-a" declaration={normalizeMixDeclaration({ ...DECL, assets: { 'plex:*': { channel: 'video' } } })} toast={false}>
        <ChannelMixerPanel open onClose={() => {}} />
      </MixProvider>,
    );
    const v = getMixStore().getView();
    act(() => { getMixStore().setView({ ...v, contentTrims: { 'plex:show:9': -60, 'plex:7': -2.5, 'plex:show:8': -4 } }, { authoritative: true }); });
    act(() => { bindSource({ gain: { value: 1, setTargetAtTime: vi.fn() }, context: { currentTime: 0 } }, 'plex:7', { contentSelectors: ['plex:7', 'plex:show:9'], trimSelector: 'plex:show:9', label: 'Insanity' }); });
    const list = screen.getByTestId('mix-trims-video');
    const items = [...list.querySelectorAll('[data-selector]')];
    // Only the trims of what is playing, most specific first; the first is the one in effect.
    expect(items.map((el) => el.dataset.selector)).toEqual(['plex:7', 'plex:show:9']);
    expect(items[0].textContent).toContain('Insanity, this one');
    expect(items[0].textContent).toContain('saved a little quieter');
    expect(items[0].className).toContain('is-in-effect');
    expect(items[1].textContent).toContain('Insanity');
    expect(items[1].textContent).toContain('saved much quieter');
    // The id and the dB stay within reach, as the row's tooltip.
    expect(items[1].getAttribute('title')).toBe('plex:show:9 −60 dB');
    expect(list.textContent).not.toContain('dB');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Clear the saved level of Insanity' })); });
    expect(getMixStore().getView().contentTrims['plex:show:9']).toBe(0);
    // A cleared level is no longer listed.
    expect([...screen.getByTestId('mix-trims-video').querySelectorAll('[data-selector]')].map((el) => el.dataset.selector)).toEqual(['plex:7']);
    // A channel with nothing playing that names trims lists none.
    expect(screen.queryByTestId('mix-trims-music')).toBeNull();
  });

  it('content with no name is listed by its id', async () => {
    const { normalizeMixDeclaration } = await import('../../../../shared/contracts/audio-mix/assetMap.mjs');
    render(
      <MixProvider app="app-a" declaration={normalizeMixDeclaration({ ...DECL, assets: { 'plex:*': { channel: 'video' } } })} toast={false}>
        <ChannelMixerPanel open onClose={() => {}} />
      </MixProvider>,
    );
    const v = getMixStore().getView();
    act(() => { getMixStore().setView({ ...v, contentTrims: { 'plex:show:9': 14 } }, { authoritative: true }); });
    act(() => { bindSource({ gain: { value: 1, setTargetAtTime: vi.fn() }, context: { currentTime: 0 } }, 'plex:7', { contentSelectors: ['plex:7', 'plex:show:9'], trimSelector: 'plex:show:9' }); });
    expect(screen.getByTestId('mix-trims-video').textContent).toContain('plex:show:9');
    expect(screen.getByTestId('mix-trims-video').textContent).toContain('saved much louder');
  });
});
