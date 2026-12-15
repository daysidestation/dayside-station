import { describe, expect, it } from 'vitest';
import { createDistinctGuest, guestNameCandidate } from './distinctGuest.mjs';

// A directory that answers a repeated name with the same guest (as the real one does).
function directory() {
  const byName = new Map();
  const asked = [];
  const createGuest = async (name) => {
    asked.push(name);
    const id = name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    if (!byName.has(id)) byName.set(id, { person: { kind: 'guest', id }, display: { name } });
    return byName.get(id);
  };
  return { createGuest, asked };
}

describe('createDistinctGuest', () => {
  it('names the candidates "Name", then "Name 2", "Name 3"', () => {
    expect([1, 2, 3].map((n) => guestNameCandidate('Visitor', n))).toEqual(['Visitor', 'Visitor 2', 'Visitor 3']);
  });

  it('a name nobody on the list has gets that guest: the same name is the same guest across meetings', async () => {
    const { createGuest, asked } = directory();
    const first = await createDistinctGuest({ name: 'Visitor', createGuest, taken: () => false });
    const again = await createDistinctGuest({ name: 'Visitor', createGuest, taken: () => false });
    expect(again.person).toEqual(first.person);
    expect(asked).toEqual(['Visitor', 'Visitor']);
  });

  it('a second guest of the same name on one list is a different guest, numbered deterministically', async () => {
    const { createGuest, asked } = directory();
    const listed = [];
    const taken = (entry) => listed.some((p) => p.kind === entry.person.kind && p.id === entry.person.id);
    for (let i = 0; i < 3; i += 1) listed.push((await createDistinctGuest({ name: 'Visitor', createGuest, taken })).person);
    expect(listed.map((p) => p.id)).toEqual(['visitor', 'visitor-2', 'visitor-3']);
    expect(asked).toEqual(['Visitor', 'Visitor', 'Visitor 2', 'Visitor', 'Visitor 2', 'Visitor 3']);
  });

  it('gives up after a bounded number of tries rather than looping', async () => {
    const same = { person: { kind: 'guest', id: 'x' } };
    await expect(createDistinctGuest({ name: 'X', createGuest: async () => same, taken: () => true, limit: 3 }))
      .rejects.toMatchObject({ code: 'guest_unavailable' });
  });
});
