import { describe, expect, it } from 'vitest';
import { YamlNoteRepository } from './YamlNoteRepository.mjs';

function setup(document = null) {
  const files = { sam: document };
  const user = {
    readStrict: (_path, username) => files[username] ?? null,
    writeAtomic: (_path, value, username) => { files[username] = structuredClone(value); return true; },
  };
  const notes = new YamlNoteRepository({ dataService: { user }, username: 'sam', clock: () => 500, nextId: () => 'f'.repeat(32) });
  return { notes, files };
}
// A row as files written before the port hold it.
const row = { id: 'a'.repeat(32), parent_id: 'b', title: 'Rope', body: 'Two knots', created_time: 1, updated_time: 1, source_url: 'https://example.org/rope', imported_from: 'elsewhere' };

describe('YamlNoteRepository', () => {
  it('knows whether a person keeps notes in files', () => {
    expect(setup().notes.exists()).toBe(false);
    expect(setup({ notebooks: [], notes: [] }).notes.exists()).toBe(true);
  });

  it('opens a file written before the port and answers in our field names', async () => {
    const { notes } = setup({ notebooks: [{ id: 'b', title: 'Boat' }], notes: [row] });
    expect(await notes.getNote(row.id)).toEqual({
      id: row.id, notebookId: 'b', title: 'Rope', body: 'Two knots', labels: [], sourceUrl: 'https://example.org/rope', createdAt: 1, updatedAt: 1,
    });
    expect(await notes.listNotebooks()).toEqual([{ id: 'b', title: 'Boat', parentId: null }]);
  });

  it('adds, finds and changes notes, keeping the file in its first field names', async () => {
    const { notes, files } = setup({ notebooks: [{ id: 'b', title: 'Boat' }], notes: [row] });
    await notes.createNote({ title: 'Sail', body: 'Blue', notebookId: 'b' });
    expect((await notes.listNotes()).map((note) => note.title)).toEqual(['Sail', 'Rope']);
    expect((await notes.searchNotes('two rope')).map((note) => note.id)).toEqual([row.id]);
    await notes.updateNote(row.id, { title: 'Rope', body: 'Three knots', notebookId: 'b' });
    expect((await notes.getNote(row.id)).body).toBe('Three knots');
    const saved = files.sam.notes.find((item) => item.id === row.id);
    expect(saved).toEqual({ id: row.id, parent_id: 'b', title: 'Rope', body: 'Three knots', created_time: 1, updated_time: 500, source_url: row.source_url });
  });

  it('adds a notebook', async () => {
    const { notes } = setup({ notebooks: [], notes: [row] });
    const made = await notes.createNotebook({ title: 'Inbox' });
    expect(await notes.listNotebooks()).toEqual([{ id: made.id, parentId: null, title: 'Inbox' }]);
    expect(await notes.listNotes()).toHaveLength(1);
  });

  it('moves a deleted note to the trash', async () => {
    const { notes, files } = setup({ notebooks: [], notes: [row] });
    await notes.trashNote(row.id);
    expect(files.sam.trash.map((item) => item.id)).toEqual([row.id]);
    await expect(notes.getNote(row.id)).rejects.toMatchObject({ code: 'note_not_found' });
  });

  it('refuses a username that could leave the folder', () => {
    expect(() => new YamlNoteRepository({ dataService: { user: { readStrict() {} } }, username: '../x' })).toThrow();
  });
});
