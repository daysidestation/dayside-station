import { describe, expect, it, vi } from 'vitest'
import { JoplinNoteRepository } from './JoplinNoteRepository.mjs'

const options = { baseUrl: 'http://joplin-client:41184/', token: 'test-token' }

describe('JoplinNoteRepository', () => {
  it('reads all search pages and answers summaries in our field names', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(Response.json({ items: [{ id: 'a', parent_id: 'f', title: 'A', updated_time: 2 }], has_more: true }))
      .mockResolvedValueOnce(Response.json({ items: [{ id: 'b', parent_id: 'f', title: 'B', updated_time: 1 }], has_more: false }))
    const notes = new JoplinNoteRepository({ ...options, fetch })
    expect(await notes.searchNotes('tag:school & work')).toEqual([
      { id: 'a', notebookId: 'f', title: 'A', labels: [], createdAt: null, updatedAt: 2 },
      { id: 'b', notebookId: 'f', title: 'B', labels: [], createdAt: null, updatedAt: 1 },
    ])
    const [first, second] = fetch.mock.calls.map(([url]) => url)
    expect(first.pathname).toBe('/search')
    expect(first.searchParams.get('query')).toBe('tag:school & work')
    expect(first.searchParams.get('token')).toBe(options.token)
    expect(second.searchParams.get('page')).toBe('2')
  })

  it('creates a Markdown note in the requested notebook, sending the service its own names', async () => {
    const fetch = vi.fn(async (_url, request) => Response.json({ id: 'note', ...JSON.parse(request.body), created_time: 5, updated_time: 5 }))
    const notes = new JoplinNoteRepository({ ...options, fetch })
    expect(await notes.createNote({ title: 'Test', body: '# Markdown', notebookId: 'folder' })).toEqual({
      id: 'note', title: 'Test', body: '# Markdown', notebookId: 'folder', labels: [], sourceUrl: null, createdAt: 5, updatedAt: 5,
    })
    const [[url, request]] = fetch.mock.calls
    expect(url.pathname).toBe('/notes')
    expect(request.method).toBe('POST')
    expect(JSON.parse(request.body)).toEqual({ title: 'Test', body: '# Markdown', parent_id: 'folder' })
  })

  it('does not include the token or response body in errors', async () => {
    const fetch = vi.fn(async () => new Response('test-token', { status: 403 }))
    const notes = new JoplinNoteRepository({ ...options, fetch })
    await expect(notes.getNote('id')).rejects.toThrow(/^Joplin Data API returned HTTP 403$/)
  })

  it('answers a missing note as NoteNotFound', async () => {
    const notes = new JoplinNoteRepository({ ...options, fetch: async () => new Response(null, { status: 404 }) })
    await expect(notes.getNote('id')).rejects.toMatchObject({ code: 'note_not_found' })
  })
})

it('updates the notebook and moves the note to trash without permanent deletion', async () => {
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json({ id: 'id', parent_id: 'new-folder', title: 'T', body: 'B', updated_time: 9 }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
  const notes = new JoplinNoteRepository({ ...options, fetch });

  expect(await notes.updateNote('id', { title: 'T', body: 'B', notebookId: 'new-folder' })).toMatchObject({ id: 'id', notebookId: 'new-folder', updatedAt: 9 });
  await notes.trashNote('id');

  const [[updateUrl, update], [deleteUrl, deletion]] = fetch.mock.calls;
  expect(updateUrl.pathname).toBe('/notes/id');
  expect(update.method).toBe('PUT');
  expect(JSON.parse(update.body)).toEqual({ title: 'T', body: 'B', parent_id: 'new-folder' });
  expect(deleteUrl.pathname).toBe('/notes/id');
  expect(deleteUrl.searchParams.has('permanent')).toBe(false);
  expect(deletion.method).toBe('DELETE');
});

it('requests the Markdown body and source URL when opening an article clip', async () => {
  const fetch = vi.fn(async () => Response.json({ id: 'clip', body: '# Article', source_url: 'https://example.org/article' }))
  const notes = new JoplinNoteRepository({ ...options, fetch });
  expect(await notes.getNote('clip')).toMatchObject({ id: 'clip', body: '# Article', sourceUrl: 'https://example.org/article' });
  const fields = fetch.mock.calls[0][0].searchParams.get('fields').split(',');
  expect(fields).toEqual(expect.arrayContaining(['body', 'source_url']));
});

it('creates a notebook as a folder with only a title, and lists nested folders with their parent', async () => {
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json({ id: 'f'.repeat(32), title: 'Inbox', parent_id: '' }))
    .mockResolvedValueOnce(Response.json({ items: [{ id: 'a', title: 'Home', parent_id: '', children: [{ id: 'b', title: 'Recipes' }] }], has_more: false }))
  const notes = new JoplinNoteRepository({ ...options, fetch })
  expect(await notes.createNotebook({ title: 'Inbox', extra: 1 })).toEqual({ id: 'f'.repeat(32), title: 'Inbox', parentId: null })
  const [[url, request]] = fetch.mock.calls
  expect(url.pathname).toBe('/folders')
  expect(request.method).toBe('POST')
  expect(JSON.parse(request.body)).toEqual({ title: 'Inbox' })
  expect(await notes.listNotebooks()).toEqual([{ id: 'a', title: 'Home', parentId: null }, { id: 'b', title: 'Recipes', parentId: 'a' }])
})
