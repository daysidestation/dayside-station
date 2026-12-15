import { describe, it, expect, beforeEach } from 'vitest';
import { runAgendaCli } from './agenda.cli.mjs';

const env = { DAYSIDE_AGENDA_TOKEN: 'token-1', DAYSIDE_AGENDA_SERVER: 'http://agenda.invalid' };
let calls;
let out;

function fakeFetch(answers) {
  return async (url, init) => {
    calls.push({ url: String(url), method: init.method, headers: init.headers, body: init.body ? JSON.parse(init.body) : undefined });
    const { status = 200, body = {}, etag = null } = answers.shift();
    return { ok: status < 400, status, json: async () => body, headers: { get: (name) => (name === 'ETag' ? etag : null) } };
  };
}
const stdout = { write: (text) => out.push(JSON.parse(text)) };
const run = (args, answers) => runAgendaCli(args, { fetchImpl: fakeFetch(answers), env, stdout });

beforeEach(() => {
  calls = [];
  out = [];
});

describe('agenda series and guests', () => {
  it('archives a series with the revision it just read', async () => {
    await run(['series', 'archive', '--series', 'midweek'], [
      { etag: '"abc"', body: { status: 'active' } },
      { body: { status: 'archived', revision: 4 } },
    ]);
    expect(calls[0]).toMatchObject({ method: 'GET', url: 'http://agenda.invalid/api/v1/admin/content/agendas/midweek' });
    expect(calls[1]).toMatchObject({
      method: 'POST',
      url: 'http://agenda.invalid/api/v1/admin/content/agendas/midweek/archive',
      headers: { 'If-Match': '"abc"', Authorization: 'Bearer token-1' },
      body: {},
    });
    expect(out).toEqual([{ series: 'midweek', status: 'archived', revision: 4 }]);
  });

  it('purges a series by its exact title and prints where it went', async () => {
    await run(['series', 'purge', '--series', 'midweek', '--confirm-title', 'Midweek', '--server', 'https://other.invalid'], [
      { body: { seriesId: 'midweek', purgedTo: 'agendas/_purged/midweek-20261208T153000Z' } },
    ]);
    expect(calls[0]).toMatchObject({
      method: 'DELETE', url: 'https://other.invalid/api/v1/admin/content/agendas/midweek', body: { confirmTitle: 'Midweek' },
    });
    expect(out).toEqual([{ series: 'midweek', purged: true, movedTo: 'agendas/_purged/midweek-20261208T153000Z' }]);
  });

  it('purges a guest with the directory revision', async () => {
    await run(['guests', 'purge', '--id', 'visitor'], [{ etag: '"7"', body: { people: [] } }, { body: { purged: true } }]);
    expect(calls[0]).toMatchObject({ method: 'GET', url: 'http://agenda.invalid/api/v1/admin/people?includeArchived=true' });
    expect(calls[1]).toMatchObject({
      method: 'DELETE', url: 'http://agenda.invalid/api/v1/admin/people/guests/visitor', headers: { 'If-Match': '"7"' },
    });
    expect(calls[1].body).toBeUndefined();
    expect(out).toEqual([{ guest: 'visitor', purged: true }]);
  });

  it('refuses bad arguments before any request, and reports a refusal by its code', async () => {
    await expect(run(['series', 'purge', '--series', 'midweek'], [])).rejects.toThrow(/confirm-title/);
    await expect(run(['series', 'delete', '--series', 'midweek'], [])).rejects.toThrow(/Usage/);
    await expect(run(['guests', 'purge', '--name', 'x'], [])).rejects.toThrow(/Invalid CLI option/);
    await expect(runAgendaCli(['guests', 'purge', '--id', 'x'], { fetchImpl: fakeFetch([]), env: {}, stdout }))
      .rejects.toThrow(/DAYSIDE_AGENDA_TOKEN/);
    expect(calls).toEqual([]);
    const refused = run(['guests', 'purge', '--id', 'visitor'], [
      { etag: '"7"' },
      { status: 409, body: { code: 'referenced', references: [{ seriesId: 'midweek', where: 'program' }] } },
    ]);
    await expect(refused).rejects.toMatchObject({ code: 'referenced', references: [{ seriesId: 'midweek' }] });
  });
});
