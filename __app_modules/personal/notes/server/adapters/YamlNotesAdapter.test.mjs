import { describe, expect, it } from 'vitest';
import { YamlNotesAdapter } from './YamlNotesAdapter.mjs';

function setup(document = null) {
  const files = { sam: document };
  const user = {
    readStrict: (_path, username) => files[username] ?? null,
    writeAtomic: (_path, value, username) => { files[username] = structuredClone(value); return true; },
  };
  const adapter = new YamlNotesAdapter({ dataService: { user }, username: 'sam', clock: () => 500, nextId: () => 'f'.repeat(32) });
  return { adapter, files };
}
const note = { id: 'a'.repeat(32), parent_id: 'b', title: 'Rope', body: 'Two knots', created_time: 1, updated_time: 1, imported_from: 'elsewhere' };

describe('YamlNotesAdapter', () => {
  it('knows whether a person keeps notes in files', () => {
    expect(setup().adapter.exists()).toBe(false);
    expect(setup({ notebooks: [], notes: [] }).adapter.exists()).toBe(true);
  });

  it('adds, finds and changes notes', async () => {
    const { adapter, files } = setup({ notebooks: [{ id: 'b', title: 'Boat' }], notes: [note] });
    await adapter.createNote({ title: 'Sail', body: 'Blue', parent_id: 'b' });
    expect((await adapter.listNotes({ summary: true })).map((row) => row.title)).toEqual(['Sail', 'Rope']);
    expect((await adapter.searchNotes('two rope')).map((row) => row.id)).toEqual([note.id]);
    await adapter.updateNote(note.id, { title: 'Rope', body: 'Three knots', parent_id: 'b' });
    expect((await adapter.getNote(note.id)).body).toBe('Three knots');
    expect(files.sam.notes.find((row) => row.id === note.id)).not.toHaveProperty('imported_from');
  });

  it('adds a notebook', async () => {
    const { adapter } = setup({ notebooks: [], notes: [note] });
    const made = await adapter.createNotebook({ title: 'Inbox' });
    expect(await adapter.listNotebooks()).toEqual([{ id: made.id, parent_id: '', title: 'Inbox' }]);
    expect(await adapter.listNotes()).toHaveLength(1);
  });

  it('moves a deleted note to the trash', async () => {
    const { adapter, files } = setup({ notebooks: [], notes: [note] });
    await adapter.trashNote(note.id);
    expect(files.sam.trash.map((row) => row.id)).toEqual([note.id]);
    await expect(adapter.getNote(note.id)).rejects.toMatchObject({ status: 404 });
  });

  it('refuses a username that could leave the folder', () => {
    expect(() => new YamlNotesAdapter({ dataService: { user: { readStrict() {} } }, username: '../x' })).toThrow();
  });
});
