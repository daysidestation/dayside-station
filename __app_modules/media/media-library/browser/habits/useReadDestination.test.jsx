import React from 'react';
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const dispatchToTarget = vi.fn(async () => ['d1']);
let person = 'sam';
vi.mock('@/lib/auth.js', async (original) => ({ ...(await original()), getUser: () => (person ? { sub: person } : null) }));
vi.mock('../cast/useDispatch.js', () => ({ useDispatch: () => ({ dispatchToTarget }) }));

vi.mock('../shell/NavProvider.jsx', () => ({ useNav: () => ({ push: vi.fn() }) }));

import { CastTargetContext } from '../cast/CastTargetProvider.jsx';
import { FleetContext } from '../fleet/FleetProvider.jsx';
import { PickForContext } from '../search/pickFor.js';
import { habitsStore } from './mediaHabits.js';
import { useReadDestination } from './useReadDestination.js';
import { useReading } from './useReading.js';

const reads = { reading: ['turn', 'close'] };
const DEVICES = [
  { id: 'study-mac', name: 'Study Mac', type: 'browser', owner: 'sam', content_control: {} },
  { id: 'den-tv', name: 'Den TV', type: 'tv', content_control: {} },
  { id: 'lamp', name: 'Lamp', type: 'speaker', content_control: {} },
];
const article = { contentId: 'komga:book', page: 119, range: [119, 124] };
let hover = true;

function use({ aim = [], here = true, devices = DEVICES, offline = false, mac = reads, entry = true, hook = useReadDestination } = {}) {
  const fleet = {
    devices, identity: { deviceId: 'browser:me' },
    entries: new Map(entry ? [['study-mac', { offline }]] : []),
    registry: { byId: new Map([['fleet:study-mac', { capabilities: mac }], ['fleet:den-tv', { capabilities: reads }]]) },
  };
  const wrapper = ({ children }) => (
    <FleetContext.Provider value={fleet}>
      <CastTargetContext.Provider value={{ targetIds: aim, here }}>{children}</CastTargetContext.Provider>
    </FleetContext.Provider>
  );
  return renderHook(() => hook(), { wrapper }).result;
}

describe('where Read opens something', () => {
  beforeEach(() => {
    habitsStore().reset();
    dispatchToTarget.mockClear();
    person = 'sam';
    hover = true;
    Object.defineProperty(window.navigator, 'platform', { value: 'MacIntel', configurable: true });
    window.matchMedia = (query) => ({ matches: query.includes('hover: hover') && hover, addEventListener() {}, removeEventListener() {} });
  });

  it('is my own Mac, at the article, with nothing chosen before', async () => {
    const result = use();
    expect(result.current.label).toBe('Read on your Mac');
    await act(() => result.current.send(article, 'Kaziranga'));
    expect(dispatchToTarget).toHaveBeenCalledWith({ targetIds: ['study-mac'], show: article, mode: 'fork', title: 'Kaziranga' });
  });

  it.each([['could not be read, or are late', []], ['came without it', [DEVICES[2]]]])('asks where when the devices %s, and never reads on the usual one instead', (_, devices) => {
    person = null;
    habitsStore().recordScreen('document', ['den-tv']);
    expect(use({ aim: ['office-tv'], here: false, devices: [...devices, DEVICES[1]] }).current).toMatchObject({ label: 'Read on…', asks: true, elsewhere: false });
    expect(use({ aim: ['den-tv'], here: false, devices }).current).toMatchObject({ label: 'Read on…', asks: true });
    expect(use({ aim: ['den-tv'], here: false }).current).toMatchObject({ label: 'Read on Den TV', asks: false, elsewhere: true });
  });

  it('is the picked device when it is worked through another id', async () => {
    const clear = vi.fn();
    const fleet = {
      devices: [{ id: 'wall', sourceId: 'browser:new', name: 'Wall tablet', type: 'browser', content_control: {} }],
      identity: { deviceId: 'browser:me' }, entries: new Map([['wall', { offline: false }]]),
      registry: { byId: new Map([['fleet:wall', { capabilities: reads }]]) },
    };
    const wrapper = ({ children }) => (
      <FleetContext.Provider value={fleet}><PickForContext.Provider value={{ targetIds: ['browser:new'], here: false, clear }}>{children}</PickForContext.Provider></FleetContext.Provider>
    );
    const { result } = renderHook(() => useReadDestination(), { wrapper });
    expect(result.current.label).toBe('Read on Wall tablet');
    await act(() => result.current.send(article));
    expect(dispatchToTarget).toHaveBeenCalledWith({ targetIds: ['browser:new'], show: article, mode: 'fork' });
    expect(clear).toHaveBeenCalledOnce();
  });

  it('is here when the Mac is away, takes no pages, is not mine, or I hold a phone', () => {
    expect(use({ offline: true }).current.label).toBe('Read');
    expect(use({ entry: false }).current.label).toBe('Read');
    expect(use({ mac: null }).current.label).toBe('Read');
    person = 'alex';
    expect(use().current.label).toBe('Read');
    person = null;
    expect(use().current.label).toBe('Read');
    person = 'sam';
    hover = false;
    expect(use().current.elsewhere).toBe(false);
  });

  it('stays my Mac at my computer, whatever screen was picked before', () => {
    habitsStore().recordScreen('document', ['den-tv']);
    expect(use().current.label).toBe('Read on your Mac');
    expect(use({ aim: ['den-tv'], here: false }).current.label).toBe('Read on your Mac');
    expect(use({ offline: true }).current.label).toBe('Read');
  });

  it('for anyone else is the chosen screen when that shows pages, else the last one', () => {
    person = 'alex';
    expect(use({ aim: ['den-tv'], here: false }).current.label).toBe('Read on Den TV');
    expect(use({ aim: ['lamp'], here: false }).current.label).toBe('Read');
    habitsStore().recordScreen('document', ['den-tv']);
    expect(use().current.label).toBe('Read on Den TV');
    habitsStore().reset();
    const result = use();
    act(() => result.current.choseHere());
    expect(result.current.label).toBe('Read');
  });
});

describe('reading from a menu', () => {
  const magazine = { id: 'komga:book', title: 'Sample Issue' };
  beforeEach(() => { dispatchToTarget.mockClear(); });
  const read = (kind, options) => {
    const push = vi.fn();
    const { current } = use({ hook: useReading, ...options });
    let route;
    act(() => { route = current.read(kind, magazine, push); });
    return { route, opened: push.mock.calls };
  };

  it('Read sends it where Read goes and opens no page', () => {
    person = 'robin';
    expect(read('read', { aim: ['den-tv'], here: false })).toEqual({ route: 'cast', opened: [] });
    expect(dispatchToTarget).toHaveBeenCalledWith(expect.objectContaining({ targetIds: ['den-tv'], show: { contentId: 'komga:book' } }));
  });

  it('Read here opens the reader, whatever is chosen', () => {
    person = 'robin';
    expect(read('readHere', { aim: ['den-tv'], here: false })).toEqual({ route: 'read', opened: [['read', { contentId: 'komga:book', label: 'Sample Issue' }]] });
    expect(dispatchToTarget).not.toHaveBeenCalled();
  });

  it('asks while the chosen screen cannot be named', () => {
    person = 'robin';
    expect(read('read', { aim: ['den-tv'], here: false, devices: [] })).toEqual({ route: 'ask', opened: [] });
  });
});
