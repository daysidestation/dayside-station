import { describe, expect, it, vi } from 'vitest';
import { ReviewCandidateReader } from './ReviewCandidateReader.mjs';

const PERIOD = { start: '2025-06-01', end: '2025-09-01', zone: 'UTC' };
const day = (sources) => ({ sources, categories: {}, summaries: [] });

function fakeAggregator(days, sources = ['calendar', 'lastfm', 'weight']) {
  return {
    getAvailableSources: vi.fn(() => sources),
    aggregateRange: vi.fn(async () => ({ days })),
  };
}
const fakeNotes = (notes) => ({
  listNotebookNotes: vi.fn(async () => notes),
  existingIds: vi.fn(async (ids) => new Set(ids.filter((id) => (notes ?? []).some((note) => note.id === id)))),
});
const NOTE = { id: 'n1', title: 'What the garden taught me', createdTime: Date.parse('2025-07-04T12:00:00Z') };
const DAYS = { '2025-08-10': day({ calendar: [{ summary: 'Garden club' }] }) };

describe('ReviewCandidateReader.read', () => {
  it('reads the owner for the period, end date excluded, and reports coverage for every source', async () => {
    const aggregator = fakeAggregator(DAYS);
    const reader = new ReviewCandidateReader({ aggregator });
    const result = await reader.read({ ownerKey: 'member', sub: 'member', period: PERIOD });
    expect(aggregator.aggregateRange).toHaveBeenCalledWith('member', '2025-06-01', '2025-08-31');
    expect(result.candidates.map((c) => c.caption)).toEqual(['Garden club']);
    expect(result.coverage).toEqual([
      { source: 'calendar', from: '2025-08-10', to: '2025-08-10' },
      { source: 'lastfm' },
      { source: 'weight' },
    ]);
    expect(result.notes).toEqual({ offered: false, reason: 'not_configured' });
  });

  it('offers resonance notes to the Notes owner and lists notes in coverage', async () => {
    const notesSource = fakeNotes([NOTE]);
    const reader = new ReviewCandidateReader({ aggregator: fakeAggregator(DAYS), notesSource, notesOwner: 'member' });
    const result = await reader.read({ ownerKey: 'member', sub: 'member', period: PERIOD });
    expect(result.notes).toEqual({ offered: true });
    expect(result.candidates.map((c) => c.source)).toEqual(['calendar', 'notes']);
    expect(result.coverage).toContainEqual({ source: 'notes', from: '2025-07-04', to: '2025-07-04' });
  });

  it('does not touch Notes for an account that is not the Notes owner', async () => {
    const notesSource = fakeNotes([NOTE]);
    const reader = new ReviewCandidateReader({ aggregator: fakeAggregator(DAYS), notesSource, notesOwner: 'other' });
    const result = await reader.read({ ownerKey: 'member', sub: 'member', period: PERIOD });
    expect(result.notes).toEqual({ offered: false, reason: 'not_owner' });
    expect(notesSource.listNotebookNotes).not.toHaveBeenCalled();
    expect(result.candidates.map((c) => c.source)).toEqual(['calendar']);
    expect(result.coverage.map((row) => row.source)).not.toContain('notes');
  });

  it('says so when there is no owner configured, no notebook, or Notes cannot be reached', async () => {
    const aggregator = fakeAggregator(DAYS);
    const read = (deps) => new ReviewCandidateReader({ aggregator, ...deps }).read({ ownerKey: 'member', sub: 'member', period: PERIOD });
    expect((await read({ notesSource: fakeNotes([NOTE]), notesOwner: null })).notes).toEqual({ offered: false, reason: 'not_owner' });
    expect((await read({ notesSource: fakeNotes(null), notesOwner: 'member' })).notes).toEqual({ offered: false, reason: 'no_notebook' });
    const logger = { warn: vi.fn() };
    const broken = { listNotebookNotes: async () => { throw Object.assign(new Error('token abc is wrong'), { status: 403 }); } };
    const result = await read({ notesSource: broken, notesOwner: 'member', logger });
    expect(result.notes).toEqual({ offered: false, reason: 'unavailable' });
    expect(result.candidates.map((c) => c.source)).toEqual(['calendar']);
    expect(logger.warn).toHaveBeenCalledWith('life.review.notes-unavailable', { reason: 'Error' });
  });
});

describe('ReviewCandidateReader.unavailable', () => {
  const material = (ref) => ({ ref, label: 'x', kept: 'unset' });
  const CAL = { context: 'lifelog', source: 'calendar', date: '2025-08-10' };
  const GONE = { context: 'lifelog', source: 'weight', date: '2025-07-01' };
  const NOTE_REF = { context: 'notes', date: '2025-07-04', key: 'n1' };
  const NOTE_GONE = { context: 'notes', date: '2025-07-05', key: 'n9' };

  it('returns the indexes of materials whose source no longer has them', async () => {
    const aggregator = fakeAggregator(DAYS);
    const reader = new ReviewCandidateReader({ aggregator, notesSource: fakeNotes([NOTE]), notesOwner: 'member' });
    const result = await reader.unavailable({
      ownerKey: 'member', sub: 'member', materials: [material(CAL), material(GONE), material(NOTE_REF), material(NOTE_GONE)],
    });
    expect(result).toEqual([1, 3]);
    expect(aggregator.aggregateRange).toHaveBeenCalledWith('member', '2025-07-01', '2025-08-10');
  });

  it('reads nothing when the review holds no materials', async () => {
    const aggregator = fakeAggregator(DAYS);
    const reader = new ReviewCandidateReader({ aggregator });
    expect(await reader.unavailable({ ownerKey: 'member', sub: 'member', materials: [] })).toEqual([]);
    expect(aggregator.aggregateRange).not.toHaveBeenCalled();
  });

  it('marks every note material when the account is not the Notes owner', async () => {
    const reader = new ReviewCandidateReader({ aggregator: fakeAggregator(DAYS), notesSource: fakeNotes([NOTE]), notesOwner: 'other' });
    expect(await reader.unavailable({ ownerKey: 'member', sub: 'member', materials: [material(CAL), material(NOTE_REF)] })).toEqual([1]);
  });

  it('marks nothing it could not check', async () => {
    const aggregator = { getAvailableSources: () => [], aggregateRange: async () => { throw new Error('disk'); } };
    const notesSource = { listNotebookNotes: async () => [], existingIds: async () => { throw new Error('offline'); } };
    const reader = new ReviewCandidateReader({ aggregator, notesSource, notesOwner: 'member' });
    expect(await reader.unavailable({ ownerKey: 'member', sub: 'member', materials: [material(CAL), material(NOTE_REF)] })).toEqual([]);
  });
});
