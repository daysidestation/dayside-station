// @vitest-environment node
// AI, tracked habits, content items, launches, artwork packs, personal notes and
// scans, and the callers that prove themselves without a signed-in session.
import { observeOutcome } from '../../_lib/api-contract/observeOutcome.mjs';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { createAIRouter } from '#api/v1/routers/ai.mjs';
import { createClientLogRouter } from '#api/v1/routers/clientLog.mjs';
import { createEntropyRouter } from '#api/v1/routers/entropy.mjs';
import { createItemRouter } from '#api/v1/routers/item.mjs';
import { createLaunchRouter } from '#api/v1/routers/launch.mjs';
import { createNotificationsRouter } from '#api/v1/routers/notifications.mjs';
import { createPresentationRouter } from '#api/v1/routers/presentation.mjs';
import { createPrewarmRouter } from '#api/v1/routers/prewarm.mjs';
import { createScanPhoneRouter } from '#api/v1/routers/scanPhone.mjs';
import { AiGatewayService } from '#apps/ai/AiGatewayService.mjs';
import { EntropyService } from '#apps/entropy/services/EntropyService.mjs';
import { PhoneScanIngress } from '#apps/hardware/PhoneScanIngress.mjs';
import { RespondToNotificationAction } from '#apps/notification/usecases/RespondToNotificationAction.mjs';
import { GetPublicPresentationCatalog } from '#apps/presentation/GetPublicPresentationCatalog.mjs';
import { createLocalFileResource } from '#system/http/streamFile.mjs';
import { ItemService } from '../../../__capabilities/content-catalog/server/application/ItemService.mjs';
import { LaunchService } from '../../../__capabilities/device-dispatch/server/application/LaunchService.mjs';
import { WikipediaService } from '#apps/reference/WikipediaService.mjs';
import { createWikipediaRouter } from '#api/v1/routers/wikipedia.mjs';
import { createNotesRouter } from '#api/v1/routers/notes.mjs';
import { createNotes } from '../../../__app_modules/personal/notes/server/composition.mjs';
import { PageUnreadable } from '../../../__app_modules/personal/notes/server/domain/Note.mjs';
import { backendArea, logger, serviceFixture } from './backendContractFixture.mjs';

// Each case walks real files or compiles the contract: on a busy host that can exceed the default limit.
vi.setConfig({ testTimeout: 120_000 });

const send = value => request => request.send(value);

it('gives each AI operation its own grant and calls no provider when refused', async () => {
  const provider = { chat: vi.fn(async () => 'Walk around the park.'), chatStructured: vi.fn(async () => ({ idea: 'walk' })), chatWithImage: vi.fn(async () => 'A path.'),
    transcribe: vi.fn(async () => 'Sample words'), embed: vi.fn(async () => [0.1, 0.2]), resetMetrics: vi.fn(),
    getMetrics: vi.fn(() => ({ uptime: { ms: 1, formatted: '0h 0m 0s' }, totals: { requests: 1, tokens: 2, errors: 0, retries: 0 } })) };
  let service = new AiGatewayService({ openai: provider }, { logger });
  const base = '/api/v1/ai', messages = [{ role: 'user', content: 'Suggest a walk.' }], spies = Object.values(provider);
  const current = new Proxy({}, { get: (_target, name) => service[name].bind(service) });
  const { allowed, guard, complete } = await backendArea({ paths: [base], count: 10, mount: app => app.use(base, createAIRouter({ aiService: current })) });
  await guard('ai.status.read', client => client.get(base), { spies });
  await allowed('member', 'get', base);
  const calls = { chat: ['ai.chat.write', { messages, maxTokens: 10 }], 'chat/json': ['ai.json.write', { messages }], 'chat/vision': ['ai.vision.write', { messages, imageUrl: 'https://images.example/a.png' }],
    transcribe: ['ai.transcribe.write', { audioBase64: 'AAAA' }], embed: ['ai.embed.write', { text: 'Sample words' }] };
  for (const [path, [action, value]] of Object.entries(calls)) {
    await guard(action, client => client.post(`${base}/${path}`).send(value), { spies, without: ['ai.status.read', 'ai.metrics.read', path === 'chat' ? 'ai.json.write' : 'ai.chat.write'] });
    await allowed('member', 'post', `${base}/${path}`, { build: send(value) });
    await allowed('member', 'post', `${base}/${path}`, { build: send({}), status: 400 });
  }
  await guard('ai.metrics.read', client => client.get(base + '/metrics'), { account: 'owner', spies, without: ['ai.status.read', 'ai.metrics.write'] });
  await allowed('owner', 'get', base + '/metrics');
  await guard('ai.metrics.write', client => client.post(base + '/metrics/reset'), { account: 'owner', spies, without: ['ai.metrics.read'] });
  await allowed('owner', 'post', base + '/metrics/reset');
  expect(provider.resetMetrics).toHaveBeenCalledTimes(1);
  service = new AiGatewayService({}, { logger });
  for (const [path, [, value]] of Object.entries(calls)) await allowed('member', 'post', `${base}/${path}`, { build: send(value), status: 503 });
  complete();
});

it('reads the signed-in caller\'s own habit figures', async () => {
  const readLatestObservation = vi.fn(async () => ({ timestamp: 1767225600, date: '2026-01-01', data: null }));
  const names = { journal: { name: 'Journal', icon: 'journal.svg' } };
  const sources = vi.fn(() => names);
  const base = '/api/v1/entropy', resolve = vi.fn(() => 'other');
  const { allowed, guard, complete } = await backendArea({ paths: [base], count: 6, mount: app => app.use(base, createEntropyRouter({ logger, principalResolver: { resolve },
    entropyService: new EntropyService({ entropyReader: { readLatestObservation }, configProjection: { sources }, logger }) })) });
  await guard('entropy.read', client => client.get(base + '/status'), { spies: [readLatestObservation, sources] });
  await guard('entropy.read', client => client.get(base), { spies: [readLatestObservation, sources] });
  expect((await allowed('member', 'get', base)).body.username).toBe('member');
  await allowed('member', 'get', base + '/{source}', { at: base + '/journal' });
  await allowed('member', 'get', base + '/{source}', { at: base + '/unknown', status: 404 });
  const reads = sources.mock.calls.length;
  for (const configured of [false, true]) {
    if (configured) names.status = { name: 'Status' };
    const status = await allowed('member', 'get', base + '/status');
    expect(status.body.message).toBe('Entropy router is operational');
  }
  expect(sources).toHaveBeenCalledTimes(reads);
  expect(new Set(sources.mock.calls.map(([user]) => user))).toEqual(new Set(['member']));
  expect(resolve).not.toHaveBeenCalled();
  sources.mockImplementation(() => { throw new Error('unreadable'); });
  await allowed('member', 'get', base, { status: 500 });
  complete();
});

it('separates looking up content from recording a choice', async () => {
  const leaf = { id: 'sample:1', title: 'Garden tour', itemType: 'leaf', metadata: {} }, list = { id: 'sample:2', title: 'Tours', itemType: 'container', metadata: {} };
  const contentCatalog = { getItem: vi.fn(async () => leaf), resolveSource: vi.fn(source => source === 'unknown' ? null : { source }), findItem: vi.fn(async (_source, id) => id.endsWith(':9') ? { item: null, presence: 'missing' }
    : id.endsWith(':8') ? { item: null, presence: 'unknown' } : { item: id.endsWith(':2') || id === 'sample:' ? list : leaf }),
  getList: vi.fn(async () => [leaf]), resolvePlayables: vi.fn(async (_source, id) => id.endsWith(':1') ? null : [leaf]), getContainerInfo: vi.fn(async () => null) };
  const memory = {};
  const record = vi.fn((id, at) => { memory[id] = at; return memory; });
  const itemService = new ItemService({ contentCatalog, menuMemory: { getAll: () => memory, record }, random: Math.random, clock: () => 1767225600000, logger });
  const base = '/api/v1/item', one = base + '/{source}/{splat}';
  const { allowed, guard, complete } = await backendArea({ paths: [base], count: 3, mount: app => app.use(base, createItemRouter({ itemService, logger })) });
  const spies = [...Object.values(contentCatalog), record];
  await guard('item.read', client => client.get(base + '/sample/1'), { spies, without: ['item.write'] });
  await allowed('member', 'get', one, { at: base + '/sample/1' });
  expect((await allowed('member', 'get', one, { at: base + '/sample/2/playable' })).body.items).toHaveLength(1);
  await allowed('member', 'get', base + '/{source}', { at: base + '/sample' });
  await allowed('member', 'get', one, { at: base + '/unknown/1', status: 404 });
  await allowed('member', 'get', one, { at: base + '/sample/9', status: 404 });
  await allowed('member', 'get', one, { at: base + '/sample/8', status: 503 });
  await allowed('member', 'get', one, { at: base + '/sample/1/playable', status: 400 });
  await guard('item.write', client => client.post(base + '/menu-log').send({ assetId: 'sample:1' }), { spies: [record], without: ['item.read'] });
  await allowed('member', 'post', base + '/menu-log', { build: send({ assetId: 'sample:1' }) });
  await allowed('member', 'post', base + '/menu-log', { build: send({}), status: 400 });
  complete();
});

it('starts nothing on a screen without the launch grant', async () => {
  const games = { 'sample:1': { title: 'Sample game', launchIntent: { target: 'com.example.game/.Main', params: { ROM: '/games/sample.bin' } } }, 'sample:2': { title: 'Film' } };
  const contentCatalog = { resolve: id => id, getItem: vi.fn(async id => games[id] ?? null) };
  const deviceLauncher = { canLaunch: vi.fn(async id => id === 'den-screen'), launch: vi.fn(async () => {}) };
  const prepareLaunch = vi.fn(async () => {});
  let allowedNow = true, schedule = null;
  const service = (rest = {}) => new LaunchService({ contentCatalog, deviceLauncher, prepareLaunch, logger, loadSchedule: () => schedule, launchGate: async () => ({ allowed: allowedNow, reasons: ['no_play_time'] }), ...rest });
  const supervised = service({ supervision: { authorize: async () => {} } });
  let current = service();
  const launchService = { launch: input => current.launch(input), resolveIntent: (...input) => current.resolveIntent(...input) };
  const base = '/api/v1/launch', one = base + '/intent/{splat}', at = base + '/intent/sample:1', start = { contentId: 'sample:1', targetDeviceId: 'den-screen' };
  const { allowed, guard, complete } = await backendArea({ paths: [base], count: 3, mount: app => app.use(base, createLaunchRouter({ launchService, logger })) });
  const spies = [contentCatalog.getItem, deviceLauncher.launch, prepareLaunch];
  await guard('launch.read', client => client.get(at), { spies, without: ['launch.write'] });
  await allowed('member', 'get', one, { at, build: request => request.query({ device: 'den-screen' }), head: false });
  // Handing over an intent prepares the screen, although the request is a GET.
  expect(prepareLaunch).toHaveBeenCalledTimes(1);
  expect(deviceLauncher.launch).not.toHaveBeenCalled();
  await allowed('member', 'get', one, { at, build: request => request.query({ device: 'den-screen' }) });
  await allowed('member', 'get', one, { at, build: request => request.query({ device: 'den-screen', order: 'ended' }) });
  await allowed('member', 'get', one, { at }); // a page from before it named its screen
  const usual = current;
  current = supervised;
  await allowed('member', 'get', one, { at, status: 400 }); // no screen named
  current = usual;
  await allowed('member', 'get', one, { at: base + '/intent/sample:9', status: 404 });
  await allowed('member', 'get', base + '/intent', { status: 400 });
  await guard('launch.write', client => client.post(base).send(start), { spies, without: ['launch.read'] });
  await allowed('member', 'post', base, { build: send(start) });
  expect(deviceLauncher.launch).toHaveBeenCalledTimes(1);
  await allowed('member', 'post', base, { build: send({}), status: 400 });
  await allowed('member', 'post', base, { build: send({ ...start, contentId: 'sample:2' }), status: 400 });
  await allowed('member', 'post', base, { build: send({ ...start, contentId: 'sample:9' }), status: 404 });
  allowedNow = false;
  await allowed('member', 'post', base, { build: send(start), status: 409 });
  await allowed('member', 'get', one, { at, build: request => request.query({ device: 'den-screen' }), status: 409 });
  allowedNow = true;
  schedule = {}; // no window on any day
  await allowed('member', 'post', base, { build: send(start), status: 409 });
  await allowed('member', 'get', one, { at, build: request => request.query({ device: 'den-screen' }), status: 409 });
  current = service({ loadSchedule: () => { throw new Error('unreadable'); } });
  await allowed('member', 'post', base, { build: send(start), status: 409 });
  await allowed('member', 'get', one, { at, status: 409 });
  current = usual;
  schedule = null;
  deviceLauncher.launch.mockRejectedValue(new Error('no answer'));
  await allowed('member', 'post', base, { build: send(start), status: 500 });
  contentCatalog.getItem.mockRejectedValue(new Error('unreadable'));
  await allowed('member', 'get', one, { at, status: 500 });
  complete(['get ' + base + '/intent', 'head ' + base + '/intent']); // a request without content is always refused
});

it('publishes approved artwork without file locations', async ({ onTestFinished }) => {
  const root = mkdtempSync(join(tmpdir(), 'dayside-artwork-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, 'tree.png'), 'picture');
  const pack = { schema_version: 2, pack: { id: 'sample-pack' }, assets: { tree: { status: 'approved', source: 'secret/tree.png', source_sha256: 'a' }, draft: { status: 'draft' } } };
  const own = value => vi.fn((id, name) => id === 'broken' ? (() => { throw new Error('invalid'); })() : id === 'sample-pack' && (name === undefined || ['garden', 'tree'].includes(name)) ? value : null);
  const catalog = { get: own(pack), listScenes: own({ pack_id: 'sample-pack', scenes: [{ id: 'garden', theme: 'default', manifest: 'scenes/garden.yml' }] }), getScene: own({ id: 'garden' }),
    getAsset: own({ sourceSha256: 'a', resource: createLocalFileResource(join(root, 'tree.png'), { mimeType: 'image/png' }) }) };
  const base = '/api/v1/presentation', route = base + '/catalogs/{packId}', at = base + '/catalogs/sample-pack';
  const { allowed, guard, complete } = await backendArea({ paths: [base], count: 8, mount: app => app.use(base, createPresentationRouter({ catalog, getPublicCatalog: new GetPublicPresentationCatalog({ catalog }), logger })) });
  await guard('presentation.read', client => client.get(at), { spies: Object.values(catalog) });
  const { text } = await allowed('member', 'get', route, { at });
  expect(text).not.toMatch(/secret|draft/);
  for (const [suffix, path, missing] of [['', '', ''], ['/scenes', '/scenes', '/scenes'], ['/scenes/{sceneId}', '/scenes/garden', '/scenes/none'], ['/assets/{assetId}/image', '/assets/tree/image', '/assets/none/image']]) {
    await allowed('member', 'get', route + suffix, { at: at + path });
    await allowed('member', 'get', route + suffix, { at: base + '/catalogs/unknown' + missing, status: 404 });
    await allowed('member', 'get', route + suffix, { at: base + '/catalogs/broken' + path, status: 500 });
  }
  const image = { at: at + '/assets/tree/image' };
  await allowed('member', 'get', route + '/assets/{assetId}/image', { ...image, build: request => request.set('If-None-Match', '"a"'), status: 304 });
  await allowed('member', 'get', route + '/assets/{assetId}/image', { ...image, build: request => request.set('Range', 'bytes=0-1'), status: 206 });
  complete();
});

it('opens notes only to the person they belong to', async () => {
  const id = '0'.repeat(31) + '1', parent_id = '0'.repeat(31) + '2', note = { id, parent_id, title: 'Sample note', body: 'Text' };
  const picture = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jp9sAAAAASUVORK5CYII=', 'base64');
  let failure = null;
  const signedOut = '{"error":"Sign in to open Notes"}';
  const fetch = vi.fn(async (url, { method }) => {
    if (failure) return { ok: false, status: failure };
    if (url.pathname.includes('/resources')) return { ok: true, json: async () => ({ id }), arrayBuffer: async () => picture };
    const list = /\/(notes|search|folders)$/.test(url.pathname) && method === 'GET';
    return { ok: true, json: async () => list ? { items: [url.pathname.endsWith('folders') ? { id: parent_id, parent_id: '', title: 'Garden' } : note], has_more: false } : note };
  });
  const notes = createNotes({
    dataService: { user: { readStrict: () => null } }, fetch, env: {},
    openPage: async url => { if (url.includes('gone')) throw new PageUnreadable(); return { html: '<p>Bees</p>' }; },
    getHouseholdAuth: () => ({ data_api_url: 'http://notes.example', data_api_token: 'sample', owner: 'member' }),
  });
  const base = '/api/v1/notes', one = base + '/{id}', at = `${base}/${id}`, value = { title: 'Sample note', body: 'Text', notebookId: parent_id };
  const { allowed, guard, complete, grant } = await backendArea({ paths: [base], count: 16, mount: app => app.use(base, createNotesRouter({ notesFor: notes.notesFor })) });
  await guard('notes.history', client => client.get(at), { spies: [fetch], without: ['notes.write'], signedOut });
  await allowed('member', 'get', base);
  await allowed('member', 'get', base, { build: request => request.query({ q: 'garden' }) });
  await allowed('member', 'get', base, { build: request => request.query('q=a&q=b'), status: 400 });
  await allowed('member', 'get', base + '/notebooks');
  await allowed('member', 'get', one, { at });
  await allowed('member', 'get', one, { at: base + '/not%20an%20id', status: 400 });
  await guard('notes.write', client => client.delete(at), { spies: [fetch], without: ['notes.history'], signedOut });
  await allowed('member', 'post', base, { build: send(value), status: 201 });
  await allowed('member', 'post', base, { build: send({}), status: 400 });
  await allowed('member', 'put', one, { at, build: send(value) });
  await allowed('member', 'post', base + '/notebooks', { build: send({ title: 'New' }), status: 201 });
  await allowed('member', 'post', base + '/notebooks', { build: send({ title: 'Garden' }) });
  await allowed('member', 'post', base + '/notebooks', { build: send({}), status: 400 });
  await allowed('member', 'post', base + '/page', { build: send({ url: 'file:///etc/passwd' }), status: 400 });
  await allowed('member', 'post', base + '/page', { build: send({ url: 'https://example.org/bees' }) });
  await allowed('member', 'post', base + '/page', { build: send({ url: 'https://example.org/gone' }), status: 422 });
  const shown = base + '/pictures/{id}', shownAt = `${base}/pictures/${id}`;
  const upload = send({ id, data: picture.toString('base64') });
  async function pictures(call, account, scenario, status) {
    const saved = await call(account, 'post', base + '/pictures', { build: upload, status: status ?? 201 });
    observeOutcome('notes.picture.create.post', scenario, saved);
    const read = await call(account, 'get', shown, { at: shownAt, head: false, status: status ?? 200 });
    observeOutcome('notes.picture.get', scenario, read);
    const headers = await call(account, 'head', shown, { at: shownAt, status: status ?? 200 });
    observeOutcome('notes.picture.head', scenario, headers);
    expect(headers.text).toBeUndefined();
    const named = await call(account, 'post', base + '/pictures/title', { build: upload, status: status ?? 200 });
    observeOutcome('notes.picture.title.post', scenario, named);
    const tidied = await call(account, 'post', base + '/tidy', { build: send({ text: 'Two eggs' }), status: status ?? 200 });
    observeOutcome('notes.tidy.post', scenario, tidied);
    if (scenario === 'positive') {
      expect(saved.body).toEqual({ id, type: 'image/png' });
      expect(read.body).toEqual(picture);
      expect(headers.type).toBe('image/png');
      expect(named.body).toEqual({ title: null });
      expect(tidied.body).toEqual({ title: null, body: null });
    }
  }
  fetch.mockClear();
  await pictures(allowed, null, 'invalid-context', 401);
  expect(fetch).not.toHaveBeenCalled();
  await pictures(allowed, 'member', 'positive');
  await allowed('member', 'post', base + '/pictures', { build: send({ id: 'no', data: picture.toString('base64') }), status: 400 });
  await allowed('member', 'post', base + '/pictures', { build: send({ id, data: 'PHN2Zy8+' }), status: 415 });
  await allowed('member', 'post', base + '/tidy', { build: send({ text: ' ' }), status: 400 });
  await allowed('member', 'post', base + '/tidy', { build: send({ text: 'Two eggs', only: 'title' }) });
  await allowed('member', 'post', base + '/tidy', { build: send({ text: 'Two eggs', only: 'body' }), status: 400 });
  await allowed('member', 'post', base + '/pictures/title', { build: send({ data: 'PHN2Zy8+' }), status: 415 });
  await allowed('member', 'get', shown, { at: base + '/pictures/no', status: 400 });
  await allowed('member', 'delete', one, { at });
  // Another person's grant covers their own notes, never this account's.
  for (const action of ['notes.history', 'notes.write']) grant(action, 'other');
  fetch.mockClear();
  await allowed('other', 'get', one, { at, status: 403 });
  await allowed('other', 'delete', one, { at, status: 403 });
  await pictures(allowed, 'other', 'denied', 403);
  expect(fetch).not.toHaveBeenCalled();
  for (const status of [404, 502]) {
    failure = status;
    await allowed('member', 'get', one, { at, status });
    await allowed('member', 'put', one, { at, build: send(value), status });
  }
  complete();
  const unset = await backendArea({ paths: [base], count: 16, mount: app => app.use(base, createNotesRouter({ notesFor: createNotes({ dataService: { user: { readStrict: () => null } }, env: {}, getHouseholdAuth: () => ({}) }).notesFor })) });
  unset.grant('notes.history');
  unset.grant('notes.write');
  await pictures(unset.allowed, 'member', 'unavailable', 503);
  await unset.allowed('member', 'get', base, { status: 503 });
});

it('accepts a phone scan only from the person who owns the scanner', async () => {
  const publishScan = vi.fn();
  const devices = vi.fn(() => ({ 'sample-scanner': { type: 'barcode-scanner', transport: 'phone', owner: 'member', routes: ['content', 'nutribot'] } }));
  const base = '/api/v1/scan/phone', scan = { code: 'sample:1', scanId: 'scan-1' }, signedOut = '{"ok":false,"code":"AUTH_REQUIRED","error":"Sign in to scan"}';
  const { allowed, guard, complete, grant } = await backendArea({ paths: [base], count: 3,
    mount: app => app.use(base, createScanPhoneRouter({ phoneScanIngress: new PhoneScanIngress({ devices, publisher: { publishScan }, logger }), householdId: 'home' })) });
  await guard('scan.history', client => client.get(base), { spies: [devices, publishScan], without: ['scan.write'], signedOut });
  await allowed('member', 'get', base);
  await guard('scan.write', client => client.post(base).send(scan), { spies: [devices, publishScan], without: ['scan.history'], signedOut });
  await allowed('member', 'post', base, { build: send(scan), status: 202 });
  expect(publishScan).toHaveBeenCalledExactlyOnceWith({ device: 'sample-scanner', route: 'content', code: 'sample:1', eventId: 'scan-1' });
  await allowed('member', 'post', base, { build: send({ code: '' }), status: 400 });
  await allowed('member', 'post', base, { build: send({ ...scan, route: 'other' }), status: 403 });
  for (const action of ['scan.history', 'scan.write']) grant(action, 'other');
  await allowed('other', 'get', base, { status: 403 });
  await allowed('other', 'post', base, { build: send(scan), status: 403 });
  expect(publishScan).toHaveBeenCalledTimes(1);
  complete();
});

it('takes app logs only from a service whose current credential covers the household log', async () => {
  const ingest = vi.fn();
  const base = '/api/v1/client-log', batch = { source: 'android', events: [{ event: 'app.started' }, null] };
  const actor = { kind: 'service', id: 'sample-app' }, grant = { id: 'log', action: 'client-log.write', scope: 'resource', resource: { type: 'log-sink', id: 'home' }, effect: 'allow', grantee: actor };
  const policy = { grants: [] };
  let principal, session;
  const verifyWorkload = vi.fn(async () => principal);
  const { allowed, complete, as } = await backendArea({ paths: [base], count: 1, fixture: serviceFixture(policy), mount(app) {
    app.use((req, _res, next) => { if (principal !== undefined) req.verifyWorkload = verifyWorkload; if (session) req.authIdentity = { session }; next(); });
    app.use(base, createClientLogRouter({ ingest, logger }));
  } });
  const refused = (status, value = batch) => as().post(base).send(value).expect(status, status === 401 ? 'Unauthorized' : 'Forbidden');
  await refused(401);
  principal = null; // revoked or unknown credential
  await refused(403);
  const credential = grants => ({ ...actor, householdId: 'home', credentialId: 'sample', version: 1, grants });
  policy.grants = [grant];
  principal = credential([{ ...grant, action: 'homebot.read' }]);
  await refused(403);
  // The credential alone is not enough: the household policy must still grant it.
  principal = credential([grant]);
  policy.grants = [];
  await refused(403);
  policy.grants = [grant];
  await refused(403, { ...batch, householdId: 'other' });
  session = { id: 'session' }; // a signed-in person cannot borrow a service credential
  await refused(403);
  session = null;
  expect(ingest).not.toHaveBeenCalled();
  expect((await allowed(null, 'post', base, { build: send(batch), status: 202 })).body).toEqual({ accepted: 1, dropped: 1 });
  expect(verifyWorkload).toHaveBeenCalledWith('client-log.write', expect.objectContaining({ type: 'log-sink', id: 'home' }));
  await allowed(null, 'post', base, { build: send({}), status: 400 });
  await allowed(null, 'post', base, { build: send({ events: Array(201).fill({ event: 'x' }) }), status: 413 });
  ingest.mockImplementation(() => { throw new Error('full'); });
  await allowed(null, 'post', base, { build: send(batch), status: 500 });
  complete();
});

it('lets the device proof decide whether a notification button runs', async () => {
  let result = { ok: true };
  const handle = vi.fn(async () => { if (result instanceof Error) throw result; return result; });
  const allowPress = vi.fn(async ({ proof }) => proof ? { ok: true, actor: 'sample' } : { ok: false, code: 'PROOF_REQUIRED' });
  const base = '/api/v1/notifications', route = base + '/actions', press = { notificationId: 'sample-1', actionId: 'sample:done', deviceId: 'sample-phone', proof: { signature: 'sample' } };
  let ingress = false;
  const { allowed, complete, as, grant } = await backendArea({ paths: [base], count: 1, json: false, mount(app) {
    app.use((req, _res, next) => { if (ingress) req.verifyWorkload = async () => null; next(); });
    app.use(base, createNotificationsRouter({ logger, respondToNotificationAction: new RespondToNotificationAction({ deviceAuth: { allowPress }, logger,
      handlers: [{ matches: id => id.startsWith('sample:'), handle }] }) }));
  } });
  grant('notifications.write', 'member');
  const refusedBefore = async account => {
    const response = await as(account).post(route).send(press);
    expect([account, response.status]).toEqual([account, 403]);
  };
  await refusedBefore(null);
  ingress = true;
  await refusedBefore('member');
  expect(allowPress).not.toHaveBeenCalled();
  await allowed(null, 'post', route, { build: send({ ...press, proof: null }), status: 401 });
  await allowed(null, 'post', route, { build: send({ ...press, extra: true }), status: 400 });
  await allowed(null, 'post', route, { build: send({ ...press, actionId: 'unknown:done' }), status: 404 });
  expect(handle).not.toHaveBeenCalled();
  await allowed(null, 'post', route, { build: send(press) });
  result = { ok: false, code: 'ACTION_REFUSED' };
  await allowed(null, 'post', route, { build: send(press), status: 409 });
  result = new Error('failed');
  await allowed(null, 'post', route, { build: send(press), status: 502 });
  complete();
});

it('redeems a prepared video code once and never through HEAD', async () => {
  const codes = new Map([['sample-code', '/api/v1/proxy/plex/stream/1']]);
  const redeem = vi.fn(code => { const url = codes.get(code) ?? null; codes.delete(code); return url; });
  const base = '/api/v1/prewarm', route = base + '/{token}', at = base + '/sample-code';
  let household = 'home', screen;
  // HEAD is declared as a fixed refusal; it has no permission binding to compare here.
  const { allowed, complete, as } = await backendArea({ paths: [base], except: operation => operation.startsWith('HEAD '), count: 1, mount(app) {
    app.use((req, _res, next) => { req.householdId = household; if (screen) req.screen = screen; next(); });
    app.use(base, createPrewarmRouter({ prewarmService: { redeem } }));
  } });
  await as(null).head(at).expect(405);
  household = 'other';
  await as(null).get(at).expect(403);
  household = 'home';
  screen = { id: 'den-screen' };
  await as(null).get(at).expect(403);
  screen = undefined;
  expect(redeem).not.toHaveBeenCalled();
  // The code is the only proof: no session, service credential or grant is consulted.
  await allowed(null, 'get', route, { at });
  await allowed(null, 'get', route, { at, status: 404 });
  complete();
});

it('opens the household encyclopedia with one read permission', async () => {
  const article = { title: 'Kelp', text: 'Kelp is a large brown alga.' };
  const encyclopedia = { search: vi.fn(async () => [{ title: 'Kelp', snippet: '', path: 'Kelp' }]), getArticle: vi.fn(async title => title === 'Kelp' ? article : null),
    random: vi.fn(async () => article), health: vi.fn(async () => ({ status: 'ok', book_id: 'sample' })) };
  const base = '/api/v1/wikipedia', q = request => request.query({ q: 'kelp' });
  const { allowed, guard, complete } = await backendArea({ paths: [base], count: 8,
    mount: app => app.use(base, createWikipediaRouter({ wikipediaService: new WikipediaService({ encyclopedia }), logger })) });
  await guard('wikipedia.read', client => q(client.get(base + '/search')), { spies: Object.values(encyclopedia) });
  await allowed('member', 'get', base + '/search', { build: q });
  await allowed('member', 'get', base + '/search', { status: 400 });
  await allowed('member', 'get', base + '/article/{title}', { at: base + '/article/Kelp' });
  await allowed('member', 'get', base + '/article/{title}', { at: base + '/article/Missing', status: 404 });
  await allowed('member', 'get', base + '/random');
  await allowed('member', 'get', base + '/health');
  encyclopedia.random.mockRejectedValue(new Error('service unreachable'));
  await allowed('member', 'get', base + '/random', { status: 502 });
  complete();
});
