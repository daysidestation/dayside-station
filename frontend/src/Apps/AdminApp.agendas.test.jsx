import React from 'react';
import {it,expect,vi} from 'vitest';
import {render,screen} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {readFileSync} from 'node:fs';
import AdminApp from './AdminApp.jsx';

vi.mock('../modules/Admin/shared/AdminSessionBoundary.jsx', () => ({ default: ({ children }) => children }));

it('renders the canonical agenda overview within the Admin shell',async()=>{
 vi.stubGlobal('fetch',vi.fn(async url=>new Response(JSON.stringify(String(url).includes('/agendas')?{series:[]}:{}),{status:200,headers:{'Content-Type':'application/json'}})));
 render(<MemoryRouter initialEntries={['/content/agendas']}><AdminApp/></MemoryRouter>);
 expect(await screen.findByRole('heading',{name:'Agendas'})).toBeTruthy();
 expect(screen.getByRole('link',{name:'Agendas'})).toHaveAttribute('href','/admin/content/agendas');
 vi.unstubAllGlobals();
});
// A weekly-plan series: its table is refused. Its editors are retired, so every address shows the same note.
function weeklySeries() {
  const body = { code: 'series_not_migrated', message: 'This series still uses weekly plans' };
  return new Response(JSON.stringify(body), { status: 409, headers: { 'Content-Type': 'application/json' } });
}

it.each([
 '/content/agendas/s',
 '/content/agendas/s/plans/p',
 '/content/agendas/s/weeks/2026-11-23',
])('a weekly-plan series at %s says it needs moving to the planner',async(path)=>{
 vi.stubGlobal('fetch',vi.fn(async url=>String(url).includes('/table')?weeklySeries():new Response(JSON.stringify({people:[]}),{status:200,headers:{'Content-Type':'application/json'}})));
 render(<MemoryRouter initialEntries={[path]}><AdminApp/></MemoryRouter>);
 expect(await screen.findByText(/uses weekly plans, which are retired/)).toBeTruthy();
 vi.unstubAllGlobals();
});

it('renders the planner for a series planned in the table', async () => {
  const table = {
    series: { series_id: 's', title: 'Table series', calendar: { timezone: 'UTC', meeting_day: 'sunday' } },
    revision: 1,
    current: { date: '2026-01-04', heldOn: '2026-01-04', isToday: false },
    program: { sections: [{ uid: 'main', rows: [] }], rows: {}, people: [], occurrences: {} },
    columns: [{ date: '2026-01-04', held: false, skipped: false, heldOn: '2026-01-04', rows: [] }],
  };
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    const body = String(url).includes('/table') ? table : { people: [] };
    return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }));
  render(<MemoryRouter initialEntries={['/content/agendas/s']}><AdminApp/></MemoryRouter>);
  expect(await screen.findByRole('heading', { name: 'Table series' })).toBeTruthy();
  vi.unstubAllGlobals();
});

it('takes the agenda page routes from the agenda\'s published route table', async () => {
  const { AGENDA_ADMIN_APP_ROUTES } = await import('../../../__app_modules/household/agenda/portable/agendaRoutes.mjs');
  expect(AGENDA_ADMIN_APP_ROUTES).toEqual({
    index: 'content/agendas',
    series: 'content/agendas/:seriesId',
    week: 'content/agendas/:seriesId/weeks/:weekOf',
    plan: 'content/agendas/:seriesId/plans/:planId',
  });
  const source = readFileSync(new URL('./AdminApp.jsx', import.meta.url), 'utf8');
  expect(source).not.toMatch(/['"`]\/?(admin\/)?content\/agendas\b/);
});
