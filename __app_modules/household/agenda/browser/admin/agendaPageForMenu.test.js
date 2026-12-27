import { expect, it } from 'vitest';
import { agendaPageForMenu } from './agendaPageForMenu.js';

const client = { seriesList: async () => ({ document: { series: [{ document: { series_id: 'meeting' } }, { document: { series_id: 'awards' } }] } }) };

it('finds the agenda with the name the menu had', async () => {
  expect(await agendaPageForMenu('meeting', { client })).toBe('/admin/content/agendas/meeting');
});

it('finds nothing for a menu that was never an agenda', async () => {
  expect(await agendaPageForMenu('music', { client })).toBeNull();
});
