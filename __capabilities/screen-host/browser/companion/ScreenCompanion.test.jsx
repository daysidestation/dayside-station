// @vitest-environment dayside-dom
import React from 'react';
import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const other = vi.hoisted(() => ({ frame: null, asked: [], pair: null }));
vi.mock('./useOtherScreen.js', async original => ({ ...(await original()), useOtherScreen: (id, on) => { other.asked.push([id, on]); return on ? other.frame : null; } }));
vi.mock('../../../../frontend/src/lib/api.mjs', async original => ({ ...(await original()), DaysideAPI: async () => other.pair }));
import { buildCommandEnvelope } from '@shared-contracts/media/envelopes.mjs';
import { SCREEN_COMMAND_TOPIC, DEVICE_SCREENS_TOPIC } from '@shared-contracts/media/topics.mjs';
import { wsService } from '../../../../frontend/src/services/WebSocketService.js';
import { getMixStore } from '../../../audio-mix/browser/public.js';
import { useScreenCommands } from '../commands/useScreenCommands.js';
import { ScreenCompanion } from './ScreenCompanion.jsx';
import { useScreenPair } from './useScreenPair.js';

const config = { default: 'off', libraries: { Songs: 'show', Films: 'mirror', Books: 'show' }, activities: { piano: 'show' } };
const beside = { paired: true, lead: false, other: 'tv', companion: config };
const media = (library, more) => ({ id: 'm', library, state: 'playing', item: { contentId: 'x:1', title: 'First' }, payload: { state: 'playing', currentItem: { contentId: 'x:1', title: 'First' } }, ...more });
const on = activity => { other.frame = { activity, seenAt: Date.now(), readAt: Date.now(), items: [] }; };
const mark = () => document.documentElement.dataset.companion;
const view = () => screen.queryByTestId('screen-companion')?.dataset.view ?? null;
const follow = { accepts: progress => progress.contentId === 'doc', Component: ({ progress }) => <p>bars {progress.current} to {progress.to}</p> };
const live = { piano: () => <p>notes</p> };

beforeEach(() => { vi.useFakeTimers({ now: 1_000_000 }); other.frame = null; other.asked = []; getMixStore().setFade(1); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('ScreenCompanion', () => {
  it('a screen with no partner, or in charge, is as it was: nothing drawn, read, marked or silenced', () => {
    on(media('Else'));
    for (const pair of [{ paired: false, lead: true, other: null, companion: null }, { ...beside, lead: true }]) {
      const { container, unmount } = render(<ScreenCompanion pair={pair} />);
      expect(container.innerHTML).toBe('');
      expect(mark()).toBeUndefined();
      expect(getMixStore().getFade()).toBe(1);
      unmount();
    }
    expect(other.asked.every(([, wanted]) => !wanted)).toBe(true);
  });
  it('never draws the page beside the other on the TV, whatever is on, and keeps it muted until it is in charge', () => {
    for (const activity of [{ id: 'p', name: 'piano', payload: {} }, media('Songs'), media('Films'), media('Else')]) {
      on(activity);
      const { container, rerender, unmount } = render(<ScreenCompanion pair={{ ...beside, tv: true }} follow={follow} live={live} />);
      act(() => { vi.advanceTimersByTime(5000); });
      expect([container.innerHTML, mark(), getMixStore().getFade()]).toEqual(['', undefined, 0]);
      rerender(<ScreenCompanion pair={{ ...beside, tv: true, lead: true }} follow={follow} live={live} />);
      expect([container.innerHTML, getMixStore().getFade()]).toEqual(['', 1]);
      unmount();
    }
    expect(other.asked.every(([, wanted]) => !wanted)).toBe(true);
  });
  it('is off without config, and its own page again when put in charge', () => {
    on(media('Songs'));
    const { rerender } = render(<ScreenCompanion pair={{ ...beside, companion: null }} />);
    expect(view()).toBe('off');
    expect(mark()).toBe('dark');
    expect(getMixStore().getFade()).toBe(0);
    rerender(<ScreenCompanion pair={{ ...beside, lead: true }} />);
    expect(view()).toBeNull();
    expect(mark()).toBeUndefined();
    expect(getMixStore().getFade()).toBe(1);
  });
  it('fits its views to a page of any size', () => {
    on(media('Songs'));
    let size = [1280, 720];
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => size[0]);
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(() => size[1]);
    const stage = () => { const { container, unmount } = render(<ScreenCompanion pair={beside} />);
      const { width, transform } = container.querySelector('.screen-companion__stage').style; unmount(); return [width, transform]; };
    expect(stage()).toEqual(['1920px', expect.stringMatching(/^translate\(0px, 0px\) scale\(0\.666/)]);
    size = [1920, 1200];
    expect(stage()).toEqual(['1920px', 'translate(0px, 60px) scale(1)']);
  });
  it('marks a mirror for the terminal and draws nothing over the page', () => {
    on(media('Films'));
    render(<ScreenCompanion pair={beside} />);
    expect(view()).toBeNull();
    expect(mark()).toBe('mirror');
  });
  it('follows a document, shows what is played without one, and says what is next otherwise', () => {
    on(media('Books', { progress: { contentId: 'doc', current: 2, to: 5 } }));
    const { rerender } = render(<ScreenCompanion pair={beside} follow={follow} live={live} />);
    expect(screen.getByText('bars 2 to 5')).toBeTruthy();
    on({ id: 'p', name: 'piano', payload: {} });
    rerender(<ScreenCompanion pair={{ ...beside }} follow={follow} live={live} />);
    expect(screen.getByText('notes')).toBeTruthy();
    on(media('Books', { progress: { contentId: 'unknown', current: 1, total: 3, unit: 'items' } }));
    rerender(<ScreenCompanion pair={{ ...beside }} follow={follow} live={live} />);
    expect(view()).toBe('next');
    expect(screen.getByRole('heading').textContent).toBe('First');
  });
  it('goes back to its own page, lit, when the report grows old', () => {
    on(media('Else'));
    render(<ScreenCompanion pair={beside} />);
    expect(mark()).toBe('dark');
    act(() => { vi.advanceTimersByTime(17_000); });
    expect(view()).toBeNull();
    expect(mark()).toBeUndefined();
  });
  it('stays without sound when something sets the fade back', () => {
    render(<ScreenCompanion pair={beside} />);
    act(() => getMixStore().setFade(1));
    expect(getMixStore().getFade()).toBe(0);
  });
  it('lets no key through while it is not in charge, but every command', () => {
    const heard = vi.fn();
    const press = trusted => {
      const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
      if (trusted) Object.defineProperty(event, 'isTrusted', { value: true });
      window.dispatchEvent(event);
    };
    const { rerender } = render(<ScreenCompanion pair={beside} />);
    window.addEventListener('keydown', heard);
    press(true);
    expect(heard).not.toHaveBeenCalled();
    press(false);
    expect(heard).toHaveBeenCalledTimes(1);
    rerender(<ScreenCompanion pair={{ ...beside, lead: true }} />);
    press(true);
    expect(heard).toHaveBeenCalledTimes(2);
    window.removeEventListener('keydown', heard);
  });
});

describe('when the charge changes with something playing', () => {
  const heard = [];
  const bus = { emit: (event, payload) => { heard.push([event, payload, getMixStore().getFade()]); return true; }, subscribe: () => () => {}, hasSubscribers: () => true };
  const wsConfig = { commands: true, guardrails: { device: 'desk' } };
  function Desk() {
    useScreenCommands(wsConfig, bus, 'desk', null);
    return <ScreenCompanion pair={useScreenPair('desk')} />;
  }
  let revision = 0;
  const say = lead => ({ screens: [{ page: 'tv', role: lead ? 'sidecar' : 'main' }, { page: 'desk', role: lead ? 'main' : 'sidecar' }],
    ready: true, epoch: 'e', revision: ++revision, companion: config });
  const lead = value => act(() => { wsService._dispatch({ topic: DEVICE_SCREENS_TOPIC('desk'), ...say(value) }); });
  const command = body => act(() => { wsService._dispatch({ timestamp: Date.now(), ...buildCommandEnvelope({ targetDevice: 'desk', ...body }), topic: SCREEN_COMMAND_TOPIC('desk') }); });
  const adopt = () => command({ command: 'adopt-snapshot', commandId: 'c-adopt', params: { autoplay: true, snapshot: {
    sessionId: 's', state: 'playing', position: 9, currentItem: { contentId: 'x:1', format: 'audio' }, queue: { items: [], currentIndex: -1, upNextCount: 0 },
    config: { shuffle: false, repeat: 'off', shader: null, volume: 50, playbackRate: 1 }, meta: { ownerId: 'tv', updatedAt: '2026-01-01T00:00:00Z' } } } });
  const events = name => heard.filter(([event]) => event === name);
  const mount = async first => {
    other.pair = say(first);
    const mounted = render(<Desk />);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    return mounted;
  };
  beforeEach(() => { heard.length = 0; vi.spyOn(wsService, 'connect').mockImplementation(() => {}); vi.spyOn(wsService, 'send').mockImplementation(() => true); });

  it('takes over what plays when the item comes after the word', async () => {
    await mount(false);
    lead(true);
    adopt();
    expect(events('media:adopt-snapshot')).toHaveLength(1);
    expect(getMixStore().getFade()).toBe(1);
  });
  it('takes over what plays when the item comes before the word', async () => {
    await mount(false);
    adopt();
    expect(events('media:adopt-snapshot')).toHaveLength(1);
    expect(events('media:adopt-snapshot')[0][1]).toMatchObject({ autoplay: true });
    lead(true);
    expect(getMixStore().getFade()).toBe(1);
    expect(view()).toBeNull();
  });
  it('the old screen still pauses and stops, and never shows its own item beside itself', async () => {
    await mount(true);
    command({ command: 'transport', commandId: 'c-1', params: { action: 'pause' } });
    lead(false);
    expect(view()).toBeNull();
    command({ command: 'transport', commandId: 'c-2', params: { action: 'stop' } });
    expect(events('media:playback').length + events('media:stop').length).toBeGreaterThanOrEqual(2);
    expect(other.asked.filter(([, wanted]) => wanted).every(([id]) => id === 'tv')).toBe(true);
  });
});
