import { describe, expect, it, vi } from 'vitest';
import { ResonanceNotesSource } from './ResonanceNotesSource.mjs';

const fakeAdapter = ({ notebooks, notes }) => ({
  listNotebooks: vi.fn(async () => notebooks),
  listNotes: vi.fn(async () => notes),
  getNote: () => { throw new Error('a note body must not be read'); },
  searchNotes: () => { throw new Error('search must not be used'); },
});
const NOTEBOOKS = [{ id: 'nb1', parentId: null, title: 'Resonance' }, { id: 'nb2', parentId: null, title: 'Recipes' }];
const NOTES = [
  { id: 'n1', notebookId: 'nb1', title: 'What the garden taught me', createdAt: 1000, updatedAt: 2000 },
  { id: 'n2', notebookId: 'nb2', title: 'Soup', createdAt: 1500, updatedAt: 2500 },
];

describe('ResonanceNotesSource', () => {
  it('lists the notes of the named notebook with id, title and created time only', async () => {
    const adapter = fakeAdapter({ notebooks: NOTEBOOKS, notes: NOTES });
    const source = new ResonanceNotesSource({ repository: adapter, notebookTitle: 'resonance ' });
    expect(await source.listNotebookNotes()).toEqual([{ id: 'n1', title: 'What the garden taught me', createdTime: 1000 }]);
    expect(adapter.listNotes).toHaveBeenCalledWith();
  });

  it('returns null when no notebook has that title, without listing notes', async () => {
    const adapter = fakeAdapter({ notebooks: [NOTEBOOKS[1]], notes: NOTES });
    expect(await new ResonanceNotesSource({ repository: adapter, notebookTitle: 'Resonance' }).listNotebookNotes()).toBeNull();
    expect(adapter.listNotes).not.toHaveBeenCalled();
  });

  it('reports which ids are still in the notebook', async () => {
    const adapter = fakeAdapter({ notebooks: NOTEBOOKS, notes: NOTES });
    const source = new ResonanceNotesSource({ repository: adapter, notebookTitle: 'Resonance' });
    expect(await source.existingIds(['n1', 'n2', 'gone'])).toEqual(new Set(['n1']));
  });

  it('lets a failure of the adapter reach the caller', async () => {
    const adapter = { listNotebooks: async () => { throw new Error('offline'); }, listNotes: async () => [] };
    await expect(new ResonanceNotesSource({ repository: adapter, notebookTitle: 'Resonance' }).listNotebookNotes()).rejects.toThrow('offline');
  });
});
