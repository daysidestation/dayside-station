import React from 'react';
import { act, render, fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { MantineProvider } from '@mantine/core';
import { MemoryRouter } from 'react-router-dom';
import { DaysideAPI, daysideApiResponse } from '@/lib/api.mjs';
import { clearToken, setToken } from '@/lib/auth.js';
import { PublicAuthContext } from '@/modules/Auth/PublicAuthContext.jsx';
import { FleetContext } from '../fleet/FleetProvider.jsx';
import { PeekContext } from '../peek/PeekContext.js';
import { joinZoom, zoomAvailability } from '../meetings/zoomApi.js';
import { describeShare, fetchShareTargets, playLinkOn } from '../search/link/shareLinkApi.js';
import { shareProposal } from './shareInput.js';
import { RemoteShape } from '../search/link/SendToScreen.jsx';
import { hostPage } from '../search/link/sharedPage.js';
import { ShareTabs } from './ShareTabs.jsx';
import { sortShare } from './shareSortApi.js';
import SharePage from './SharePage.jsx';

vi.mock('../search/link/shareLinkApi.js', () => ({ describeShare: vi.fn(), fetchLinkPreview: vi.fn(), fetchShareTargets: vi.fn(), playLinkOn: vi.fn() }));
vi.mock('../meetings/zoomApi.js', () => ({ zoomAvailability: vi.fn(), joinZoom: vi.fn() }));
vi.mock('@/lib/api.mjs', async original => ({ ...await original(), DaysideAPI: vi.fn(async () => ({})), daysideApiResponse: vi.fn(async () => ({ ok: false })) }));
vi.mock('./shareSortApi.js', () => ({ sortShare: vi.fn() }));
vi.mock('@/modules/Auth/LoginScreen.jsx', () => ({ default: ({ onLogin }) => <button onClick={onLogin}>Sign in</button> }));

const devices = [{ id: 'tv', name: 'Living Room TV' }];
const twoDevices = [...devices, { id: 'pc', name: 'Office Screen' }];
const url = 'https://youtu.be/amlOe66kYTw?t=62';
const queue = { playNext: vi.fn(), add: vi.fn() };
const getController = vi.fn(() => ({ queue }));
const onSent = vi.fn();
const keep = (label, extra) => ({ label, title: label + ' text', placeholder: '', saved: `Saved in ${label}.`, save: vi.fn(async () => null), ...extra });
let destinations;
const mount = (input, auth = null) => render(<PublicAuthContext.Provider value={auth}><MantineProvider><FleetContext.Provider value={{ devices }}>
  <PeekContext.Provider value={{ getController }}><ShareTabs proposal={shareProposal(input)} destinations={destinations} onSent={onSent} /></PeekContext.Provider>
</FleetContext.Provider></MantineProvider></PublicAuthContext.Provider>);
const selected = () => screen.getAllByRole('tab').find(tab => tab.getAttribute('aria-selected') === 'true').textContent;
const tabs = () => screen.getAllByRole('tab').map(tab => tab.textContent);
const open = label => fireEvent.click(screen.getByRole('tab', { name: label }));
// The split button's left part, which sends, and what its two lists offer.
const playNow = 'Play now on Living Room TV';
const choose = async (list, name) => { fireEvent.click(screen.getByRole('button', { name: list })); fireEvent.click(await screen.findByRole('menuitem', { name })); };
const enter = field => fireEvent.keyDown(field, { key: 'Enter' });

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  hostPage(null);
  setToken('synthetic-token');
  destinations = { note: keep('Note'), journal: keep('Journal'), food: keep('Food') };
  describeShare.mockResolvedValue({ kind: 'video', title: 'Overture', contentId: 'youtube:amlOe66kYTw', startSeconds: 62 });
  fetchShareTargets.mockResolvedValue({ targets: [{ id: 'living', device: 'tv' }, { id: 'ghost', device: 'unknown' }] });
  playLinkOn.mockResolvedValue({ ok: true });
  sortShare.mockResolvedValue(null);
});

it.each([['Play now', 'play'], ['Play next', 'playNext'], ['Add to queue', 'add']])('sends as the button says, and choosing how sends nothing: %s', async (label, action) => {
  mount({ url });
  await screen.findByLabelText(playNow);
  expect(screen.queryByText('ghost')).toBeNull();
  expect(playLinkOn).not.toHaveBeenCalled();
  expect(getController).not.toHaveBeenCalled();
  if (action !== 'play') await choose('Other ways', label);
  expect(playLinkOn).not.toHaveBeenCalled();
  expect(queue[action] ?? playLinkOn).not.toHaveBeenCalled();
  fireEvent.click(screen.getByLabelText(`${label} on Living Room TV`));
  if (action === 'play') await waitFor(() => expect(playLinkOn).toHaveBeenCalledWith(url, 'living'));
  else {
    expect(getController).toHaveBeenCalledWith('tv');
    expect(queue[action]).toHaveBeenCalledWith({ contentId: 'youtube:amlOe66kYTw' });
    expect(playLinkOn).not.toHaveBeenCalled();
  }
  await waitFor(() => expect(onSent).toHaveBeenCalledWith(expect.objectContaining({ url, screen: 'Living Room TV', action, title: 'Overture' })));
  expect(screen.getByRole('status').textContent).toContain('Living Room TV');
});

it('says when a link was refused, and records nothing', async () => {
  playLinkOn.mockResolvedValue({ ok: false });
  mount({ url });
  fireEvent.click(await screen.findByLabelText(playNow));
  await screen.findByText(/did not start this/, { selector: '[role=status]' });
  expect(onSent).not.toHaveBeenCalled();
});

it('says so when the screen it was sent to gives up on it, and takes it back when it plays', async () => {
  playLinkOn.mockResolvedValue({ ok: true });
  const [{ id }] = devices;
  let problem = { kind: 'failed', at: 1 };
  const listeners = new Set();
  const store = { getEntry: which => which === id ? { snapshot: { meta: { problem } } } : null, subscribeAll: fn => { listeners.add(fn); return () => listeners.delete(fn); } };
  const report = next => act(() => { problem = next; listeners.forEach(fn => fn()); });
  const page = render(<PublicAuthContext.Provider value={null}><MantineProvider><FleetContext.Provider value={{ devices, store }}>
    <PeekContext.Provider value={{ getController }}><ShareTabs proposal={shareProposal({ url })} destinations={destinations} /></PeekContext.Provider>
  </FleetContext.Provider></MantineProvider></PublicAuthContext.Provider>);
  fireEvent.click(await screen.findByLabelText(playNow));
  // The problem it had before the send says nothing about this.
  await screen.findByText('Sent to Living Room TV', { selector: '[role=status]' });
  report({ kind: 'waiting', at: 2, reason: 'media-error-unplayable' });
  await screen.findByText(/Living Room TV couldn’t play this/, { selector: '[role=status]' });
  report(null);
  await screen.findByText('Sent to Living Room TV', { selector: '[role=status]' });
  page.unmount();
  expect(listeners.size).toBe(0);
});

it('holds the place of the choice of device while the link is looked up', async () => {
  describeShare.mockReturnValue(new Promise(() => {}));
  mount({ url });
  await waitFor(() => expect(document.querySelector('.ds-slot--loading .share-page__said')).toBeTruthy());
  expect(document.querySelector('.share-page__said').closest('[aria-hidden="true"]')).toBeTruthy();
  expect(screen.getByRole('status').textContent).toBe('Checking link and screens…');
  expect(screen.queryByRole('alert')).toBeNull();
});

it('the remote has its shape before its code is here: controls for a film, a page for pages', () => {
  const view = render(<MantineProvider><RemoteShape /></MantineProvider>);
  expect(view.container.querySelectorAll('.share-page__remote-seek .ds-skeleton, .share-page__remote-bar .ds-skeleton')).toHaveLength(6);
  view.rerender(<MantineProvider><RemoteShape paged /></MantineProvider>);
  expect(view.container.querySelector('.share-page__remote')).toBeNull();
  expect(view.container.querySelector('.share-page__remote-pages')).toBeTruthy();
});

it('gives a remote to the screen that plays this, now or when opened again, and none for anything else', async () => {
  const listeners = new Set();
  let entries = new Map();
  const report = (item, state = 'playing') => act(() => { entries = new Map([['tv', { snapshot: { state, currentItem: item, queue: { items: [], currentIndex: -1 }, meta: {} } }]]); listeners.forEach(fn => fn()); });
  const store = { getAll: () => entries, getEntry: id => entries.get(id) ?? null, subscribeAll: fn => { listeners.add(fn); return () => listeners.delete(fn); } };
  const pause = vi.fn(async () => {});
  const controller = { queue, subscribe: store.subscribeAll, getSnapshot: () => entries.get('tv')?.snapshot ?? null, transport: { pause }, config: {}, capabilities: { seekable: true } };
  const show = () => render(<PublicAuthContext.Provider value={null}><MantineProvider><FleetContext.Provider value={{ devices: twoDevices, store }}>
    <PeekContext.Provider value={{ getController: () => controller }}><ShareTabs proposal={shareProposal({ url })} destinations={destinations} /></PeekContext.Provider>
  </FleetContext.Provider></MantineProvider></PublicAuthContext.Provider>);
  fetchShareTargets.mockResolvedValue({ targets: [{ id: 'living', device: 'tv' }, { id: 'office', device: 'pc' }] });
  const remote = () => screen.queryByRole('region', { name: 'Remote for Living Room TV' });
  report({ contentId: 'plex:1', title: 'Something else' });
  const first = show();
  // It asks before it ends what is on, and queueing ends nothing.
  fireEvent.click(await screen.findByLabelText(playNow));
  expect(screen.getByText('On Living Room TV now: Something else')).toBeTruthy();
  // The question stands where the button was.
  expect(screen.queryByLabelText(playNow)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Keep it' }));
  expect(screen.queryByText('On Living Room TV now: Something else')).toBeNull();
  expect(playLinkOn).not.toHaveBeenCalled();
  fireEvent.click(screen.getByLabelText(playNow));
  fireEvent.click(screen.getByRole('button', { name: 'Play this instead' }));
  await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Sent to Living Room TV'));
  expect(playLinkOn).toHaveBeenCalledTimes(1);
  expect(remote()).toBeNull();
  // It plays as the station's own file, under another id.
  report({ contentId: 'files:overture.mp4', title: 'Overture (Live)' });
  await waitFor(() => expect(remote()).toBeTruthy());
  expect(screen.queryByText('Sent to Living Room TV')).toBeNull();
  // The controls come first, under the name of the screen; another one in that list is where it would go next.
  expect(screen.queryByLabelText('Other ways')).toBeNull();
  await choose('Screen: Living Room TV', /^Office Screen/);
  expect(screen.queryByLabelText(playNow)).toBeNull();
  expect(screen.getByLabelText('Play now on Office Screen')).toBeTruthy();
  expect(playLinkOn).toHaveBeenCalledTimes(1);
  await choose('Screen: Office Screen', /^Living Room TV/);
  expect(screen.queryByLabelText('Other ways')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
  expect(pause).toHaveBeenCalledTimes(1);
  report(null, 'idle');
  expect(remote()).toBeNull();
  expect(screen.queryByText('Sent to Living Room TV')).toBeNull();
  first.unmount();
  report({ contentId: 'youtube:amlOe66kYTw', title: 'Overture' }, 'paused');
  show();
  await waitFor(() => expect(remote()).toBeTruthy());
});

it('treats a meeting as one more link: same tabs, no preview, no sorting, no history, no launch unasked', async () => {
  zoomAvailability.mockResolvedValue({ available: true });
  joinZoom.mockResolvedValue({ status: 'launched', observedInFront: true });
  mount({ text: 'Join https://zoom.us/j/123456789?pwd=secret' });
  const join = await screen.findByLabelText('Join on Living Room TV');
  expect(tabs()).toEqual(['Screen', 'Note', 'Journal', 'Food']);
  expect(document.body.textContent).not.toContain('secret');
  expect(describeShare).not.toHaveBeenCalled();
  expect(sortShare).not.toHaveBeenCalled();
  expect(joinZoom).not.toHaveBeenCalled();
  fireEvent.click(join);
  await screen.findByText('Zoom opened on Living Room TV', { selector: '[role=status]' });
  expect(onSent).not.toHaveBeenCalled();
  expect(join.closest('button').disabled).toBe(true);
});

it('opens a page on no list as a note at once, title first, with no Screen tab and nothing looked up', async () => {
  mount({ url: 'https://example.org/story', title: 'A story' });
  expect(screen.getByLabelText('Note text').value).toBe('A story\nhttps://example.org/story');
  expect(screen.queryByText(/plays on a screen/)).toBeNull();
  await act(async () => {});
  expect(describeShare).not.toHaveBeenCalled();
  expect(tabs()).toEqual(['Note', 'Journal', 'Food']);
  expect(fetchShareTargets).not.toHaveBeenCalled();
  expect(sortShare).not.toHaveBeenCalled();
});

it('keeps the Screen tab and says so when the check fails', async () => {
  describeShare.mockRejectedValue(new Error('offline'));
  mount({ url });
  await screen.findByRole('alert');
  expect(selected()).toBe('Screen');
  open('Note');
  expect(screen.getByLabelText('Note text').value).toBe(url);
});

it('opens on the suggested tab and saves only when asked', async () => {
  sortShare.mockResolvedValue('food');
  mount({ text: 'two eggs' });
  await waitFor(() => expect(selected()).toBe('Food'));
  expect(destinations.food.save).not.toHaveBeenCalled();
  const field = screen.getByLabelText('Food text');
  fireEvent.keyDown(field, { key: 'Enter', shiftKey: true });
  expect(destinations.food.save).not.toHaveBeenCalled();
  enter(field);
  await screen.findByText('Saved in Food.');
  expect(destinations.food.save).toHaveBeenCalledWith({ text: 'two eggs', source: null, at: expect.any(Number) }, expect.stringMatching(/^[0-9a-f-]{36}$/));
  expect(destinations.note.save).not.toHaveBeenCalled();
});

it('holds Save while it decides, and never moves a tab the person picked', async () => {
  let answer;
  sortShare.mockReturnValue(new Promise(resolve => { answer = resolve; }));
  mount({ text: 'dinner with Sam' });
  expect(selected()).toBe('Note');
  enter(screen.getByLabelText('Note text'));
  expect(destinations.note.save).not.toHaveBeenCalled();
  open('Journal');
  fireEvent.change(screen.getByLabelText('Journal text'), { target: { value: 'Dinner with Sam!' } });
  answer('food');
  await Promise.resolve();
  expect(selected()).toBe('Journal');
  open('Note');
  expect(screen.getByLabelText('Note text').value).toBe('Dinner with Sam!');
});

it.each([null, 'constructor', 'gone'])('falls back to a note when the suggestion is %s', async answer => {
  sortShare.mockResolvedValue(answer);
  mount({ text: 'hello' });
  await waitFor(() => expect(screen.getByText('Save').closest('button').disabled).toBe(false));
  expect(selected()).toBe('Note');
});

it('repeats a failed save as the same entry, and an edited one as new', async () => {
  sortShare.mockResolvedValue('journal');
  const { save } = destinations.journal;
  save.mockRejectedValue(new Error('offline'));
  mount({ text: 'One' });
  await waitFor(() => expect(selected()).toBe('Journal'));
  const field = screen.getByLabelText('Journal text');
  for (const times of [1, 2]) {
    enter(field);
    await waitFor(() => expect(save).toHaveBeenCalledTimes(times));
    await screen.findByText(/will not be added twice/);
  }
  fireEvent.change(field, { target: { value: 'Two' } });
  enter(field);
  await waitFor(() => expect(save).toHaveBeenCalledTimes(3));
  const ids = save.mock.calls.map(([, id]) => id);
  expect(ids[0]).toBe(ids[1]);
  expect(ids[2]).not.toBe(ids[0]);
});

it('asks for sign-in at the save, and again when it has ended, keeping the text and tab', async () => {
  clearToken();
  sortShare.mockResolvedValue('food');
  mount({ text: 'Keep me' });
  await waitFor(() => expect(selected()).toBe('Food'));
  enter(screen.getByLabelText('Food text'));
  expect(destinations.food.save).not.toHaveBeenCalled();
  setToken('synthetic-token');
  fireEvent.click(await screen.findByText('Sign in'));
  destinations.food.save.mockRejectedValueOnce(Object.assign(new Error('ended'), { status: 401 }));
  enter(await screen.findByLabelText('Food text'));
  fireEvent.click(await screen.findByText('Sign in'));
  expect((await screen.findByLabelText('Food text')).value).toBe('Keep me');
});

it('in the phone app a save goes to the server without a form, and a refused one stays to be sent again as the same entry', async () => {
  window.dayside = { deviceId: 'phone' };
  try {
    clearToken();
    destinations.note.save.mockReset().mockRejectedValueOnce(Object.assign(new Error('ended'), { status: 401 })).mockResolvedValue(null);
    mount({ text: 'Keep me' });
    await waitFor(() => expect(screen.getByText('Save').closest('button').disabled).toBe(false));
    enter(screen.getByLabelText('Note text'));
    expect((await screen.findByRole('alert')).textContent).toBe('This phone isn’t signed in yet. Try again.');
    expect(screen.queryByText('Sign in')).toBeNull();
    expect(screen.getByLabelText('Note text').value).toBe('Keep me');
    enter(screen.getByLabelText('Note text'));
    await waitFor(() => expect(screen.queryByLabelText('Note text')).toBeNull());
    const [[, first], [, second]] = destinations.note.save.mock.calls;
    expect(second).toBe(first);
  } finally { delete window.dayside; }
});

it('leaves a cookie-only session to the server, and shows a refusal', async () => {
  clearToken();
  destinations.note.save.mockResolvedValue('These notes belong to another user');
  mount({ text: 'Hi' }, { data: { sessionMode: 'scoped' } });
  await waitFor(() => expect(screen.getByText('Save').closest('button').disabled).toBe(false));
  enter(screen.getByLabelText('Note text'));
  expect((await screen.findByRole('alert')).textContent).toBe('These notes belong to another user');
});

it('keeps a link share in the address, follows back/forward, and lists recent shares', async () => {
  localStorage.setItem('dayside.share.history', JSON.stringify([{ url: 'https://video.example/old.mp4', title: 'Old one', screen: 'Living Room TV', action: 'play', at: Date.now() }]));
  const href = 'http://localhost/share#url=' + encodeURIComponent(url);
  render(<MantineProvider><MemoryRouter><SharePage takeEntry={() => href} destinations={destinations} /></MemoryRouter></MantineProvider>);
  await waitFor(() => expect(location.hash).toBe('#url=' + encodeURIComponent(url)));
  // History waits where a share starts; beside one it would only compete with it.
  expect(screen.queryByLabelText('Share again: Old one')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Share something else' }));
  fireEvent.click(await screen.findByLabelText('Share again: Old one'));
  await waitFor(() => expect(location.hash).toBe('#url=' + encodeURIComponent('https://video.example/old.mp4')));
  fireEvent.click(screen.getByRole('button', { name: 'Share something else' }));
  await waitFor(() => expect(location.hash).toBe(''));
  expect(screen.getByLabelText('Share again: Old one')).toBeTruthy();
});

it('says what is wrong with a link, and the right one can be pasted there', async () => {
  const href = 'http://localhost/share#url=' + encodeURIComponent('https://video.example/' + 'a'.repeat(2100));
  render(<MantineProvider><MemoryRouter><SharePage takeEntry={() => href} destinations={destinations} /></MemoryRouter></MantineProvider>);
  expect(screen.getByRole('alert').textContent).toBe('This is too long to share. Paste a shorter link or note.');
  fireEvent.paste(screen.getByLabelText('Link or text'), { clipboardData: { getData: () => url } });
  await waitFor(() => expect(location.hash).toBe('#url=' + encodeURIComponent(url)));
  expect(screen.queryByRole('alert')).toBeNull();
});

it('looks a link up once while the household\'s screens are still arriving', async () => {
  const all = ['tv', 'a', 'b', 'c', 'd'].map(id => ({ id, name: id === 'tv' ? 'Living Room TV' : id }));
  const page = count => <PublicAuthContext.Provider value={null}><MantineProvider><FleetContext.Provider value={{ devices: all.slice(0, count) }}>
    <PeekContext.Provider value={{ getController }}><ShareTabs proposal={shareProposal({ url })} destinations={destinations} onSent={onSent} /></PeekContext.Provider>
  </FleetContext.Provider></MantineProvider></PublicAuthContext.Provider>;
  const view = render(page(1));
  for (const count of [2, 3, 4, 5]) view.rerender(page(count));
  await screen.findByText('Living Room TV');
  expect(describeShare).toHaveBeenCalledTimes(1);
});

const mappedShare = { url: 'https://photos.example/photos/1', play: ['immich:1'], name: 'Beach' };

it('sends what a mapping read with the link, to look and to play', async () => {
  mount(mappedShare);
  fireEvent.click(await screen.findByLabelText(playNow));
  const sent = { play: ['immich:1'], details: { title: 'Beach' } };
  expect(describeShare).toHaveBeenCalledWith(mappedShare.url, expect.objectContaining({ sent }));
  await waitFor(() => expect(playLinkOn).toHaveBeenCalledWith(mappedShare.url, 'living', { sent }));
  expect(screen.queryByText(/Your mapping/)).toBeNull();
  await waitFor(() => expect(onSent).toHaveBeenCalledWith(expect.objectContaining({ sent })));
});

it('says so in one line when the mapping found nothing, whether or not the page did', async () => {
  describeShare.mockResolvedValueOnce({ kind: 'video', title: 'Beach', contentId: 'url:x', missed: 1 });
  const first = mount(mappedShare);
  await screen.findByText('Your mapping for photos.example did not work, so this is the next thing it could find.');
  first.unmount();
  describeShare.mockResolvedValueOnce(null);
  mount(mappedShare);
  await screen.findByText('Your mapping for photos.example found nothing to play.');
  expect(selected()).toBe('Note');
});

it('asks which one when a page has several, and picks none itself', async () => {
  const onPick = vi.fn();
  describeShare.mockResolvedValue({ kind: 'choices', title: 'Clips', choices: [{ url: 'https://a.example/1.mp4', title: 'One', cover: null }, { url: 'https://a.example/2.mp4', title: 'Two', cover: null }] });
  render(<MantineProvider><FleetContext.Provider value={{ devices }}><PeekContext.Provider value={{ getController }}>
    <ShareTabs proposal={shareProposal({ url: 'https://a.example/all.mp4' })} destinations={destinations} onPick={onPick} /></PeekContext.Provider></FleetContext.Provider></MantineProvider>);
  fireEvent.click(await screen.findByText('Two'));
  expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ url: 'https://a.example/2.mp4' }));
  expect(playLinkOn).not.toHaveBeenCalled();
});

it('offers the screens before a slow cover, then shows it', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    const answer = { kind: 'video', title: 'Overture', contentId: 'url:x' };
    describeShare.mockResolvedValueOnce({ ...answer, more: true }).mockResolvedValueOnce({ ...answer, thumbnail: 'https://a.example/c.jpg' });
    const { container } = mount({ url: 'https://a.example/v.mp4' });
    await screen.findByText('Living Room TV');
    expect(container.querySelector('img')).toBeNull();
    await vi.advanceTimersByTimeAsync(4100);
    await waitFor(() => expect(container.querySelector('img')?.src).toBe('https://a.example/c.jpg'));
  } finally { vi.useRealTimers(); }
});

it('draws what it found last time at once, and still looks again', async () => {
  const first = mount({ url });
  await screen.findByText('Living Room TV');
  first.unmount();
  describeShare.mockResolvedValue({ kind: 'video', title: 'Overture (new name)', contentId: 'youtube:amlOe66kYTw' });
  mount({ url });
  expect(screen.getByText('Overture')).toBeTruthy();
  fireEvent.click(screen.getByLabelText(playNow));
  await waitFor(() => expect(playLinkOn).toHaveBeenCalledWith(url, 'living'));
  await screen.findByText('Overture (new name)');
});

it('keeps what it knew when the second look fails', async () => {
  const first = mount({ url });
  await screen.findByText('Living Room TV');
  first.unmount();
  describeShare.mockRejectedValue(new Error('offline'));
  mount({ url });
  await waitFor(() => expect(describeShare).toHaveBeenCalledTimes(2));
  await act(async () => {});
  expect(screen.getByText('Living Room TV')).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
});

it('opens as a note at once when nothing here played last time', async () => {
  describeShare.mockResolvedValue(null);
  const first = mount({ url });
  await screen.findByLabelText('Note text');
  first.unmount();
  mount({ url });
  expect(selected()).toBe('Note');
});

it('never keeps a meeting', async () => {
  zoomAvailability.mockResolvedValue({ available: true });
  mount({ text: 'Join https://zoom.us/j/123456789?pwd=secret' });
  await screen.findByLabelText('Join on Living Room TV');
  expect(JSON.stringify(localStorage)).not.toContain('zoom');
});

it('forgetting one link forgets what it was found to be, and no other', async () => {
  const other = 'https://video.example/other.mp4';
  const found = u => ({ key: u, answer: null, screens: [], at: Date.now() });
  localStorage.setItem('dayside.share.found', JSON.stringify([found(url), found(`${url}\nfiles:x`), found(other)]));
  localStorage.setItem('dayside.share.history', JSON.stringify([{ url, title: 'Old one', at: Date.now() }]));
  render(<MantineProvider><MemoryRouter><SharePage takeEntry={() => 'http://localhost/share'} destinations={destinations} /></MemoryRouter></MantineProvider>);
  fireEvent.click(screen.getByLabelText('Remove Old one from history'));
  expect(JSON.parse(localStorage.getItem('dayside.share.found')).map(e => e.key)).toEqual([other]);
});

it('a page address is not offered as a meal, and what is typed there stays there', async () => {
  destinations.food.takesLinks = false;
  describeShare.mockResolvedValueOnce(null);
  mount({ url });
  expect((await screen.findByLabelText('Note text')).value).toContain(url);
  open('Food');
  expect(screen.getByLabelText('Food text').value).toBe('');
  expect(screen.queryByText(/Nothing at this link plays/)).toBeNull();
  fireEvent.change(screen.getByLabelText('Food text'), { target: { value: 'Two eggs' } });
  open('Note');
  expect(screen.getByLabelText('Note text').value).toContain(url);
  open('Food');
  enter(screen.getByLabelText('Food text'));
  await waitFor(() => expect(destinations.food.save).toHaveBeenCalledWith({ text: 'Two eggs', source: null, at: expect.any(Number) }, expect.any(String)));
});

it('someone waiting on the Screen tab is taken to the note when nothing plays', async () => {
  let answer;
  describeShare.mockReturnValueOnce(new Promise(resolve => { answer = resolve; }));
  mount({ url });
  open('Note');
  open('Screen');
  await waitFor(() => expect(describeShare).toHaveBeenCalled());
  await act(async () => answer(null));
  expect(tabs()).toEqual(['Note', 'Journal', 'Food']);
  expect(selected()).toBe('Note');
});

it('selected words can be a meal', async () => {
  destinations.food.takesLinks = false;
  mount({ text: 'Two eggs and toast' });
  open('Food');
  expect(screen.getByLabelText('Food text').value).toBe('Two eggs and toast');
});

it('puts removed history back', async () => {
  localStorage.setItem('dayside.share.history', JSON.stringify([{ url: 'https://video.example/old.mp4', title: 'Old one', at: Date.now() }]));
  render(<MantineProvider><MemoryRouter><SharePage takeEntry={() => 'http://localhost/share'} destinations={destinations} /></MemoryRouter></MantineProvider>);
  for (const press of [() => screen.getByText('Clear all'), () => screen.getByLabelText('Remove Old one from history')]) {
    fireEvent.click(press());
    expect(screen.queryByLabelText('Share again: Old one')).toBeNull();
    fireEvent.click(screen.getByText('Undo'));
    expect(screen.getByLabelText('Share again: Old one')).toBeTruthy();
    expect(JSON.parse(localStorage.getItem('dayside.share.history'))).toHaveLength(1);
  }
});

it('says why a link that plays nowhere opens as a note', async () => {
  describeShare.mockResolvedValueOnce(null);
  mount({ url });
  await screen.findByText('Nothing at this link plays on a screen. You can keep it here instead.');
  expect(await screen.findByLabelText('Note text')).toBeTruthy();
});

it('keeps the cover in one box from the first drawing to the picture', async () => {
  describeShare.mockResolvedValue({ kind: 'video', title: 'Overture', contentId: 'url:x', thumbnail: 'https://a.example/tall.jpg' });
  const { container } = mount({ url });
  const box = () => container.querySelector('.share-page__cover');
  expect(box().querySelector('svg')).toBeTruthy();
  await screen.findByText('Living Room TV');
  expect(box().hasAttribute('data-there')).toBe(false);
  fireEvent.load(box().querySelector('img'));
  expect(box().querySelector('.share-page__cover-fill').style.backgroundImage).toContain('tall.jpg');
  expect(box().querySelector('svg')).toBeNull();
});

it('lists a screen as the Library does: its kind, its name, and its room only when the name leaves it out', async () => {
  const rooms = [{ id: 'tv', name: 'Living Room TV', type: 'shield-tv', location: 'Living Room' }, { id: 'pc', name: 'Office Screen', type: 'linux-pc', location: 'Study' }];
  fetchShareTargets.mockResolvedValue({ targets: [{ id: 'living', device: 'tv' }, { id: 'office', device: 'pc' }] });
  render(<MantineProvider><FleetContext.Provider value={{ devices: rooms }}><PeekContext.Provider value={{ getController }}>
    <ShareTabs proposal={shareProposal({ url })} destinations={destinations} /></PeekContext.Provider></FleetContext.Provider></MantineProvider>);
  fireEvent.click(await screen.findByRole('button', { name: 'Screen: Living Room TV' }));
  const [tv, pc] = await screen.findAllByRole('menuitem');
  expect(tv.textContent).toBe('Living Room TVNot reporting');
  expect(pc.textContent).toBe('Office ScreenStudy · Not reporting');
  expect(tv.querySelector('.tabler-icon-device-tv')).toBeTruthy();
  expect(pc.querySelector('.tabler-icon-device-desktop')).toBeTruthy();
});

it('opens on the screen chosen last, passes over one that is gone, and sends nothing for choosing', async () => {
  const show = (devices, targets) => {
    fetchShareTargets.mockResolvedValue({ defaultTarget: 'living', targets });
    return render(<MantineProvider><FleetContext.Provider value={{ devices }}><PeekContext.Provider value={{ getController }}>
      <ShareTabs proposal={shareProposal({ url })} destinations={destinations} /></PeekContext.Provider></FleetContext.Provider></MantineProvider>);
  };
  const both = [{ id: 'office', device: 'pc' }, { id: 'living', device: 'tv' }];
  const first = show(twoDevices, both);
  // The station's own choice, until there is a last one.
  await screen.findByLabelText(playNow);
  await choose('Screen: Living Room TV', /Office Screen/);
  expect(screen.getByLabelText('Play now on Office Screen')).toBeTruthy();
  expect(playLinkOn).not.toHaveBeenCalled();
  first.unmount();
  const second = show(twoDevices, both);
  fireEvent.click(await screen.findByLabelText('Play now on Office Screen'));
  await waitFor(() => expect(playLinkOn).toHaveBeenCalledWith(url, 'office'));
  second.unmount();
  localStorage.removeItem('dayside.share.found');
  show(devices, [both[1]]);
  await screen.findByLabelText(playNow);
});

const inHost = given => hostPage({ position: async () => null, html: async () => null, playing: vi.fn(), settings: vi.fn(), keepPlay: vi.fn(async () => null), ...given });

it('tells Dispatch what a screen plays, and not what was only queued or refused', async () => {
  const playing = vi.fn();
  inHost({ playing });
  playLinkOn.mockResolvedValueOnce({ ok: false, status: 409 });
  mount({ url });
  fireEvent.click(await screen.findByLabelText(playNow));
  await screen.findByText(/did not start this/, { selector: '[role=status]' });
  await choose('Other ways', 'Add to queue');
  fireEvent.click(screen.getByLabelText('Add to queue on Living Room TV'));
  await waitFor(() => expect(onSent).toHaveBeenCalledTimes(1));
  expect(playing).not.toHaveBeenCalled();
  await choose('Other ways', 'Play now');
  fireEvent.click(screen.getByLabelText(playNow));
  await waitFor(() => expect(playing).toHaveBeenCalledWith(url));
});

it.each([
  ['where the page has got to', { seconds: 130.7, length: 346 }, 130],
  ['the beginning, when the page shows an advertisement', { seconds: 12, length: 30 }, null],
  ['the beginning, when the page is all but over', { seconds: 340, length: 346 }, null],
  ['the beginning, when the page does not answer', undefined, null],
])('starts a screen at %s', async (_, position, startSeconds) => {
  describeShare.mockResolvedValue({ kind: 'video', title: 'Overture', contentId: 'youtube:amlOe66kYTw', durationSec: 345 });
  inHost({ position: async () => position });
  mount({ url });
  fireEvent.click(await screen.findByLabelText(playNow));
  await waitFor(() => expect(playLinkOn).toHaveBeenCalledWith(url, 'living', ...(startSeconds ? [{ startSeconds }] : [])));
  await screen.findByText(startSeconds ? 'Sent to Living Room TV, from 2:10' : 'Sent to Living Room TV', { selector: '[role=status]' });
});

it('in Dispatch, offers the last screens and keeps the press while the station is away', async () => {
  const keepPlay = vi.fn(async () => 'Kept for Living Room TV.');
  inHost({ keepPlay });
  const { unmount } = mount({ url });
  await screen.findByLabelText(playNow);
  unmount();
  const other = 'https://youtu.be/another';
  describeShare.mockRejectedValue(new Error('offline'));
  playLinkOn.mockRejectedValue(new TypeError('Failed to fetch'));
  mount({ url: other, title: 'Another' });
  fireEvent.click(await screen.findByLabelText(playNow));
  await screen.findByText('Kept for Living Room TV.');
  expect(keepPlay).toHaveBeenCalledWith({ url: other, target: 'living', name: 'Living Room TV', options: { tabTitle: 'Another' } });
  expect(onSent).not.toHaveBeenCalled();
});

it('in Dispatch, saves without asking anybody to sign in, and says when it will be sent later', async () => {
  clearToken();
  inHost();
  destinations.note.save.mockResolvedValue({ waiting: 'Kept on this computer.' });
  mount({ text: 'Milk', to: 'note' });
  fireEvent.click(await screen.findByRole('button', { name: 'Save' }));
  await screen.findByText('Kept on this computer.');
  expect(sortShare).not.toHaveBeenCalled();
});

it('asks once more by itself when a link cannot be looked up, then offers to try again', async () => {
  describeShare.mockRejectedValue(new Error('offline'));
  mount({ url });
  const again = await screen.findByRole('button', { name: 'Try again' }, { timeout: 4000 });
  expect(screen.getByRole('alert')).toHaveTextContent('Your station could not look this link up.');
  expect(describeShare).toHaveBeenCalledTimes(2);
  describeShare.mockResolvedValue({ kind: 'video', title: 'Overture', contentId: 'youtube:amlOe66kYTw' });
  fireEvent.click(again);
  await screen.findByText('Living Room TV');
});

it.each([[401, 'Sign in to see what this link playsSign in'], [403, 'This browser can’t see what this link plays']])('a link refused with %i is asked for once and says why', async (status, words) => {
  describeShare.mockRejectedValue(Object.assign(new Error('refused'), { status }));
  mount({ url });
  expect(await screen.findByRole('alert', {}, { timeout: 4000 })).toHaveTextContent(new RegExp(`^${words}$`));
  expect(describeShare).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
});

it('hands a page that plays nowhere to the app that keeps pages, and the page of a video as well', async () => {
  destinations.note.Page = ({ url: at, title, onSave }) => <button onClick={() => onSave({ title: 'Bees', body: 'Buzz' }, 'Bees')}>Keep {title} from {at}</button>;
  const page = 'https://example.org/bees';
  const { unmount } = mount({ url: page, title: 'Bees' });
  fireEvent.click(await screen.findByRole('button', { name: `Keep Bees from ${page}` }));
  await screen.findByText('Saved in Note.');
  expect(destinations.note.save.mock.calls).toEqual([[{ title: 'Bees', body: 'Buzz', at: expect.any(Number) }, expect.any(String)]]);
  open('Journal');
  expect(screen.getByRole('textbox')).toBeTruthy();
  unmount();
  const again = mount({ url });
  await screen.findByLabelText(playNow);
  open('Note');
  await screen.findByRole('button', { name: /^Keep/ });
  again.unmount();
  mount({ url, to: 'note' });
  await screen.findByRole('button', { name: /^Keep/ });
});

it('opens a destination’s app from its own tab only, with nothing saved', async () => {
  destinations.note.app = { label: 'Open Notes', path: '/notes' };
  mount({ text: 'Bees' });
  const link = await screen.findByRole('link', { name: 'Open Notes' });
  expect(link.getAttribute('href')).toBe(location.origin + '/notes');
  expect(link.getAttribute('target')).toBe('_blank');
  open('Journal');
  expect(screen.queryByRole('link', { name: 'Open Notes' })).toBeNull();
  delete destinations.note.app;
});

it('saves what was typed in the address bar as it opens, once, and only for Dispatch', async () => {
  destinations.note.app = { label: 'Open Notes', path: '/notes' };
  const typed = { text: 'e = mc^2', now: '1' };
  const page = mount(typed);
  await act(async () => {});
  expect(destinations.note.save).not.toHaveBeenCalled();
  page.unmount();
  sortShare.mockClear();
  hostPage({});
  mount(typed);
  await screen.findByText('Saved in Note.');
  expect(destinations.note.save).toHaveBeenCalledExactlyOnceWith({ text: 'e = mc^2', source: null, at: expect.any(Number) }, expect.any(String));
  expect(sortShare).not.toHaveBeenCalled();
  expect(screen.getByRole('link', { name: 'Open Notes' }).getAttribute('href')).toBe(location.origin + '/notes');
});

it('an audiobook from a link is listened to, and still plays next', async () => {
  describeShare.mockResolvedValue({ kind: 'video', format: 'audio', type: 'audiobook', title: 'Tales', contentId: 'abs:b1' });
  render(<MantineProvider><FleetContext.Provider value={{ devices }}><PeekContext.Provider value={{ getController }}>
    <ShareTabs proposal={shareProposal({ url })} destinations={destinations} /></PeekContext.Provider></FleetContext.Provider></MantineProvider>);
  await screen.findByRole('button', { name: 'Listen now on Living Room TV' });
  await choose('Other ways', 'Play next');
});

it('reads a book on every screen that shows pages, and shows a photo', async () => {
  const mac = { id: 'mac', name: 'Study Mac', type: 'browser', owner: 'pat' };
  const registry = { byId: new Map([['fleet:mac', { capabilities: { reading: ['turn', 'view'] } }], ['fleet:pc', { capabilities: { reading: [] } }]]) };
  const show = () => render(<MantineProvider><FleetContext.Provider value={{ devices: [...twoDevices, mac], registry }}>
    <PeekContext.Provider value={{ getController }}><ShareTabs proposal={shareProposal({ url: 'https://comics.example/book/0ABCDEFGHJKMN' })} destinations={destinations} /></PeekContext.Provider>
  </FleetContext.Provider></MantineProvider>);
  describeShare.mockResolvedValue({ kind: 'video', format: 'readable_paged', title: 'Bees', contentId: 'komga:0ABCDEFGHJKMN' });
  const book = show();
  await screen.findByRole('button', { name: 'Read on Living Room TV' });
  // A book is opened, and never put in a queue.
  expect(screen.queryByRole('button', { name: 'Other ways' })).toBeNull();
  await choose('Screen: Living Room TV', /^Study Mac/);
  DaysideAPI.mockResolvedValue({ ok: true });
  fireEvent.click(screen.getByRole('button', { name: 'Read on Study Mac' }));
  await screen.findByText('Sent to Study Mac', { selector: '[role=status]' });
  expect(DaysideAPI.mock.calls[0][0]).toMatch(/^api\/v1\/device\/mac\/load\?display=komga%3A0ABCDEFGHJKMN&/);
  expect(playLinkOn).not.toHaveBeenCalled();
  book.unmount();
  localStorage.clear();
  describeShare.mockResolvedValue({ kind: 'video', format: 'image', title: 'Lake', contentId: 'immich:b' });
  show();
  await screen.findByRole('button', { name: 'Show on Living Room TV' });
  fireEvent.click(screen.getByRole('button', { name: 'Screen: Living Room TV' }));
  expect(screen.queryByRole('menuitem', { name: /Study Mac/ })).toBeNull();
});

it('offers the photos in view on a library page that has none open', async () => {
  const id = n => `00000000-1111-4222-8333-44444444444${n}`;
  hostPage({ html: async () => `<img src="https://photos.example/api/assets/${id(1)}/thumbnail?size=thumbnail" alt="Taken in May"><img src="/logo.png"><img src="/api/assets/${id(2)}/thumbnail">` });
  const onPick = vi.fn();
  render(<MantineProvider><FleetContext.Provider value={{ devices }}><PeekContext.Provider value={{ getController }}>
    <ShareTabs proposal={shareProposal({ url: 'https://photos.example/photos', title: 'Photos - Immich' })} destinations={destinations} onPick={onPick} /></PeekContext.Provider></FleetContext.Provider></MantineProvider>);
  fireEvent.click(await screen.findByRole('button', { name: 'Taken in May' }));
  expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ url: `https://photos.example/photos/${id(1)}` }));
  expect(screen.getByRole('button', { name: 'Photo' })).toBeTruthy();
  expect(describeShare).not.toHaveBeenCalled();
});

it('says so when the station could not play the link after all, and shows no controls for it', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    playLinkOn.mockResolvedValue({ ok: true, jobId: 'j1' });
    daysideApiResponse.mockResolvedValue({ ok: true, json: async () => ({ state: 'failed' }) });
    mount({ url });
    fireEvent.click(await screen.findByLabelText(playNow));
    await act(() => vi.advanceTimersByTimeAsync(2000));
    await screen.findByText(/^Living Room TV can’t play this/, { selector: '[role=status]' });
  } finally { vi.useRealTimers(); }
});

it('opens words from a page as a note with their source, without sorting them', async () => {
  mount({ text: 'Bees dance', source: 'https://example.org/bees' });
  expect(selected()).toBe('Note');
  expect(sortShare).not.toHaveBeenCalled();
  expect(screen.getByText('From example.org')).toBeTruthy();
  enter(screen.getByRole('textbox'));
  await screen.findByText('Saved in Note.');
  expect(destinations.note.save).toHaveBeenCalledWith({ text: 'Bees dance', source: 'https://example.org/bees', at: expect.any(Number) }, expect.any(String));
});
