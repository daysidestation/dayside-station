import { describe, expect, it } from 'vitest';
import { WrittenListProvenance, contentDigest } from './WrittenListProvenance.mjs';
import { isListProvenance } from '../../application/ports/IListProvenance.mjs';

const list = (title = 'A') => ({
  title,
  participants: [{ id: 'parent-1', display: { name: 'Parent 1', avatar: null } }],
  list: { title, sections: [{ uid: 'main', items: [{ uid: 'row-a', title: 'Row', active: true }] }] },
  activity_settings: {},
  status: 'open',
});

describe('WrittenListProvenance', () => {
  const provenance = new WrittenListProvenance();

  it('is an IListProvenance', () => {
    expect(isListProvenance(provenance)).toBe(true);
  });

  it('says the program version a list was built from and the digest of what a screen sees', () => {
    const written = provenance.of({ list: list(), program: { revision: 3 } });
    expect(written).toEqual({ program_revision: 3, digest: contentDigest(list()) });
    expect(written.digest).toMatch(/^sha256:[0-9a-f]{64}$/);
  });

  it('the digest follows what a screen sees, not key order or the list status', () => {
    const shown = list();
    const reordered = { activity_settings: {}, list: shown.list, participants: shown.participants, title: 'A', status: 'held' };
    expect(contentDigest(reordered)).toBe(contentDigest(shown));
    expect(contentDigest(list('B'))).not.toBe(contentDigest(shown));
  });
});
