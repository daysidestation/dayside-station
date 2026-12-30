// Put on display, from any title's menu: where it stands, at the front or off, and a new display.
import React from 'react';
import { MantineProvider } from '@mantine/core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const api = vi.hoisted(() => vi.fn());
vi.mock('../../../../../frontend/src/lib/api.mjs', async (original) => ({ ...(await original()), DaysideAPI: api }));

import { resetApiResourceCache } from '../../../../../frontend/src/lib/hooks/useApiResource.js';
import { DisplaysContext } from './DisplaysProvider.jsx';
import { displaysVisit } from './displaysMemory.js';
import { arrangeServer, refused, title } from './arrangeServer.fixture.mjs';
import { PutOnDisplayHost, PutOnDisplayProvider, usePutOnDisplay } from './PutOnDisplay.jsx';

let server;
let visits = 0;
const ITEM = { ...title('a4'), itemType: 'leaf' };
function Menu({ item }) {
  const { offers, open } = usePutOnDisplay();
  return offers(item) ? <button type="button" onClick={() => open(item)}>Put it</button> : <p>Not offered</p>;
}
function show(item = ITEM, mayArrange = true) {
  const visit = displaysVisit(`ada${visits += 1}`, `p${visits}`);
  return render(<MantineProvider><DisplaysContext.Provider value={{ shown: true, mayArrange, visit }}><PutOnDisplayProvider><Menu item={item} /><PutOnDisplayHost /></PutOnDisplayProvider></DisplaysContext.Provider></MantineProvider>);
}
const open = () => fireEvent.click(screen.getByRole('button', { name: 'Put it' }));
const sheet = () => screen.getByRole('dialog');
const on = async (name) => within(sheet()).findByRole('button', { name });
const notice = () => screen.getByRole('region', { name: 'Changes to what is on display' });

beforeEach(() => {
  localStorage.clear();
  resetApiResourceCache();
  vi.clearAllMocks();
  server = arrangeServer();
  api.mockImplementation(server.answer);
});

describe('who and what', () => {
  it('only for who may arrange, and only for what has a cover of its own', () => {
    const offered = (item, may) => { const { unmount } = show(item, may); const yes = Boolean(screen.queryByRole('button', { name: 'Put it' })); unmount(); return yes; };
    const holder = (type) => ({ ...title('x'), itemType: 'container', type, metadata: { type } });
    expect([true, false, null].map((may) => offered(ITEM, may))).toEqual([true, false, false]);
    expect(['show', 'album', 'series', 'collection', 'playlist', 'menu'].map((type) => offered(holder(type)))).toEqual([true, true, true, false, false, false]);
    expect(offered({ ...ITEM, id: 'x' })).toBe(false);
  });
});

describe('the sheet', () => {
  it('ticks the displays it stands on; a tap puts it at the front of another, and Undo takes it off', async () => {
    show();
    open();
    expect(sheet()).toHaveAccessibleName('Put Title a4 on display');
    expect([(await on(/^Display A/)).getAttribute('aria-pressed'), (await on(/^Display B/)).getAttribute('aria-pressed')]).toEqual(['true', 'false']);
    fireEvent.click(await on(/^Display B/));
    expect(screen.queryByRole('dialog')).toBeNull();
    await within(notice()).findByText('Put Title a4 on Display B');
    expect(server.log.at(-1)).toEqual(['PUT', 'displays/b', { revision: 'r1', pins: ['plex:a4', 'plex:b1', 'plex:b2'] }]);
    open();
    await waitFor(async () => expect((await on(/^Display B/)).getAttribute('aria-pressed')).toBe('true'));
    fireEvent.click(within(notice()).getByRole('button', { name: /^Undo/ }));
    await waitFor(() => expect(server.displays()[1].pins).toEqual(['plex:b1', 'plex:b2']));
  });

  it('a tap on a ticked one takes it off', async () => {
    show();
    open();
    fireEvent.click(await on(/^Display A/));
    await within(notice()).findByText('Left Title a4 out of Display A from now on');
    expect(server.log.at(-1)[2]).toEqual({ revision: 'r1', leaveOut: ['plex:aout', 'plex:a4'] });
  });

  it('makes a new display with it, on the tab chosen', async () => {
    show();
    open();
    await on(/^Display A/);
    fireEvent.change(within(sheet()).getByLabelText('New display'), { target: { value: 'Rainy days' } });
    expect(within(sheet()).getByLabelText('On tab')).toHaveValue('one');
    fireEvent.change(within(sheet()).getByLabelText('On tab'), { target: { value: 'two' } });
    fireEvent.click(await on('Make it'));
    await within(notice()).findByText('Made Rainy days with Title a4');
    expect(server.log.at(-1)).toEqual(['POST', 'displays', { revision: 'r1', name: 'Rainy days', tabs: ['two'], pins: ['plex:a4'] }]);
    expect(server.displays().at(-1).titles.map(({ id }) => id)).toEqual(['plex:a4']);
  });

  it('opened again before anything is read again, it ticks what the save answered, and the next tap is made from that', async () => {
    show();
    open();
    fireEvent.click(await on(/^Display B/));
    await within(notice()).findByText('Put Title a4 on Display B');
    api.mockImplementation((path, ...rest) => (path.includes('?title=') ? new Promise(() => {}) : server.answer(path, ...rest)));
    open();
    expect((await on(/^Display B/)).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(await on(/^Display C/));
    await within(notice()).findByText('Put Title a4 on Display C');
    expect(server.log.at(-1)).toEqual(['PUT', 'displays/c', { revision: 'r2', pins: ['plex:a4', 'plex:c1', 'plex:c2'] }]);
    fireEvent.click(within(notice()).getByRole('button', { name: /^Undo/ }));
    await within(notice()).findByText(/^Undone/);
    open();
    expect([(await on(/^Display B/)).getAttribute('aria-pressed'), (await on(/^Display C/)).getAttribute('aria-pressed')]).toEqual(['true', 'false']);
  });

  it('a read begun before a save never counts after it', async () => {
    show();
    open();
    await on(/^Display B/);
    let answerSave; let answerRead;
    const held = [new Promise((done) => { answerSave = done; }), new Promise((done) => { answerRead = done; })];
    api.mockImplementation(async (path, data, method) => {
      if (method === 'PUT') { await held[0]; return server.answer(path, data, method); }
      if (!path.includes('?title=')) return server.answer(path, data, method);
      const was = await server.answer(path);
      await held[1];
      return was;
    });
    fireEvent.click(await on(/^Display B/));
    open();
    await on(/^Display B/);
    answerSave();
    await within(notice()).findByText('Put Title a4 on Display B');
    answerRead();
    await act(async () => { await new Promise((done) => { setTimeout(done, 20); }); });
    expect((await on(/^Display B/)).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(await on(/^Display C/));
    await within(notice()).findByText('Put Title a4 on Display C');
    expect(server.log.filter(([method]) => method === 'PUT').map(([, , { revision }]) => revision)).toEqual(['r1', 'r2']);
  });

  it('is changed from what it shows, though Arrange was read before somebody else changed it', async () => {
    show();
    open();
    fireEvent.click(await on(/^Display B/));
    await within(notice()).findByText('Put Title a4 on Display B');
    server.elsewhere((was) => ({ ...was, displays: was.displays.map((each) => (each.id === 'c' ? { ...each, name: 'Changed' } : each)) }), null);
    open();
    fireEvent.click(await on(/^Changed/));
    await within(notice()).findByText('Put Title a4 on Changed');
  });

  it('says that it is not saved, wherever the person is, and that the displays cannot be read', async () => {
    show();
    open();
    server.fail.push(refused(500, {}));
    fireEvent.click(await on(/^Display B/));
    expect(await within(notice()).findByText(/^Not saved: Put Title a4 on Display B\./)).toBeInTheDocument();
    api.mockRejectedValue(refused(500, {}));
    resetApiResourceCache();
    open();
    expect(await within(sheet()).findByRole('button', { name: 'Retry' })).toBeInTheDocument();
  });
});

it('signed out, the sheet asks for a sign-in', async () => {
  show();
  api.mockRejectedValue(Object.assign(new Error('no'), { status: 401 }));
  open();
  expect(await within(sheet()).findByText('Sign in to see the displays')).toBeInTheDocument();
  expect(within(sheet()).queryByRole('button', { name: 'Retry' })).toBeNull();
});
