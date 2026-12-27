import { agendaPages } from '../../portable/agendaRoutes.mjs';
import { agendaClient } from './agendaClient.js';

/** The planner of the agenda with this menu's name, for a menu that became an agenda; null when there is none. */
export async function agendaPageForMenu(name, { signal, client = agendaClient } = {}) {
  const { document: { series } } = await client.seriesList({ signal });
  return series.some(({ document }) => document.series_id === name) ? agendaPages.series(name) : null;
}
