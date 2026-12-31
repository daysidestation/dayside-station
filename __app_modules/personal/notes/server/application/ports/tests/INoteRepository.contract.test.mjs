import { expect, it } from 'vitest';
import { brokenRules, describePortContract } from '../../../../../../../tests/_lib/portContract.mjs';
import { noteRepositoryContract } from './INoteRepository.contract.mjs';
import { INoteRepository } from '../INoteRepository.mjs';
import { InMemoryNoteRepository } from '../../../adapters/InMemoryNoteRepository.mjs';
import { YamlNoteRepository } from '../../../adapters/YamlNoteRepository.mjs';
import { JoplinNoteRepository } from '../../../adapters/joplin/JoplinNoteRepository.mjs';
import { fakeJoplinApi } from '../../../adapters/joplin/fixtures/fakeJoplinApi.mjs';

// Every adapter gets a clock that moves on with each reading, so "later" is real.
const ticking = () => { let now = 1_000; return () => (now += 1_000); };

function files() {
  const kept = new Map([['notes/notebooks', { notebooks: [], notes: [] }]]);
  const user = { readStrict: (path) => kept.get(path) ?? null, writeAtomic: (path, value) => { kept.set(path, structuredClone(value)); return true; } };
  return new YamlNoteRepository({ dataService: { user }, username: 'sam', clock: ticking() });
}

describePortContract('INoteRepository', noteRepositoryContract, {
  files,
  'Joplin Data API': () => new JoplinNoteRepository({ baseUrl: 'http://notes.test/', token: 'test-token', fetch: fakeJoplinApi({ clock: ticking() }) }),
  'in memory': () => new InMemoryNoteRepository({ clock: ticking() }),
  'in memory, numbered IDs and no notebooks': () => new InMemoryNoteRepository({ notebooks: false, clock: ticking() }),
});

it('the stand-in without notebooks uses counting numbers as IDs', async () => {
  const notes = new InMemoryNoteRepository({ notebooks: false });
  expect((await notes.createNote({ title: 'Rope', body: 'x', notebookId: null })).id).toBe('1');
});

it('an adapter that passes a service\'s own field names through breaks the contract', async () => {
  class Leaky extends InMemoryNoteRepository {
    async getNote(id) {
      const { notebookId, updatedAt, ...rest } = await super.getNote(id);
      return { ...rest, parent_id: notebookId, updated_time: updatedAt };
    }
  }
  expect(await brokenRules(noteRepositoryContract, () => new Leaky({ clock: ticking() })))
    .toContain('a saved note comes back whole, in our field names only');
});

it('an adapter that lists its service\'s IDs unencoded breaks the contract (AUD09)', async () => {
  class Paths extends InMemoryNoteRepository {
    async createNote(draft) { const note = await super.createNote(draft); return { ...note, id: `notes/${note.id}` }; }
    async listNotes() { return (await super.listNotes()).map((note) => ({ ...note, id: `notes/${note.id}` })); }
    async searchNotes(query) { return (await super.searchNotes(query)).map((note) => ({ ...note, id: `notes/${note.id}` })); }
    async getNote(id) { return { ...await super.getNote(id.replace('notes/', '')), id }; }
  }
  expect(await brokenRules(noteRepositoryContract, () => new Paths({ clock: ticking() })))
    .toContain('an ID taken from a list opens, changes and trashes that note');
});

it('an adapter that fills in nothing breaks every rule', async () => {
  const broken = await brokenRules(noteRepositoryContract, () => new INoteRepository());
  expect(broken).toHaveLength(Object.keys(noteRepositoryContract).length);
});
