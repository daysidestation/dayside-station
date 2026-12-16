import { describe, expect, it } from 'vitest';
import { createAdminAgendasRouter } from './adminAgendas.mjs';
import { AGENDA_ADMIN_API, AGENDA_API_RETIRED, AGENDA_API_ROUTES, agendaApi } from '../../portable/agendaRoutes.mjs';

/**
 * The route table (`portable/agendaRoutes.mjs`) and the router agree: every
 * route in the table is mounted with its methods, every mounted route is in the
 * table, and the retired weekly-plan reads stay unmounted. Read from the
 * router's own stack, so a route added, moved or renamed on either side fails here.
 */
const router = createAdminAgendasRouter({ householdId: 'h', planning: {}, program: {}, seriesCommands: {}, logger: null });
const mounted = router.stack.filter((layer) => layer.route).map((layer) => ({
  path: layer.route.path,
  methods: Object.keys(layer.route.methods).filter((method) => layer.route.methods[method]).map((method) => method.toUpperCase()),
  layer,
}));
const methodsAt = (path) => [...new Set(mounted.filter((entry) => entry.path === path).flatMap((entry) => entry.methods))].sort();
const matches = (method, path) => mounted.some((entry) => entry.methods.includes(method) && entry.layer.match(path));
const underRoot = (url) => {
  expect(url.startsWith(AGENDA_ADMIN_API)).toBe(true);
  return url.slice(AGENDA_ADMIN_API.length) || '/';
};

describe('the agenda route table and the mounted router', () => {
  it('mounts every route in the table, with exactly its methods', () => {
    for (const [name, { path, methods }] of Object.entries(AGENDA_API_ROUTES)) {
      expect({ name, methods: methodsAt(path) }).toEqual({ name, methods: [...methods].sort() });
    }
  });

  it('has every mounted route in the table', () => {
    const table = Object.values(AGENDA_API_ROUTES).map((entry) => entry.path);
    expect([...new Set(mounted.map((entry) => entry.path))].filter((path) => !table.includes(path))).toEqual([]);
  });

  it('the URLs agendaApi builds reach those routes', () => {
    const calls = [
      ['GET', agendaApi.index()], ['POST', agendaApi.index()], ['GET', agendaApi.environment()],
      ['GET', agendaApi.series('series-a')], ['DELETE', agendaApi.series('series-a')],
      ['PUT', agendaApi.image('series-a')], ['POST', agendaApi.archive('series-a')],
      ['GET', agendaApi.table('series-a')], ['POST', agendaApi.commands('series-a')],
      ['POST', agendaApi.undo('series-a', 'op-1')], ['POST', agendaApi.occurrences('series-a')],
      ['GET', agendaApi.journal('series-a')], ['POST', agendaApi.checkRule('series-a')],
      ['PUT', agendaApi.calendar('series-a')],
    ];
    expect(calls.filter(([method, url]) => !matches(method, underRoot(url)))).toEqual([]);
  });

  it('the retired weekly-plan reads stay unmounted (the server answers 404)', () => {
    expect(Object.values(AGENDA_API_RETIRED).filter(({ path }) => methodsAt(path).length)).toEqual([]);
    expect(matches('GET', underRoot(agendaApi.plans('series-a')))).toBe(false);
    expect(matches('GET', underRoot(agendaApi.plan('series-a', '2026-01-04')))).toBe(false);
  });
});
