import { describe, expect, it } from 'vitest';
import { candidatesFromDays, caption, coverageOf, noteCandidates } from './reviewCandidates.mjs';
import { refKey, validRef } from './reviewRules.mjs';

const day = (sources) => ({ sources, categories: {}, summaries: [] });
const only = (source, data, date = '2025-08-10') => candidatesFromDays({ [date]: day({ [source]: data }) });

describe('caption', () => {
  it('joins lines, trims and cuts to 120 characters', () => {
    expect(caption('  Garden\n  club   meeting ')).toBe('Garden club meeting');
    expect(caption('x'.repeat(300))).toHaveLength(120);
    expect(caption(null)).toBe('');
  });
});

describe('candidatesFromDays', () => {
  it('makes one candidate per record for sources whose records have an id', () => {
    const found = candidatesFromDays({
      '2025-08-10': day({
        gmail: { sent: [{ id: 'g1', subject: 'Seed order' }], received: [{ id: 'g2', subject: 'Club minutes' }], total: 2 },
        todoist: { created: [{ id: 't1', content: 'Water the beds', action: 'created' }], completed: [{ id: 't1', content: 'Water the beds', action: 'completed' }] },
        clickup: { created: [], completed: [{ id: 'c1', name: 'Fix the gate', action: 'completed' }] },
        shopping: { receipts: [{ merchant: 'Seed shop', orderId: 'o1', total: 12, itemCount: 3, items: [] }] },
        github: [{ type: 'commit', repo: 'garden-log', sha: 'abc123', message: 'Add bed map', time: '10:00' }],
        work: { events: [{ ref: { provider: 'tracker', accountId: 'a1', kind: 'issue', id: '42' }, type: 'closed', title: 'Order compost', occurredAt: '2025-08-10T15:00:00Z' }], total: 1 },
      }),
    });
    const brief = found.map((c) => [c.source, c.ref.key, c.caption, c.ranked]);
    expect(brief).toEqual([
      ['gmail', 'g1', 'Seed order', true],
      ['gmail', 'g2', 'Club minutes', true],
      ['todoist', 't1:created', 'Water the beds', true],
      ['todoist', 't1:completed', 'Water the beds', true],
      ['clickup', 'c1:completed', 'Fix the gate', true],
      ['shopping', 'o1', 'Seed shop, 3 items', true],
      ['github', 'abc123', 'Add bed map', true],
      ['work', '["tracker","a1","issue","42"]:closed', 'closed: Order compost', true],
    ]);
    for (const candidate of found) {
      expect(candidate.date).toBe('2025-08-10');
      expect(candidate.ref).toMatchObject({ context: 'lifelog', source: candidate.source, date: '2025-08-10' });
      expect(validRef(candidate.ref)).toBe(true);
    }
  });

  it('makes one candidate per day for day-level sources', () => {
    const found = candidatesFromDays({
      '2025-08-10': day({
        strava: [{ title: 'Morning ride', type: 'Ride' }, { type: 'Walk' }],
        calendar: [{ summary: 'Garden club', time: '09:00' }, { summary: 'Dentist' }],
        checkins: [{ venue: 'Seed shop' }, { venue: { name: 'Park' } }],
        lastfm: [{ artist: 'Band A', title: 'One' }, { artist: 'Band A', title: 'Two' }, { artist: 'Band B', title: 'Three' }],
        reddit: [{ type: 'comment', subreddit: 'gardening', body: 'A long private comment.', linkTitle: 'Tomato blight' }, { type: 'post', subreddit: 'compost' }],
        nutrition: { calories: 2104.4, foodItems: [{}, {}, {}] },
        weight: { lbs: 150.2 },
        fitness: { steps: 8000, activities: [{ title: 'Yoga' }] },
      }),
    });
    expect(found.map((c) => [c.source, c.caption])).toEqual([
      ['strava', 'Morning ride; Walk'],
      ['calendar', 'Garden club; Dentist'],
      ['checkins', 'Seed shop; Park'],
      ['lastfm', '3 tracks: Band A, Band B'],
      ['reddit', 'Tomato blight; r/compost'],
      ['nutrition', '2104 calories, 3 foods'],
      ['weight', '150.2 lbs'],
      ['fitness', '8000 steps; Yoga'],
    ]);
    for (const candidate of found) {
      expect(candidate.ref).toEqual({ context: 'lifelog', source: candidate.source, date: '2025-08-10' });
      expect(candidate.ranked).toBe(true);
    }
  });

  it('never puts a comment body in a caption', () => {
    const [candidate] = only('reddit', [{ type: 'comment', subreddit: 'gardening', body: 'A long private comment.' }]);
    expect(candidate.caption).toBe('r/gardening');
  });

  it('captions a journal message with the source and time of day and never ranks it', () => {
    const found = only('journalist', {
      messages: [
        { id: 'm1', content: 'A private journal entry.', timestamp: '2025-08-10T21:15:00-06:00', senderName: 'Someone' },
        { id: 'm2', content: 'Another private entry.', timestamp: 'unknown' },
      ],
    });
    expect(found.map((c) => [c.ref.key, c.caption, c.ranked])).toEqual([
      ['m1', 'journalist, 21:15', false],
      ['m2', 'journalist', false],
    ]);
    expect(JSON.stringify(found)).not.toContain('private');
    expect(JSON.stringify(found)).not.toContain('Someone');
  });

  it('folds records without an id into one day-level candidate', () => {
    const found = only('gmail', { sent: [{ subject: 'No id one' }, { id: 'g1', subject: 'Has id' }], received: [{ subject: 'No id two' }] });
    expect(found.map((c) => [c.ref.key ?? null, c.caption])).toEqual([
      ['g1', 'Has id'],
      [null, 'No id one; No id two'],
    ]);
  });

  it('gives a source it does not know one unranked candidate named for the source', () => {
    const [candidate] = only('barometer', { readings: [1, 2, 3], note: 'private' });
    expect(candidate).toEqual({
      ref: { context: 'lifelog', source: 'barometer', date: '2025-08-10' },
      date: '2025-08-10', source: 'barometer', caption: 'barometer', ranked: false,
    });
  });

  it('does not rank a candidate that has no words of its own', () => {
    const [candidate] = only('calendar', [{ time: '09:00' }]);
    expect(candidate).toMatchObject({ caption: 'calendar', ranked: false });
  });

  it('makes nothing for empty data, a bad date or an inherited key', () => {
    expect(only('calendar', [])).toEqual([]);
    expect(only('gmail', { sent: [], received: [], total: 0 })).toEqual([]);
    expect(only('weight', null)).toEqual([]);
    expect(only('barometer', {})).toEqual([]);
    expect(only('calendar', [{ summary: 'x' }], 'not-a-date')).toEqual([]);
    const sources = Object.create({ calendar: [{ summary: 'inherited' }] });
    expect(candidatesFromDays({ '2025-08-10': { sources } })).toEqual([]);
    expect(candidatesFromDays(null)).toEqual([]);
  });

  it('gives every candidate of a range its own ref', () => {
    const found = candidatesFromDays({
      '2025-08-10': day({ calendar: [{ summary: 'a' }], gmail: { sent: [{ id: 'g1', subject: 's' }], received: [] } }),
      '2025-08-11': day({ calendar: [{ summary: 'a' }], gmail: { sent: [{ id: 'g1', subject: 's' }], received: [] } }),
    });
    expect(new Set(found.map((c) => refKey(c.ref))).size).toBe(found.length);
  });
});

describe('noteCandidates', () => {
  const period = { start: '2025-06-01', end: '2026-06-01', zone: 'America/Denver' };
  it('dates a note by its created time in the declared zone and keeps notes inside the period', () => {
    const found = noteCandidates([
      { id: 'n1', title: 'What the garden taught me', createdTime: Date.parse('2025-08-11T03:00:00Z') },
      { id: 'n2', title: 'Before the period', createdTime: Date.parse('2025-05-31T12:00:00Z') },
      { id: 'n3', title: 'On the end date', createdTime: Date.parse('2026-06-01T12:00:00Z') },
      { id: 'n4', title: '   ', createdTime: Date.parse('2025-09-01T12:00:00Z') },
      { id: '', title: 'No id', createdTime: Date.parse('2025-09-01T12:00:00Z') },
      { id: 'n6', title: 'No time' },
    ], period);
    expect(found).toEqual([
      { ref: { context: 'notes', date: '2025-08-10', key: 'n1' }, date: '2025-08-10', source: 'notes', caption: 'What the garden taught me', ranked: true },
      { ref: { context: 'notes', date: '2025-09-01', key: 'n4' }, date: '2025-09-01', source: 'notes', caption: 'notes', ranked: false },
    ]);
  });
});

describe('coverageOf', () => {
  it('lists every source with the first and last date it has in the period, or neither', () => {
    const candidates = [
      ...only('calendar', [{ summary: 'a' }], '2025-08-10'),
      ...only('calendar', [{ summary: 'b' }], '2025-11-02'),
      ...only('weight', { lbs: 150 }, '2025-09-01'),
    ];
    expect(coverageOf(['weight', 'lastfm', 'calendar'], candidates)).toEqual([
      { source: 'calendar', from: '2025-08-10', to: '2025-11-02' },
      { source: 'lastfm' },
      { source: 'weight', from: '2025-09-01', to: '2025-09-01' },
    ]);
  });

  it('lists a source that has candidates even when it was not named', () => {
    expect(coverageOf([], only('barometer', { a: 1 }))).toEqual([{ source: 'barometer', from: '2025-08-10', to: '2025-08-10' }]);
  });
});
