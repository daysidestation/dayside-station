import React from 'react';
import { render, fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { MantineProvider } from '@mantine/core';
import ArticleClip from './ArticleClip.jsx';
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
  calls = []; page = () => answers(200, { html });
  vi.stubGlobal('fetch', vi.fn(async (address, init = {}) => {
    const { pathname } = new URL(String(address), 'http://localhost');
    calls.push([pathname, init.body ? JSON.parse(init.body) : null]);
    if (pathname.endsWith('/page')) return page();
    if (pathname.endsWith('/notebooks')) return answers(200, { notebook: { id: 'inbox' }, created: false });
    return answers(201, { id: 'n' });
  }));
});
afterEach(() => vi.unstubAllGlobals());

it('shows the article from the open tab and saves it with its source', async () => {
  mount({ readPage: async () => html });
  await screen.findByRole('region', { name: 'Article' });
  expect(screen.getByText('How bees dance', { selector: '.article-clip__title' })).toBeTruthy();
  expect(screen.getByText(/^example\.org · 1 min read · Jane Doe$/)).toBeTruthy();
  expect(calls).toEqual([]);                                  // the tab had it, and nothing is saved before the tap
  fireEvent.click(screen.getByRole('button', { name: 'Save article' }));
  await waitFor(() => expect(calls).toHaveLength(2));
  expect(calls[1]).toEqual(['/api/v1/notes', { id: noteId, title: 'How bees dance', notebookId: 'inbox', sourceUrl: url, body: expect.stringMatching(/^\*By Jane Doe\*\n\nPart 0\./) }]);
});

it('asks the station for a page that no tab holds', async () => {
  mount();
  await screen.findByRole('region', { name: 'Article' });
  expect(calls).toEqual([['/api/v1/notes/page', { url }]]);
});

it.each([['an unreadable page', () => answers(422, { error: 'x' })], ['a page with no article', () => answers(200, { html: '<p>Hi</p>' })]])('offers the link for %s', async (_name, answer) => {
  page = answer;
  mount();
  fireEvent.click(await screen.findByRole('button', { name: 'Save link' }));
  await waitFor(() => expect(calls.at(-1)).toEqual(['/api/v1/notes', { id: noteId, title: 'Bees', notebookId: 'inbox', sourceUrl: url, body: `<${url}>` }]));
});

it('asks for a sign-in when the station does', async () => {
  page = () => answers(401, {});
  const { onSignIn } = mount();
  await waitFor(() => expect(onSignIn).toHaveBeenCalled());
});

it('saves words with the page they came from', async () => {
  expect(await deliverNote({ text: 'Bees dance\nin the dark', source: url }, ID)).toBeNull();
  expect(calls.at(-1)).toEqual(['/api/v1/notes', { id: noteId, title: 'Bees dance', body: 'Bees dance\nin the dark', notebookId: 'inbox', sourceUrl: url }]);
});
