import { describe, expect, it } from 'vitest';
import { AGENDA_ADMIN_API, AGENDA_ADMIN_PAGES, AGENDA_PAGE_ROUTES, agendaApi, agendaEditorUrl, agendaPages } from './agendaRoutes.mjs';

describe('the agenda route table', () => {
  it('pins the admin page URLs', () => {
    expect(AGENDA_ADMIN_PAGES).toBe('/admin/content/agendas');
    expect(agendaPages.index()).toBe('/admin/content/agendas');
    expect(agendaPages.series('series-a')).toBe('/admin/content/agendas/series-a');
    expect(agendaPages.series('a b/c')).toBe('/admin/content/agendas/a%20b%2Fc');
    expect(agendaPages.planner('series-a')).toBe('/admin/content/agendas/series-a');
    expect(agendaPages.planner('series-a', '2026-01-04')).toBe('/admin/content/agendas/series-a?date=2026-01-04');
    expect(agendaPages.plan('series-a', '2026-01-04')).toBe('/admin/content/agendas/series-a/plans/2026-01-04');
    expect(() => agendaPages.plan('series-a', '../x')).toThrow();
  });

  it('pins the admin API URLs', () => {
    expect(AGENDA_ADMIN_API).toBe('/api/v1/admin/content/agendas');
    expect(agendaApi.index()).toBe('/api/v1/admin/content/agendas');
    expect(agendaApi.series('series-a')).toBe('/api/v1/admin/content/agendas/series-a');
    expect(agendaApi.plan('series-a', '2026-01-04')).toBe('/api/v1/admin/content/agendas/series-a/plans/2026-01-04');
  });

  it('pins every admin API sub-route, byte for byte', () => {
    const base = '/api/v1/admin/content/agendas';
    expect(agendaApi.environment()).toBe(`${base}/_environment`);
    expect(agendaApi.series('a b/c')).toBe(`${base}/a%20b%2Fc`);
    expect(agendaApi.image('series-a')).toBe(`${base}/series-a/image`);
    expect(agendaApi.archive('series-a')).toBe(`${base}/series-a/archive`);
    expect(agendaApi.table('series-a')).toBe(`${base}/series-a/table`);
    expect(agendaApi.commands('series-a')).toBe(`${base}/series-a/commands`);
    expect(agendaApi.undo('series-a', 'op 1/2')).toBe(`${base}/series-a/commands/op%201%2F2/undo`);
    expect(agendaApi.occurrences('series-a')).toBe(`${base}/series-a/occurrences`);
    expect(agendaApi.journal('series-a')).toBe(`${base}/series-a/journal`);
    expect(agendaApi.checkRule('series-a')).toBe(`${base}/series-a/rules/check`);
    expect(agendaApi.calendar('series-a')).toBe(`${base}/series-a/calendar`);
    expect(agendaApi.plans('a b')).toBe(`${base}/a%20b/plans`);
  });

  it('pins the admin page router paths', () => {
    expect(AGENDA_PAGE_ROUTES).toEqual({ index: '/admin/content/agendas', series: '/admin/content/agendas/:seriesId' });
  });
});

it('routes series variants and rejects malformed agenda IDs', () => {
  for (const id of ['agenda:meeting', 'agenda:meeting/current', 'agenda:meeting/2026-12-20']) {
    expect(agendaEditorUrl(id)).toBe('/admin/content/agendas/meeting');
  }
  expect(agendaEditorUrl('agenda:meeting/bogus')).toBeNull();
  expect(agendaEditorUrl('menu:meeting')).toBeUndefined();
});
