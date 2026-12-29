import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { MantineProvider } from '@mantine/core';
import { RouteLeaveGuard } from '@/lib/RouteLeaveGuard.jsx';
import { Library, summarizeChanges } from './Library.jsx';

const future = { v7_startTransition: true, v7_relativeSplatPath: true };
const stored = (title, revision = 1) => ({ id: 'p1', revision, versions: [],
  draft: { id: 'p1', title, activities: [{ slotId: 's1', provider: 'instruct.prompt', config: { instructions: 'Draw' }, progression: 'completion' }] } });

// A small Library server: one stored item, checked by revision like the real one.
function library(row = stored('Shapes')) {
  const server = { row, lose: false };
  const posts = [];
  const api = {
    library: vi.fn(async () => ({ programs: [structuredClone(server.row)], materials: [] })),
    libraryAction: vi.fn(async (operation, input) => {
      posts.push({ operation, ...structuredClone(input) });
      if (input.expectedRevision !== server.row.revision) return { error: 'Lesson changed. Refresh the Library.', status: 409 };
      server.row = { ...server.row, revision: server.row.revision + 1, draft: structuredClone(input.draft) };
      if (server.lose) { server.lose = false; throw new Error('offline'); }
      return { id: 'p1', revision: server.row.revision };
    }),
  };
  render(<MemoryRouter future={future} initialEntries={['/instruct?view=library&libraryId=p1']}>
    <RouteLeaveGuard><MantineProvider><Library api={api} /></MantineProvider></RouteLeaveGuard>
  </MemoryRouter>);
  return { api, server, posts };
}
const title = value => fireEvent.change(screen.getByLabelText('Title'), { target: { value } });
const click = name => fireEvent.click(screen.getByRole('button', { name }));
const save = async () => { click('Save draft'); await act(async () => {}); await act(async () => {}); };

it('carries on after a save whose reply was lost', async () => {
  const { server, posts } = library();
  await screen.findByLabelText('Title');
  title('Shapes and lines');
  server.lose = true;
  await save();
  expect(screen.getByRole('alert').textContent).toMatch(/did not answer/);
  await save();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByText('Draft saved.')).toBeTruthy();
  title('Shapes, lines and curves');
  await save();
  expect(screen.getByText('Draft saved.')).toBeTruthy();
  expect(posts.map(post => post.expectedRevision)).toEqual([1, 1, 2]);
  expect(server.row.draft.title).toBe('Shapes, lines and curves');
});

it('says the lesson changed elsewhere and saves over it with Keep my edits', async () => {
  const { server, posts } = library();
  await screen.findByLabelText('Title');
  title('Mine');
  server.row = stored('From the other tab', 2);
  await save();
  expect(screen.getByRole('alert').textContent).toMatch(/changed somewhere else/);
  expect(screen.getByLabelText('Title').value).toBe('Mine');
  click('Keep my edits');
  await act(async () => {});
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByText('Draft saved.')).toBeTruthy();
  expect(posts.map(post => post.expectedRevision)).toEqual([1, 2]);
  expect(server.row.draft.title).toBe('Mine');
});

it('loads the newer version on request and saves from there', async () => {
  const { server, posts } = library();
  await screen.findByLabelText('Title');
  title('Mine');
  server.row = stored('From the other tab', 2);
  await save();
  click('Load the newer version');
  expect(screen.getByLabelText('Title').value).toBe('From the other tab');
  expect(screen.queryByRole('alert')).toBeNull();
  title('From the other tab, improved');
  await save();
  expect(posts.at(-1)).toMatchObject({ expectedRevision: 2, draft: { title: 'From the other tab, improved' } });
  expect(screen.getByText('Draft saved.')).toBeTruthy();
});

it('asks before leaving unsaved edits inside the app and warns on page unload', async () => {
  library();
  await screen.findByLabelText('Title');
  const unload = () => { const event = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(event); return event.defaultPrevented; };
  expect(unload()).toBe(false);
  title('Unsaved');
  expect(unload()).toBe(true);
  fireEvent.click(screen.getByRole('link', { name: 'All lessons and programs' }));
  expect(await screen.findByRole('dialog', { name: 'Leave without saving?' })).toBeTruthy();
  expect(screen.getByLabelText('Title').value).toBe('Unsaved');
  click('Keep editing');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(screen.getByLabelText('Title').value).toBe('Unsaved');
  fireEvent.click(screen.getByRole('link', { name: 'All lessons and programs' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Leave and discard' }));
  expect(await screen.findByRole('link', { name: 'Shapes' })).toBeTruthy();
  expect(screen.queryByLabelText('Title')).toBeNull();
  expect(unload()).toBe(false);
});

it('lets a saved editor leave without asking', async () => {
  library();
  await screen.findByLabelText('Title');
  title('Saved');
  await save();
  fireEvent.click(screen.getByRole('link', { name: 'All lessons and programs' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByLabelText('Title')).toBeNull();
});

const slot = (slotId, extra = {}) => ({ slotId, provider: 'instruct.prompt', config: {}, ...extra });
const program = (...lessons) => ({ id: 'p', title: 'P', plans: lessons.map(([id, ...activities]) => ({ id, title: id, activities })) });

it('counts a reordered lesson or activity as moved', () => {
  const before = program(['a', slot('a1'), slot('a2')], ['b', slot('b1')], ['c', slot('c1')]);
  expect(summarizeChanges(before, program(['b', slot('b1')], ['a', slot('a1'), slot('a2')], ['c', slot('c1')])))
    .toEqual({ added: 0, changed: 0, moved: 1, removed: 0 });
  expect(summarizeChanges(before, program(['a', slot('a2'), slot('a1')], ['b', slot('b1')], ['c', slot('c1')])))
    .toEqual({ added: 0, changed: 0, moved: 1, removed: 0 });
  expect(summarizeChanges(before, before)).toEqual({ added: 0, changed: 0, moved: 0, removed: 0 });
});

it('counts edits, additions and removals, and ignores the Favorite mark that publishing strips', () => {
  const cue = { operation: 'prompt', args: { text: 'Clap' } };
  const published = program(['a', slot('a1', { cues: [cue] }), slot('a2')]);
  const reloaded = program(['a', slot('a1', { cues: [{ ...cue, favorite: true }] }), slot('a2')]);
  expect(summarizeChanges(published, reloaded)).toEqual({ added: 0, changed: 0, moved: 0, removed: 0 });
  const edited = program(['a', slot('a1', { cues: [{ ...cue, args: { text: 'Stomp' } }] }), slot('a3')]);
  expect(summarizeChanges(published, edited)).toEqual({ added: 1, changed: 1, moved: 0, removed: 1 });
});
