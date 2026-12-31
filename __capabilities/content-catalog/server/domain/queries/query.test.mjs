import { describe, it, expect } from 'vitest';
import { queryOf } from './query.mjs';

describe('queryOf: a saved query as the model has it', () => {
  it('gives each line an entry: its place is its id, its days are a condition', () => {
    const query = queryOf('evening', {
      title: 'Evening', audio: { queue: ['plex:9'] }, cover: 'immich:c',
      items: [
        { type: 'titlecard', text: { title: 'Hello' } },
        { source: 'immich', params: { month: 1 }, days: 'weekend', audio: { queue: ['plex:8'] } },
        { query: 'other' },
        { type: 'titlecard', text: {} },
        { type: 'list', id: 'menu:sample' },
        { type: 'titlecard', text: {} },
      ],
    });
    expect(query).toMatchObject({ id: 'evening', title: 'Evening', audio: { queue: ['plex:9'] }, cover: 'immich:c', choose: 'all' });
    expect(query.entries.map(({ id, kind }) => [id, kind])).toEqual([
      ['evening:0', 'titlecard'], ['evening:1', 'immich'], ['evening:2', 'query'], ['evening:3', 'titlecard'], ['evening:4', 'list'], ['evening:5', 'titlecard'],
    ]);
    expect(query.entries.map(({ role }) => role)).toEqual(['opening', undefined, undefined, 'divider', undefined, 'closing']);
    expect(query.entries[1]).toMatchObject({ when: [{ type: 'days', days: 'weekend' }], audio: { queue: ['plex:8'] } });
    expect(query.entries[2].query).toBe('other');
    expect(query.entries[0].when).toBeUndefined();
  });

  it('keeps the line whole for its source, so the id of a list is still its own', () => {
    const line = { type: 'list', id: 'menu:sample' };
    expect(queryOf('q', { items: [line] }).entries[0].line).toBe(line);
  });

  it('reads the words of the model where a line has them', () => {
    const [entry] = queryOf('q', {
      choose: 'first', once: true,
      items: [{ key: 'winter', type: 'titles', ids: ['a:1'], when: [{ type: 'season', season: 'christmas' }], priority: 'high', rule: { take: 3 } }],
    }).entries;
    expect(entry).toMatchObject({ id: 'q:winter', kind: 'titles', when: [{ type: 'season', season: 'christmas' }], priority: 'high', rule: { take: 3 } });
    expect(queryOf('q', { choose: 'first', once: true, items: [] })).toMatchObject({ choose: 'first', once: true });
  });

  it('a group holds its entries in place', () => {
    const [group] = queryOf('q', { items: [{ type: 'group', items: [{ type: 'titlecard' }, { type: 'titles', ids: [] }] }] }).entries;
    expect(group.kind).toBe('group');
    expect(group.entries.map(({ id, role }) => [id, role])).toEqual([['q:0.0', 'opening'], ['q:0.1', undefined]]);
  });

  it('a reviewed rotation is refused with any music, as it is today', () => {
    const line = { type: 'reviewed-rotation', params: {} };
    expect(queryOf('q', { items: [line] }).entries).toHaveLength(1);
    expect(queryOf('q', { audio: { queue: [] }, items: [line] })).toMatchObject({ entries: [], refused: 'reviewed-rotation with audio' });
    const refused = queryOf('q', { cover: 'c', items: [line, { type: 'immich', audio: { queue: [] } }] });
    expect(refused.entries).toEqual([]);
    expect(refused.audio).toBeUndefined();
  });
});
