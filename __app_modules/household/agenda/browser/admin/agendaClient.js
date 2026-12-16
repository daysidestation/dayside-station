import { daysideApiResponse } from '../../../../../frontend/src/lib/api.mjs';
import { agendaApi } from '../../portable/agendaRoutes.mjs';
import { peopleRoutes } from '../../../../../__capabilities/household-identity/portable/peopleRoutes.mjs';
import { participantLaunchPath } from '../../../../../__capabilities/content-catalog/portable/participant-launch.mjs';

export function createAgendaClient(fetcher) {
  async function request(path, { method = 'GET', body, etag, signal, keepalive = false } = {}) {
    // Injected fetch adapters historically receive the route relative to the origin.
    const send = fetcher && ((_url, init) => fetcher(path, init));
    const response = await daysideApiResponse(path, {
      method, data: body, ifMatch: etag, signal, keepalive, withContentType: body !== undefined,
    }, send);
    const document = await response.json();
    if (!response.ok) {
      const error = new Error(document.message || 'Request failed');
      throw Object.assign(error, document, { status: response.status });
    }
    return { document, etag: response.headers.get('ETag') };
  }
  const query = (values) => {
    const entries = Object.entries(values).filter(([, value]) => value !== undefined && value !== null);
    if (!entries.length) {
      return '';
    }
    return `?${new URLSearchParams(entries).toString()}`;
  };
  // A program series: the table over meeting dates, its commands, undo and journal.
  const program = {
    table: (id, { from, count, signal } = {}) => {
      const path = `${agendaApi.table(id)}${query({ from, count })}`;
      return request(path, { signal });
    },
    commands: (id, commands, { keepalive = false } = {}) => request(agendaApi.commands(id), {
      method: 'POST',
      body: { commands },
      keepalive,
    }),
    undo: (id, opId, undoOpId, { keepalive = false } = {}) => {
      const path = agendaApi.undo(id, opId);
      return request(path, { method: 'POST', body: { op_id: undoOpId }, keepalive });
    },
    // One op of series commands, each naming its aggregate (`series` or `<series>/<date>`):
    // a date's own change (when the table says `dateChanges`), or any planner edit
    // when the table says `planner: 'series'`, with the planner's words for it (`said`).
    dateCommands: (id, { op_id: opId, commands, said }, { keepalive = false } = {}) => request(agendaApi.commands(id), {
      method: 'POST',
      body: { op_id: opId, commands, ...(said ? { said } : {}) },
      keepalive,
    }),
    // A bonus meeting (only when the table says `bonusMeetings`): a meeting on
    // `date`, a copy of the next meeting (`template`) or `empty`. Its undo is a date change's.
    addMeeting: (id, { op_id: opId, date, basis }) => request(agendaApi.occurrences(id), {
      method: 'POST',
      body: { op_id: opId, date, basis },
    }),
    undoDateChange: (id, opId, { keepalive = false } = {}) => request(agendaApi.undo(id, opId), { method: 'POST', body: {}, keepalive }),
    journal: (id, { date, signal } = {}) => request(`${agendaApi.journal(id)}${query({ date })}`, { signal }),
    checkRule: (id, within) => request(agendaApi.checkRule(id), { method: 'POST', body: { within } }),
    // `etag` is the series ETag the table carries (`series.etag`; under `planner: program` only).
    changeMeetingDay: (id, meetingDay, etag) => request(agendaApi.calendar(id), {
      method: 'PUT',
      body: { meeting_day: meetingDay },
      etag,
    }),
  };
  const post = (path, body, etag) => request(path, { method: 'POST', body, etag });
  return {
    ...program,
    seriesList: ({ signal } = {}) => request(agendaApi.index(), { signal }),
    // A new series, planned as one program: { title, meeting_day }.
    createSeries: (input) => post(agendaApi.index(), input),
    series: (id) => request(agendaApi.series(id)),
    // The series' picture (a path from the Lists image picker), or null to clear it.
    setSeriesImage: (id, image, etag) => request(agendaApi.image(id), { method: 'PUT', body: { image }, etag }),
    // Weekly plans are retired: their lists are only read.
    plans: (id, { signal } = {}) => request(agendaApi.plans(id), { signal }),
    // A list by plan id, addressed as its content id is. An id that names no
    // list is refused (rejected) before any request.
    plan: async (id, planId, { signal } = {}) => request(agendaApi.plan(id, planId), { signal }),
    people: ({ signal } = {}) => request(peopleRoutes.directory({ includeArchived: true }), { signal }),
    createGuest: (guest, etag) => post(peopleRoutes.guests(), guest, etag),
    updateGuest: (id, guest, etag) => {
      return request(peopleRoutes.guest(id), { method: 'PUT', body: guest, etag });
    },
    archiveGuest: (id, etag) => post(peopleRoutes.guestArchive(id), {}, etag),
    describe: (target, action) => post(participantLaunchPath('describe'), { target, action }),
  };
}
export const agendaClient = createAgendaClient();
