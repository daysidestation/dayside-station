/**
 * The Agenda live tests' fixture: what it records as it creates things on a
 * shadow tree, and what its cleanup puts back. A series is a program; guests
 * and one caller menu are made only when a test asks. (The weekly plans this
 * file used to cover were retired with the plan endpoints.)
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createAgendaFixture, currentListId, AGENDAS } from '../../../live/flow/agenda/fixture.mjs';
import { createFixtureCleanup } from '../../../live/flow/agenda/cleanup.mjs';
import { addDays, localDate } from '../../../../__app_modules/household/agenda/portable/occurrences.mjs';

const response = (url, body = {}, status = 200, etag = '"one"') => ({
  ok: () => status < 400, url: () => url, status: () => status,
  text: async () => JSON.stringify(body), json: async () => body, headers: () => ({ etag }),
});
const MENUS = '/api/v1/admin/content/lists/menus';
const PEOPLE = '/api/v1/admin/people?includeArchived=true';
const headers = { Authorization: 'Bearer fixture-token' };

/** A server that answers from `routes` ("METHOD url" → response or function) and records every call. */
function server(routes = {}) {
  const calls = [];
  const answer = method => async (url, options = {}) => {
    calls.push({ method, url, options });
    const route = routes[`${method} ${url}`];
    if (route === undefined) return response(url, {}, method === 'GET' ? 404 : 200);
    return typeof route === 'function' ? route(url, options) : route;
  };
  return { calls, get: answer('GET'), post: answer('POST'), put: answer('PUT'), delete: answer('DELETE'), dispose: vi.fn(async () => {}) };
}
const sent = (api, method) => api.calls.filter(call => call.method === method).map(call => call.url);

describe('cleanup of what one fixture made', () => {
  const seriesPath = '/api/v1/admin/content/agendas/live-1';
  const menuPath = `${MENUS}/agenda-caller-1`;
  const setup = (manifest, routes) => {
    const api = server(routes);
    const saveManifest = vi.fn(async () => {});
    const cleanup = createFixtureCleanup({ manifest, headers, seriesPath, saveManifest, createContext: async () => api });
    return { api, saveManifest, cleanup };
  };
  const full = () => ({
    seriesId: 'live-1', seriesCreated: true, guestIds: ['guest-1'], callerMenu: { name: 'agenda-caller-1', created: true }, cleanupFailures: [],
  });
  const people = active => response(PEOPLE, { people: [{ person: { kind: 'guest', id: 'guest-1' }, active }] }, 200, '"people-7"');

  it('deletes the caller menu, archives the guest and the series, then saves and lets go of its connection', async () => {
    let menuGone = false;
    const manifest = full();
    const { api, saveManifest, cleanup } = setup(manifest, {
      [`GET ${menuPath}`]: url => response(url, {}, menuGone ? 404 : 200),
      [`DELETE ${menuPath}`]: url => { menuGone = true; return response(url); },
      [`GET ${PEOPLE}`]: people(true),
      [`GET ${seriesPath}`]: response(seriesPath, { status: 'active' }, 200, '"series-3"'),
    });
    await cleanup();
    expect(sent(api, 'DELETE')).toEqual([menuPath]);
    expect(manifest.callerMenu.cleanupVerified).toBe(true);
    const archives = api.calls.filter(call => call.method === 'POST');
    expect(archives.map(call => call.url)).toEqual(['/api/v1/admin/people/guests/guest-1/archive', `${seriesPath}/archive`]);
    // Each archive names the version it read, so it cannot overwrite a newer one.
    expect(archives.map(call => call.options.headers['If-Match'])).toEqual(['"people-7"', '"series-3"']);
    expect(manifest.cleanupFailures).toEqual([]);
    expect(saveManifest).toHaveBeenCalledTimes(1);
    expect(api.dispose).toHaveBeenCalledTimes(1);
  });

  it('leaves alone what is already gone: a deleted menu, an archived guest, an archived series', async () => {
    const manifest = full();
    const { api, cleanup } = setup(manifest, {
      [`GET ${PEOPLE}`]: people(false),
      [`GET ${seriesPath}`]: response(seriesPath, { status: 'archived' }),
    });
    await cleanup();
    expect(sent(api, 'DELETE')).toEqual([]);
    expect(sent(api, 'POST')).toEqual([]);
    expect(manifest.callerMenu.cleanupVerified).toBe(true);
  });

  it('touches nothing when the fixture made nothing', async () => {
    const manifest = { seriesId: 'live-1', seriesCreated: false, guestIds: [], callerMenu: null, cleanupFailures: [] };
    const { api, saveManifest, cleanup } = setup(manifest);
    await cleanup();
    expect(api.calls).toEqual([]);
    expect(saveManifest).toHaveBeenCalledTimes(1);
    expect(api.dispose).toHaveBeenCalledTimes(1);
  });

  it('does not delete a menu the fixture only meant to make', async () => {
    const manifest = { ...full(), callerMenu: { name: 'agenda-caller-1', created: false }, guestIds: [], seriesCreated: false };
    const { api, cleanup } = setup(manifest, { [`GET ${menuPath}`]: response(menuPath) });
    await cleanup();
    expect(api.calls).toEqual([]);
  });

  it('goes on after a step fails, names the failure in the manifest, and still saves and lets go', async () => {
    const manifest = full();
    const { api, saveManifest, cleanup } = setup(manifest, {
      [`GET ${menuPath}`]: response(menuPath),
      [`DELETE ${menuPath}`]: response(menuPath, { error: 'locked' }, 423),
      [`GET ${PEOPLE}`]: people(true),
      [`GET ${seriesPath}`]: response(seriesPath, { status: 'active' }),
    });
    const failure = await cleanup().catch(error => error);
    expect(failure).toBeInstanceOf(AggregateError);
    expect(failure.errors).toHaveLength(1);
    expect(manifest.cleanupFailures).toEqual([{ operation: 'caller-menu', message: expect.stringContaining('423') }]);
    // The guest and the series were still archived.
    expect(sent(api, 'POST')).toEqual(['/api/v1/admin/people/guests/guest-1/archive', `${seriesPath}/archive`]);
    expect(saveManifest).toHaveBeenCalledTimes(1);
    expect(api.dispose).toHaveBeenCalledTimes(1);
  });

  it('lets go of its connection even when the manifest cannot be saved', async () => {
    const manifest = { seriesId: 'live-1', seriesCreated: false, guestIds: [], callerMenu: null, cleanupFailures: [] };
    const api = server();
    const cleanup = createFixtureCleanup({
      manifest, headers, seriesPath, saveManifest: async () => { throw Error('disk full'); }, createContext: async () => api,
    });
    await expect(cleanup()).rejects.toThrow('disk full');
    expect(api.dispose).toHaveBeenCalledTimes(1);
  });
});

describe('what the fixture records as it creates', () => {
  let dir;
  const shadow = async () => ({ ok: true, status: 200, json: async () => ({ dataRoot: 'shadow' }) });
  const manifestOnDisk = () => JSON.parse(readFileSync(path.join(dir, 'agenda-fixture-private.json'), 'utf8'));
  const make = async (routes) => {
    const request = server(routes);
    const page = { addInitScript: vi.fn(async () => {}) };
    const fixture = await createAgendaFixture(
      { page, request, fetch: shadow, createCleanupContext: async () => request },
      { outputPath: name => path.join(dir, name) },
    );
    return { fixture, request, page };
  };

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'agenda-fixture-'));
    vi.stubEnv('BASE_URL', 'http://managed');
    vi.stubEnv('AGENDA_TEST_TOKEN', 'fixture-token');
    vi.stubEnv('AGENDA_TEST_HOUSEHOLD', 'home');
    vi.stubEnv('AGENDA_TEST_TIMEZONE', 'UTC');
  });
  afterEach(() => { vi.unstubAllEnvs(); rmSync(dir, { recursive: true, force: true }); });

  it('starts with nothing made, signed in, and an empty manifest on disk', async () => {
    const { fixture, request, page } = await make();
    expect(request.calls).toEqual([]);
    expect(page.addInitScript).toHaveBeenCalledTimes(1);
    expect(manifestOnDisk()).toMatchObject({
      seriesId: fixture.id, seriesCreateAttempted: false, seriesCreated: false, guestIds: [], callerMenu: null, cleanupFailures: [],
    });
  });

  it('needs a household to work in', async () => {
    vi.stubEnv('AGENDA_TEST_HOUSEHOLD', '');
    await expect(make()).rejects.toThrow('AGENDA_TEST_HOUSEHOLD');
  });

  it('marks the series as made only when the server created it, and as attempted either way', async () => {
    const meeting = addDays(localDate({ now: new Date(), timezone: 'UTC' }), 3);
    const made = await make({
      [`POST ${AGENDAS}`]: response(AGENDAS, {}, 201),
    });
    const tablePath = `${made.fixture.seriesPath}/table`;
    made.request.get = async url => (url === tablePath ? response(url, { current: { date: meeting }, columns: [{ date: meeting }] }) : response(url, {}, 404));
    const series = await made.fixture.createSeries();
    expect(series.current).toBe(meeting);
    expect(manifestOnDisk()).toMatchObject({ seriesCreateAttempted: true, seriesCreated: true });

    const refused = await make({ [`POST ${AGENDAS}`]: response(AGENDAS, { error: 'taken' }, 409) });
    await expect(refused.fixture.createSeries()).rejects.toThrow('409');
    expect(manifestOnDisk()).toMatchObject({ seriesId: refused.fixture.id, seriesCreateAttempted: true, seriesCreated: false });
  });

  it('writes a guest into the manifest before asking the server to make them', async () => {
    const { fixture } = await make({
      [`GET ${PEOPLE}`]: response(PEOPLE, { people: [] }, 200, '"people-1"'),
      ['POST /api/v1/admin/people/guests']: response('/api/v1/admin/people/guests', { error: 'no' }, 500),
    });
    await expect(fixture.createGuest('Visitor')).rejects.toThrow('500');
    // The create failed, but cleanup still knows to look for this guest.
    expect(manifestOnDisk().guestIds).toEqual(fixture.manifest.guestIds);
    expect(fixture.manifest.guestIds).toHaveLength(1);
  });

  it('makes a guest against the directory version it read', async () => {
    const { fixture, request } = await make({
      [`GET ${PEOPLE}`]: response(PEOPLE, { people: [] }, 200, '"people-1"'),
      ['POST /api/v1/admin/people/guests']: (url, { data }) => response(url, { person: { kind: 'guest', id: data.id } }, 201),
    });
    const person = await fixture.createGuest('Visitor');
    expect(person).toEqual({ kind: 'guest', id: fixture.manifest.guestIds[0] });
    const create = request.calls.find(call => call.method === 'POST');
    expect(create.options.headers['If-Match']).toBe('"people-1"');
    expect(create.options.data).toMatchObject({ name: 'Visitor', avatar: null });
  });

  it('refuses a caller menu for any list but its own series, before asking the server', async () => {
    const { fixture, request } = await make();
    await expect(fixture.createCallerMenu('agenda:someone-else/current')).rejects.toThrow('its own current series');
    expect(request.calls).toEqual([]);
    expect(fixture.manifest.callerMenu).toBeNull();
  });

  it('refuses a menu name that already exists, without creating, editing or deleting it', async () => {
    const { fixture, request } = await make();
    request.get = async url => { request.calls.push({ method: 'GET', url }); return response(url, { items: [] }); };
    await expect(fixture.createCallerMenu(currentListId(fixture))).rejects.toThrow('already exists');
    expect(sent(request, 'POST').concat(sent(request, 'PUT'), sent(request, 'DELETE'))).toEqual([]);
    // Not the fixture's menu, so cleanup must never look for it.
    expect(fixture.manifest.callerMenu).toBeNull();
  });

  it('owns the menu from the moment the server creates it, so a failed edit is still cleaned up', async () => {
    let exists = false;
    const { fixture, request } = await make({
      [`POST ${MENUS}`]: url => { exists = true; return response(url, {}, 201); },
    });
    const menuPath = () => `${MENUS}/${fixture.manifest.callerMenu.name}`;
    request.get = async url => { request.calls.push({ method: 'GET', url }); return response(url, {}, exists ? 200 : 404); };
    request.put = async url => { request.calls.push({ method: 'PUT', url }); return response(url, { error: 'bad item' }, 422); };
    request.delete = async url => { request.calls.push({ method: 'DELETE', url }); exists = false; return response(url); };

    await expect(fixture.createCallerMenu(currentListId(fixture))).rejects.toThrow('422');
    expect(manifestOnDisk().callerMenu).toMatchObject({ name: fixture.manifest.callerMenu.name, created: true });

    await fixture.cleanup();
    expect(sent(request, 'DELETE')).toEqual([menuPath()]);
    expect(manifestOnDisk().callerMenu.cleanupVerified).toBe(true);
  });

  it('does not own a menu the server refused to create', async () => {
    const { fixture, request } = await make({ [`POST ${MENUS}`]: response(MENUS, { error: 'no' }, 403) });
    await expect(fixture.createCallerMenu(currentListId(fixture))).rejects.toThrow('403');
    expect(manifestOnDisk().callerMenu).toMatchObject({ created: false });
    await fixture.cleanup();
    expect(sent(request, 'DELETE')).toEqual([]);
  });

  it('gives a new menu one item that opens the series\' current list', async () => {
    const { fixture, request } = await make({ [`POST ${MENUS}`]: response(MENUS, {}, 201) });
    const name = await fixture.createCallerMenu(currentListId(fixture));
    const edit = request.calls.find(call => call.method === 'PUT');
    expect(edit.url).toBe(`${MENUS}/${name}`);
    expect(edit.options.data).toEqual({ items: [{ title: 'Open week', list: { contentId: currentListId(fixture) } }] });
  });
});
