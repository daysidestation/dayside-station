import { describe, expect, it } from 'vitest';
import { createAgendaClient } from './agendaClient.js';

/** Every URL the planner's client calls, exactly as before the route table. */
describe('agenda client URLs', () => {
  const calls = [];
  const fetcher = async (path, init) => {
    calls.push(`${init?.method ?? 'GET'} ${path}`);
    return new Response('{}', { status: 200, headers: { ETag: '"1"' } });
  };
  const client = createAgendaClient(fetcher);

  it('calls the agenda, people and launch routes', async () => {
    await client.seriesList();
    await client.createSeries({ title: 'T' });
    await client.series('series a');
    await client.table('series-a', { from: '2026-01-04', count: 3 });
    await client.commands('series-a', []);
    await client.dateCommands('series a', { op_id: 'o', commands: [] });
    await client.undo('series-a', 'op 1', 'op-2');
    await client.undoDateChange('series a', 'op/2');
    await client.addMeeting('series-a', { op_id: 'o', date: '2026-01-05', basis: 'empty' });
    await client.journal('series-a', { date: '2026-01-04' });
    await client.checkRule('series-a', 3);
    await client.changeMeetingDay('series-a', 'sunday', '"1"');
    await client.setSeriesImage('series-a', null, '"1"');
    await client.plans('series-a');
    await client.plan('series-a', '2026-01-04');
    await client.people();
    await client.createGuest({ name: 'G' }, '"1"');
    await client.updateGuest('guest 1', { name: 'G' }, '"1"');
    await client.archiveGuest('guest-1', '"1"');
    await client.describe({ kind: 'content', id: 'source-a:1' }, 'play');
    expect(calls).toEqual([
      'GET /api/v1/admin/content/agendas',
      'POST /api/v1/admin/content/agendas',
      'GET /api/v1/admin/content/agendas/series%20a',
      'GET /api/v1/admin/content/agendas/series-a/table?from=2026-01-04&count=3',
      'POST /api/v1/admin/content/agendas/series-a/commands',
      'POST /api/v1/admin/content/agendas/series%20a/commands',
      'POST /api/v1/admin/content/agendas/series-a/commands/op%201/undo',
      'POST /api/v1/admin/content/agendas/series%20a/commands/op%2F2/undo',
      'POST /api/v1/admin/content/agendas/series-a/occurrences',
      'GET /api/v1/admin/content/agendas/series-a/journal?date=2026-01-04',
      'POST /api/v1/admin/content/agendas/series-a/rules/check',
      'PUT /api/v1/admin/content/agendas/series-a/calendar',
      'PUT /api/v1/admin/content/agendas/series-a/image',
      'GET /api/v1/admin/content/agendas/series-a/plans',
      'GET /api/v1/admin/content/agendas/series-a/plans/2026-01-04',
      'GET /api/v1/admin/people?includeArchived=true',
      'POST /api/v1/admin/people/guests',
      'PUT /api/v1/admin/people/guests/guest%201',
      'POST /api/v1/admin/people/guests/guest-1/archive',
      'POST /api/v1/participant-launches/describe',
    ]);
  });
});
