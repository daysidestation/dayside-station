import React from 'react';
import { act, cleanup, render, fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { MantineProvider } from '@mantine/core';
import ArticleClip from './ArticleClip.jsx';
import { confirmedStorageOwner } from '@/lib/resourceSession.js';
import { setSessionUser } from '@/lib/auth.js';
import { phonePage } from '@/lib/phoneSignIn.js';
import { deliverNote } from './deliver.js';

const url = 'https://www.example.org/bees';
const html = `<html><head><title>How bees dance</title><meta name="author" content="Jane Doe"></head><body><nav>Shop</nav><article><h1>How bees dance</h1>${
  Array.from({ length: 5 }, (_, n) => `<p>Part ${n}. A forager that has found flowers comes home and shows the others where they are, by the angle and the length of her run across the comb.</p>`).join('')}</article></body></html>`;
const ID = 'A1b2c3d4-e5f6-4718-a93a-4b5c6d7e8f90', noteId = 'a1b2c3d4e5f64718a93a4b5c6d7e8f90';
let calls, page;
const answers = (status, data) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
const mount = props => {
  const onSave = vi.fn(entry => deliverNote(entry, ID)), onSignIn = vi.fn();
  render(<MantineProvider><ArticleClip url={url} title="Bees" readPage={async () => null} onSave={onSave} onSignIn={onSignIn} {...props} /></MantineProvider>);
  return { onSave, onSignIn };
};
beforeEach(() => {
  localStorage.clear(); calls = []; page = () => answers(200, { html });
  vi.stubGlobal('fetch', vi.fn(async (address, init = {}) => {
    const { pathname } = new URL(String(address), 'http://localhost');
    calls.push([pathname, init.body ? JSON.parse(init.body) : null]);
    if (pathname.endsWith('/page')) return page();
    if (pathname.endsWith('/auth/context')) return answers(200, { user: { sub: 'pat' } });
    if (pathname.endsWith('/notebooks') && !init.body) return answers(200, { notebooks: [{ id: 'inbox', title: 'Inbox' }, { id: 'reading', title: 'Reading' }, { id: 'bees', title: 'Bees', parentId: 'reading' }] });
    if (pathname.endsWith('/notebooks')) return answers(200, { notebook: { id: 'inbox' }, created: false });
    return answers(201, { id: 'n' });
  }));
});
afterEach(() => vi.unstubAllGlobals());

it('shows the article from the open tab and saves it with its source', async () => {
  mount({ readPage: async () => html });
  await screen.findByRole('region', { name: 'Article' });
  expect(screen.getByRole('textbox', { name: 'Title' }).value).toBe('How bees dance');
  expect(screen.getByText(/^example\.org · 1 min read · Jane Doe$/)).toBeTruthy();
  expect(calls).toEqual([['/api/v1/notes/notebooks', null]]);  // the tab had it, and nothing is saved before the tap
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(calls).toHaveLength(3));
  expect(calls[2]).toEqual(['/api/v1/notes', { id: noteId, title: 'How bees dance', notebookId: 'inbox', sourceUrl: url, body: expect.stringMatching(/^\*By Jane Doe\*\n\nPart 0\./) }]);
});

it('asks the station for a page that no tab holds', async () => {
  mount();
  await screen.findByRole('region', { name: 'Article' });
  expect(calls).toContainEqual(['/api/v1/notes/page', { url }]);
});

it.each([['an unreadable page', () => answers(422, { error: 'x' })], ['a page with no article', () => answers(200, { html: '<p>Hi</p>' })]])('keeps a bookmark of %s', async (_name, answer) => {
  page = answer;
  mount();
  fireEvent.click(await screen.findByRole('region', { name: 'Bookmark' }).then(() => screen.getByRole('button', { name: 'Save' })));
  await waitFor(() => expect(calls.at(-1)).toEqual(['/api/v1/notes', { id: noteId, title: 'Bees', notebookId: 'inbox', sourceUrl: url, body: `<${url}>` }]));
});

it('asks for a sign-in when the station does', async () => {
  page = () => answers(401, {});
  const { onSignIn } = mount();
  await waitFor(() => expect(onSignIn).toHaveBeenCalled());
});

it('in the phone app asks again for a refused page once the phone is signed in', async () => {
  window.dayside = { deviceId: 'phone' };
  const leave = phonePage();
  try {
    let refused = true;
    page = () => { if (!refused) return answers(200, { html }); refused = false; return answers(401, {}); };
    const { onSignIn } = mount({ onSignIn: null });
    await screen.findByRole('region', { name: 'Article' });
    expect(onSignIn).not.toHaveBeenCalled();
  } finally { leave(); delete window.dayside; setSessionUser(null); }
});

it('saves words with the page they came from', async () => {
  expect(await deliverNote({ text: 'Bees dance\nin the dark', source: url }, ID)).toBeNull();
  expect(calls.at(-1)).toEqual(['/api/v1/notes', { id: noteId, title: 'Bees dance', body: 'Bees dance\nin the dark', notebookId: 'inbox', sourceUrl: url }]);
});

it('saves a bookmark with a changed title, a comment and the chosen notebook, which is still chosen next time', async () => {
  setSessionUser({ sub: 'pat' }, 'fixture', 'browser', true);
  const { onSave } = mount({ readPage: async () => html.replace('</title>', '</title><meta name="description" content="Why *bees* dance."><meta property="og:image" content="/bee.jpg">') });
  await screen.findByRole('region', { name: 'Article' });
  fireEvent.click(screen.getByRole('radio', { name: 'Bookmark' }));
  screen.getByRole('region', { name: 'Bookmark' });
  fireEvent.change(screen.getByRole('textbox', { name: 'Title' }), { target: { value: 'Dancing bees' } });
  fireEvent.change(screen.getByRole('textbox', { name: 'Comment' }), { target: { value: 'For the lesson' } });
  fireEvent.click(screen.getByRole('textbox', { name: 'Notebook' }));
  fireEvent.click(await screen.findByRole('option', { name: /Bees/, hidden: true }));
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(calls.at(-1)).toEqual(['/api/v1/notes', { id: noteId, title: 'Dancing bees', notebookId: 'bees', sourceUrl: url,
    body: `For the lesson\n\n---\n\n![](<https://www.example.org/bee.jpg>)\n\nWhy \\*bees\\* dance.\n\n<${url}>` }]));
  expect(onSave).toHaveBeenCalledTimes(1);
  cleanup();
  mount({ readPage: async () => html });
  expect(screen.getByRole('textbox', { name: 'Notebook' }).value).toMatch(/Bees$/);
});

it('opens a list of links as a bookmark, and still offers it as an article', async () => {
  const shelf = `<html><head><title>Hives</title></head><body><article>${Array.from({ length: 40 }, (_, n) => `<div><h2><a href="/${n}">Hive ${n}</a></h2><div>4.5 of 5 stars, and in stock</div><div>Delivery on Friday</div></div>`).join('')}</article></body></html>`;
  mount({ readPage: async () => shelf });
  await screen.findByRole('region', { name: 'Bookmark' });
  fireEvent.click(screen.getByRole('radio', { name: 'Article' }));
  await screen.findByRole('region', { name: 'Article' });
});

it('keeps a page failure distinct from a bookmark and retries without moving the comment', async () => {
  page = () => answers(500, {});
  mount();
  const comment = screen.getByLabelText('Comment');
  await screen.findByRole('alert');
  page = () => answers(200, { html });
  fireEvent.click(screen.getByText('Retry'));
  await screen.findByRole('region', { name: 'Article' });
  expect(screen.getByLabelText('Comment')).toBe(comment);
});

it('does not finish delivery under a replacement account after awaiting the Inbox', async () => {
  const gate = Promise.withResolvers();
  fetch.mockReturnValueOnce(gate.promise);
  const delivery = deliverNote({ text: 'Original' }, ID);
  setSessionUser({ sub: 'another' }, 'fixture');
  gate.resolve(answers(200, { notebook: { id: 'inbox' } }));
  expect(await delivery).toMatch(/Sign-in changed/);
  expect(fetch).toHaveBeenCalledTimes(1);
});

it('restores only confirmed same-owner offline choices, preserving the unowned legacy cache', async () => {
  const legacy = JSON.stringify({ notebooks: [{ id: 'old', title: 'Legacy' }], chosen: 'old' });
  localStorage.setItem('dayside.notes.clip', legacy);
  setSessionUser({ sub: 'one' }, 'house');
  mount();
  await screen.findByRole('region', { name: 'Article' });
  fireEvent.click(screen.getByRole('textbox', { name: 'Notebook' }));
  fireEvent.click(await screen.findByRole('option', { name: /Bees/, hidden: true }));
  cleanup();
  fetch.mockImplementation(async () => answers(503, {}));
  mount({ readPage: async () => html });
  await screen.findByLabelText('Retry notebooks');
  expect(screen.getByRole('textbox', { name: 'Notebook' }).value).toMatch(/Bees/);
  cleanup();
  setSessionUser({ sub: 'two' }, 'house');
  mount({ readPage: async () => html });
  await screen.findByLabelText('Retry notebooks');
  expect(screen.getByRole('textbox', { name: 'Notebook' }).value).toBe('Inbox');
  expect(localStorage.getItem('dayside.notes.clip')).toBe(legacy);
});

it('offers a bookmark after repeated parser failure and preserves the title, words and notebook', async () => {
  const parse = DOMParser.prototype.parseFromString;
  const parser = vi.spyOn(DOMParser.prototype, 'parseFromString').mockImplementation(function (input, type) {
    if (input === html) throw new Error('Parser unavailable');
    return parse.call(this, input, type);
  });
  try {
    const { onSave } = mount();
    const title = screen.getByRole('textbox', { name: 'Title' });
    const comment = screen.getByRole('textbox', { name: 'Comment' });
    fireEvent.change(title, { target: { value: 'Edited' } });
    fireEvent.change(comment, { target: { value: 'Personal' } });
    fireEvent.click(await screen.findByText('Retry'));
    const fallback = await screen.findByText('Use bookmark');
    expect(screen.queryByText('Retry')).toBeNull();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    fireEvent.click(screen.getByRole('textbox', { name: 'Notebook' }));
    fireEvent.click(await screen.findByRole('option', { name: /Bees/, hidden: true }));
    fireEvent.click(fallback);
    expect(title).toHaveValue('Edited');
    expect(comment).toHaveValue('Personal');
    expect(onSave).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(onSave).toHaveBeenCalledWith({ title: 'Edited', notebookId: 'bees', sourceUrl: url,
      body: `Personal\n\n---\n\n<${url}>` }, 'Edited');
  } finally { parser.mockRestore(); }
});

it.each([401, 403])('does not restore denied notebook choices offline after a %i until reconfirmed', async status => {
  setSessionUser({ sub: 'denied' }, 'fixture');
  const response = fetch.getMockImplementation();
  let denial;
  fetch.mockImplementation((path, init) => denial ? answers(denial, {}) : response(path, init));
  const open = () => mount({ readPage: async () => html });
  open();
  await screen.findByRole('region', { name: 'Article' });
  fireEvent.click(screen.getByRole('textbox', { name: 'Notebook' }));
  fireEvent.click(await screen.findByRole('option', { name: /Bees/, hidden: true }));
  cleanup();
  const key = 'dayside.notes.clip.' + confirmedStorageOwner();
  const original = localStorage.getItem(key);
  expect(original).toContain('Bees');
  denial = status;
  open();
  await screen.findByLabelText('Retry notebooks');
  cleanup();
  denial = 503;
  open();
  const picker = screen.getByRole('textbox', { name: 'Notebook' });
  expect(picker).toHaveValue('Inbox');
  const retry = await screen.findByLabelText('Retry notebooks');
  expect(picker).toHaveValue('Inbox');
  expect(localStorage.getItem(key)).toBe(original);
  denial = null;
  fireEvent.click(retry);
  await waitFor(() => expect(picker).toBeEnabled());
  cleanup();
  open();
  expect(screen.getByRole('textbox', { name: 'Notebook' })).toBeEnabled();
  await screen.findByRole('region', { name: 'Article' });
});

it.each(['loaded', 'pending'])('a newer refusal retires a %s sibling picker until a fresh successful read', async prior => {
  setSessionUser({ sub: 'parallel' }, 'fixture');
  const open = () => mount({ readPage: async () => html });
  const key = 'dayside.notes.clip.' + confirmedStorageOwner();
  const notebook = () => screen.getByRole('textbox', { name: 'Notebook' });
  open();
  await waitFor(() => expect(notebook()).toBeEnabled());
  fireEvent.click(notebook());
  fireEvent.click(await screen.findByRole('option', { name: /Reading/, hidden: true }));
  cleanup();
  expect(JSON.parse(localStorage.getItem(key)).chosen).toBe('reading');

  const delayed = Promise.withResolvers();
  if (prior === 'pending') fetch.mockImplementationOnce(() => delayed.promise);
  open();
  expect(notebook()).toHaveValue('Reading');
  await screen.findByRole('region', { name: 'Article' });
  const first = notebook();
  const refused = Promise.withResolvers();
  fetch.mockImplementationOnce(() => refused.promise);
  open();
  await act(async () => refused.resolve(answers(403, {})));
  expect(screen.getAllByLabelText('Retry notebooks')).toHaveLength(2);
  const before = localStorage.getItem(key);
  if (prior === 'pending') {
    await act(async () => delayed.resolve(answers(200, { notebooks: [{ id: 'old', title: 'Old' }] })));
  } else {
    fireEvent.click(first);
    // Mantine may keep a closing menu in the portal after its picker is disabled.
    const option = screen.queryByRole('option', { name: /Bees/, hidden: true });
    if (option) fireEvent.click(option);
  }
  await waitFor(() => expect(first).toBeDisabled());
  expect(first).toHaveValue('Inbox');
  cleanup();
  fetch.mockImplementationOnce(() => answers(503, {}));
  open();
  const retry = await screen.findByLabelText('Retry notebooks');
  expect(notebook()).toBeDisabled();
  expect(localStorage.getItem(key)).toBe(before);
  fireEvent.click(retry);
  await waitFor(() => expect(notebook()).toBeEnabled());
  cleanup();
  fetch.mockImplementationOnce(() => answers(503, {}));
  open();
  await screen.findByLabelText('Retry notebooks');
  expect(notebook()).toBeEnabled();
});

it('uses a fresh notebook choice in memory while a full cache still blocks the denied list offline', async () => {
  setSessionUser({ sub: 'full' }, 'fixture');
  const key = 'dayside.notes.clip.' + confirmedStorageOwner();
  const old = JSON.stringify({ notebooks: [{ id: 'old', title: 'Old' }], chosen: 'old' });
  localStorage.setItem(key, old);
  fetch.mockImplementationOnce(() => answers(403, {}));
  const onSave = vi.fn();
  const open = () => mount({ readPage: async () => html, onSave });
  const picker = () => screen.getByRole('textbox', { name: 'Notebook' });
  open();
  const retry = await screen.findByLabelText('Retry notebooks');
  const marker = localStorage.getItem(key + '.refused');
  expect(marker).toBeTruthy();
  const storage = localStorage;
  const full = vi.fn((name, value) => {
    if (name === key) throw new DOMException('Full', 'QuotaExceededError');
    storage.setItem(name, value);
  });
  vi.stubGlobal('localStorage', {
    getItem: storage.getItem.bind(storage), removeItem: storage.removeItem.bind(storage), setItem: full,
  });
  try {
    fireEvent.click(retry);
    await waitFor(() => expect(picker()).toBeEnabled());
    expect(full).toHaveBeenCalledWith(key, expect.stringContaining('Reading'));
    fireEvent.click(picker());
    fireEvent.click(await screen.findByRole('option', { name: /Reading/, hidden: true }));
    expect(picker()).toHaveValue('Reading');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ notebookId: 'reading' }), expect.any(String));
    expect(localStorage.getItem(key)).toBe(old);
    expect(localStorage.getItem(key + '.refused')).toBe(marker);
  } finally { vi.stubGlobal('localStorage', storage); }
  cleanup();
  fetch.mockImplementationOnce(() => answers(503, {}));
  open();
  const recover = await screen.findByLabelText('Retry notebooks');
  expect(picker()).toBeDisabled();
  expect(picker()).toHaveValue('Inbox');
  fireEvent.click(recover);
  await waitFor(() => expect(picker()).toBeEnabled());
  expect(localStorage.getItem(key)).toContain('Reading');
  expect(localStorage.getItem(key + '.refused')).toBeNull();
});
