import { describe, expect, it } from 'vitest';
import { HarvestedLifelogSourceRegistry } from '../HarvestedLifelogSourceRegistry.mjs';

// Half past eight in the evening in Denver, and already the next day in UTC.
const session = { id: 'one', started: '2026-05-05T02:30:00.000Z', lastPlayed: '2026-05-05T02:42:30.000Z', notes: 900, instrument: 'Digital Keyboard', player: 'player' };
const registry = (read, warn = () => {}) => new HarvestedLifelogSourceRegistry({
  userLoadFile: () => null, userTimezone: () => 'America/Denver', pianoSessionReader: { read }, logger: { warn },
});

describe('piano playing in the Lifelog', () => {
  it('is on the day it was played where the person lives', async () => {
    let asked;
    const { days, availableSources } = await registry(input => { asked = input; return [session]; }).readRange('player', ['2026-05-04', '2026-05-05']);
    expect(asked).toEqual({ username: 'player', from: Date.parse('2026-05-04T06:00:00Z'), to: Date.parse('2026-05-06T05:59:59.999Z') });
    expect(days['2026-05-04']).toEqual([{
      source: 'piano', category: 'music', summary: 'PIANO PLAYING (13 min):\n  - 8:30 PM: 13 min, 900 notes',
      data: [{ id: 'one', time: '8:30 PM', started: session.started, lastPlayed: session.lastPlayed, seconds: 750, notes: 900, instrument: 'Digital Keyboard' }],
    }]);
    expect(days['2026-05-05']).toEqual([]);
    expect(availableSources).toEqual(['piano']);
  });

  it('leaves the rest of the day whole when the sessions cannot be read', async () => {
    const warned = [];
    const { days } = await registry(() => { throw new Error('unreadable'); }, event => warned.push(event)).readRange('player', ['2026-05-04']);
    expect(days['2026-05-04']).toEqual([]);
    expect(warned).toEqual(['lifelog.source.read-failed']);
  });
});
