import { expect, it, vi } from 'vitest';
import { HouseholdContextService } from '#apps/common/context/HouseholdContextService.mjs';
import { routerFixture } from '../../../tests/_lib/api-contract/routerFixture.mjs';
import { createCalendarRouter } from './server/api/calendar.mjs';
import { CalendarReadContext } from './server/application/CalendarReadContext.mjs';

const owner = '__app_modules/personal/calendar';
const base = '/api/v1/calendar/events';

it('shows the household calendar only to a member holding the calendar grant', async () => {
  const start = new Date().toISOString();
  const today = start.slice(0, 10);
  const readEvents = vi.fn(() => [
    { id: 'event-1', summary: 'Garden day', start: { dateTime: start }, end: { dateTime: start }, organizer: { displayName: 'Family' } },
    { summary: 'Holiday', start: { date: today }, end: { date: today } },
  ]);
  const calendarReadContext = new CalendarReadContext({ eventSource: { readEvents }, logger: { warn() {} },
    householdContext: new HouseholdContextService({ defaultHouseholdId: () => 'home', getTimezone: () => 'UTC' }) });
  const { as, grant, revoke, valid, state } = await routerFixture({ owner, count: 6, owned: row => row.sourceOwner === owner,
    mount: app => app.use('/api/v1/calendar', createCalendarRouter({ calendarReadContext })) });
  const member = as('member');
  const paths = [[base, base], [base + '/today', base + '/today'], [`${base}/${today}`, base + '/{date}']];

  for (const [path] of paths) for (const method of ['get', 'head']) {
    await as(null)[method](path).expect(401);
    await member[method](path).expect(403);
  }
  expect(readEvents).not.toHaveBeenCalled();

  grant('calendar.read');
  for (const [path, route] of paths) {
    const body = valid('get', route, await member.get(path).expect(200));
    expect((Array.isArray(body) ? body : body.events).map(row => row.summary)).toContain('Garden day');
    expect((await member.head(path).expect(200)).text).toBeFalsy();
  }
  valid('get', base + '/{date}', await member.get(base + '/not-a-date').expect(400));
  expect(readEvents.mock.calls.every(([household]) => household === 'home')).toBe(true);

  readEvents.mockClear();
  await as('other').get(base).expect(403);
  await member.get(base).query({ household: 'another' }).expect(403);
  revoke('calendar.read');
  await member.get(base).expect(403);
  grant('calendar.read');
  state.current = false;
  await member.get(base).expect(403);
  expect(readEvents).not.toHaveBeenCalled();
});
