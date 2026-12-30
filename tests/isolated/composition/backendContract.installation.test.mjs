// @vitest-environment node
// Scheduler, configuration files, admin apps, images, integrations, notification
// settings, harvest, sync, feedback inbox, developer proxy, reload and status.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AdminImageFileStore } from '#adapters/admin/AdminImageFileStore.mjs';
import { YamlAdminConfigStore } from '#adapters/persistence/yaml/YamlAdminConfigStore.mjs';
import { YamlNotificationLedgerStore } from '#adapters/persistence/yaml/YamlNotificationLedgerStore.mjs';
import { createDevProxy } from '#api/v1/middleware/createDevProxy.mjs';
import { createAdminAppsRouter } from '#api/v1/routers/admin/apps.mjs';
import { createAdminConfigRouter } from '#api/v1/routers/admin/config.mjs';
import { createAdminImagesRouter } from '#api/v1/routers/admin/images.mjs';
import { SetupProblem } from '../../../shared/contracts/setupProblems.mjs';
import { ServiceConnections } from '../../../__backend/src/3_applications/setup/ServiceConnections.mjs';
import { createAdminIntegrationsRouter } from '#api/v1/routers/admin/integrations.mjs';
import { createAdminNotificationsRouter } from '#api/v1/routers/admin/notifications.mjs';
import { createAdminSchedulerRouter } from '#api/v1/routers/admin/scheduler.mjs';
import { createApiRouter } from '#api/v1/routers/api.mjs';
import { createConfigRouter } from '#api/v1/routers/config.mjs';
import { createFeedbackRouter } from '#api/v1/routers/feedback.mjs';
import { createHarvestRouter } from '#api/v1/routers/harvest.mjs';
import { createSchedulingRouter } from '#api/v1/routers/scheduling.mjs';
import { createSyncRouter } from '#api/v1/routers/sync.mjs';
import { AdminImageService } from '#apps/admin/AdminImageService.mjs';
import { AdminNotificationOperations } from '#apps/admin/AdminNotificationOperations.mjs';
import { getDispatcher, initializeLogging, resetLogging } from '#system/logging/dispatcher.mjs';
import { createLocalFileResource } from '#system/http/streamFile.mjs';
import { Job } from '#domains/scheduling/entities/Job.mjs';
import { JobState } from '#domains/scheduling/entities/JobState.mjs';
import { NotificationConfigService } from '#apps/notification/NotificationConfigService.mjs';
import { AppsConfigService } from '#apps/admin/AppsConfigService.mjs';
import { IntegrationsQueryService } from '#apps/admin/IntegrationsQueryService.mjs';
import { SchedulerAdminService } from '#apps/admin/SchedulerAdminService.mjs';
import { YamlConfigFileService } from '#apps/admin/YamlConfigFileService.mjs';
import { FeedbackService } from '#apps/common/feedback/FeedbackService.mjs';
import { ConfigQueryService } from '#apps/config/ConfigQueryService.mjs';
import { HarvesterService } from '#apps/harvester/HarvesterService.mjs';
import { SchedulerOrchestrator } from '#apps/scheduling/SchedulerOrchestrator.mjs';
import { SyncService } from '../../../__capabilities/content-catalog/server/application/services/SyncService.mjs';
import { backendArea, logger } from './backendContractFixture.mjs';

// Each case walks real files or compiles the contract: on a busy host that can exceed the default limit.
vi.setConfig({ testTimeout: 120_000 });

let root;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'dayside-backend-contract-')); });
afterEach(() => rmSync(root, { recursive: true, force: true }));
const send = value => request => request.send(value);

it('separates reading the scheduler from changing or running jobs', async () => {
  const jobs = [new Job({ id: 'sample-job', name: 'Sample job', module: 'sample', schedule: '0 8 * * *', bucket: 'cronDaily' })];
  const states = new Map([['sample-job', new JobState({ jobId: 'sample-job' })]]);
  const execute = vi.fn(async () => {});
  const orchestrator = new SchedulerOrchestrator({ schedulerService: { computeNextRun: (_job, now) => new Date(+now + 60000) }, newExecutionId: () => 'run-1',
    timestampCodec: { format: date => date.toISOString() }, scheduler: { withDeadline: work => work }, logger,
    jobStore: { loadJobs: async () => jobs, getJob: async id => jobs.find(job => job.id === id) ?? null },
    stateStore: { loadStates: async () => states, saveState: async () => {} }, applicationExecutor: { canHandle: () => true, execute } });
  let stored = [{ id: 'sample-job', name: 'Sample job', module: 'sample', schedule: '0 8 * * *' }];
  const configStore = { readScheduledJobs: vi.fn(() => structuredClone(stored)), writeScheduledJobs: vi.fn(next => { stored = next; }),
    readSchedulerRuntime: () => ({ 'sample-job': { last_run: '2026-01-01 08:00:00', status: 'success', duration_ms: 5 } }) };
  const service = new SchedulerAdminService({ configStore, schedulerOrchestrator: orchestrator, logger });
  const run = '/api/v1/scheduling', admin = '/api/v1/admin/scheduler', one = admin + '/jobs/{id}', at = admin + '/jobs/sample-job';
  const { allowed, guard, complete } = await backendArea({ paths: [run, admin], count: 23, mount(app) {
    app.use(run, createSchedulingRouter({ schedulerOrchestrator: orchestrator, logger }));
    app.use(admin, createAdminSchedulerRouter({ schedulerAdminService: service, logger }));
  } });
  const spies = [execute, configStore.writeScheduledJobs, configStore.readScheduledJobs];
  await guard('installation.scheduler.read', client => client.get(admin + '/jobs'), { account: 'owner', spies, without: ['installation.scheduler.write'] });
  for (const name of ['status', 'jobs', 'running']) await allowed('owner', 'get', `${run}/${name}`);
  await allowed('owner', 'get', admin + '/jobs');
  await allowed('owner', 'get', one, { at });
  await allowed('owner', 'get', one, { at: admin + '/jobs/unknown', status: 404 });
  const write = { account: 'owner', spies, without: ['installation.scheduler.read'] };
  await guard('installation.scheduler.write', client => client.delete(at), write);
  await guard('installation.scheduler.write', client => client.post(run + '/run/sample-job'), write);
  // A read-style address that starts jobs is refused the same way, with GET and with HEAD.
  await guard('installation.scheduler.write', client => client.get(run + '/cronDaily'), write);
  const fresh = { id: 'second-job', name: 'Second job', schedule: '0 9 * * *' };
  await allowed('owner', 'post', admin + '/jobs', { build: send(fresh), status: 201 });
  await allowed('owner', 'post', admin + '/jobs', { build: send(fresh), status: 409 });
  await allowed('owner', 'post', admin + '/jobs', { build: send({ id: 'a b' }), status: 400 });
  await allowed('owner', 'put', one, { at, build: send({ schedule: '0 10 * * *' }) });
  expect(stored[0].schedule).toBe('0 10 * * *');
  await allowed('owner', 'post', one + '/run', { at: at + '/run', status: 202 });
  await allowed('owner', 'post', run + '/run/{jobId}', { at: run + '/run/sample-job' });
  await allowed('owner', 'post', run + '/run/{jobId}', { at: run + '/run/unknown', status: 404 });
  await allowed('owner', 'delete', one, { at: admin + '/jobs/second-job' });
  for (const [method, suffix] of [['put', ''], ['delete', ''], ['post', '/run']]) {
    await allowed('owner', method, one + suffix, { at: admin + '/jobs/unknown' + suffix, build: send({}), status: 404 });
  }
  execute.mockClear();
  for (const name of ['cron10Mins', 'cronHourly', 'cronDaily', 'cronWeekly']) await allowed('owner', 'get', `${run}/${name}`);
  // The daily bucket holds the job: GET started it once and HEAD started it again.
  await vi.waitFor(() => expect(execute).toHaveBeenCalledTimes(2));
  service.schedulerOrchestrator = null;
  await allowed('owner', 'post', one + '/run', { at: at + '/run', status: 501 });
  configStore.readScheduledJobs.mockImplementation(() => { throw new Error('unreadable'); });
  await allowed('owner', 'get', admin + '/jobs', { status: 500 });
  complete();
});

function dataTree() {
  const file = (path, text) => { mkdirSync(join(root, path, '..'), { recursive: true }); writeFileSync(join(root, path), text); };
  file('system/config/sample.yml', 'enabled: true\n');
  file('system/config/auth.yml', 'sample: masked\n');
  file('system/config/services.yml', 'plex:\n  docker: http://media.example:32400\n');
  file('household/integrations.yml', 'media:\n  - provider: plex\nmessaging:\n  sample:\n    - platform: telegram\n');
  const store = new YamlAdminConfigStore({ dataRoot: root, configService: { getHouseholdAuth: id => id === 'plex' ? {} : null, getSystemAuthService: () => null } });
  return { store, file, read: path => readFileSync(join(root, path), 'utf8') };
}

it('shows and replaces configuration files only for an installation owner', async () => {
  const { store, read } = dataTree();
  const base = '/api/v1/config', files = '/api/v1/admin/config/files', one = files + '/{splat}', at = files + '/system/config/sample.yml';
  const prefixes = vi.fn(() => ({ legacy: { hymn: 'singalong:hymn' } }));
  const { allowed, guard, complete, ...area } = await backendArea({ paths: [base, files], count: 11, mount(app) {
    app.use(base, createConfigRouter({ logger, configQueryService: new ConfigQueryService({ loadContentPrefixes: prefixes, loadPlayerConfig: () => ({ on_deck: { preempt_seconds: 5 } }), logger }) }));
    app.use('/api/v1/admin/config', createAdminConfigRouter({ yamlConfigFileService: new YamlConfigFileService({ configStore: store, logger }), logger }));
  } });
  const list = vi.spyOn(store, 'listEditableDocuments'), write = vi.spyOn(store, 'writeEditableDocument');
  await guard('installation.config.read', client => client.get(files), { account: 'owner', spies: [list, write, prefixes], without: ['installation.config.write'] });
  const listed = await allowed('owner', 'get', files);
  expect(listed.body.files.find(row => row.name === 'auth.yml').masked).toBe(true);
  for (const name of ['content-prefixes', 'player', 'status']) await allowed('owner', 'get', `${base}/${name}`);
  const { revision } = (await allowed('owner', 'get', one, { at })).body;
  await allowed('owner', 'get', one, { at: files + '/system/config/absent.yml', status: 404 });
  const masked = await area.as('owner').get(files + '/system/config/auth.yml').expect(403);
  expect(masked.text).not.toContain('sample: masked');
  await guard('installation.config.write', client => client.put(at).send({ expectedRevision: revision, raw: 'enabled: false\n' }), { account: 'owner', spies: [write], without: ['installation.config.read'] });
  expect(read('system/config/sample.yml')).toBe('enabled: true\n');
  await allowed('owner', 'put', one, { at, build: send({ expectedRevision: revision, raw: 'enabled: false\n' }) });
  expect(read('system/config/sample.yml')).toBe('enabled: false\n');
  await allowed('owner', 'put', one, { at, build: send({ expectedRevision: revision, raw: 'enabled: true\n' }), status: 409 });
  await allowed('owner', 'put', one, { at, build: send({ raw: 'enabled: true\n' }), status: 400 });
  await allowed('owner', 'put', one, { at: files + '/system/config/auth.yml', build: send({ expectedRevision: null, raw: 'x: 1\n' }), status: 403 });
  await allowed('owner', 'put', files, { build: send({}), status: 400 });
  expect(read('system/config/auth.yml')).toBe('sample: masked\n');
  complete(['put ' + files]); // the empty path is always refused
});

it('lets only an administrator read app settings and images, and change them with a second grant', async () => {
  const { store, file, read } = dataTree();
  const { configPath } = store.listManagedAppConfigs().find(row => row.appId === 'fitness');
  file(configPath, 'enabled: true\n');
  const media = new AdminImageFileStore({ mediaPath: root });
  const download = vi.fn(async url => url.endsWith('missing') ? { ok: false, status: 404 } : { ok: true, status: 200, contentType: 'image/png', buffer: Buffer.alloc(url.endsWith('big') ? 5 * 1024 * 1024 + 1 : 3) });
  const imageService = new AdminImageService({ store: media, source: { download }, createId: () => 'sample', logger });
  const apps = '/api/v1/admin/apps', images = '/api/v1/admin/images', one = apps + '/{appId}/config', at = apps + '/fitness/config';
  const { allowed, guard, complete } = await backendArea({ paths: [apps, images], count: 9, mount(app) {
    app.use(apps, createAdminAppsRouter({ appsConfigService: new AppsConfigService({ configStore: store, getHouseholdTimezone: () => 'UTC', logger }), logger }));
    app.use(images, createAdminImagesRouter({ imageService, logger }));
  } });
  const readApp = vi.spyOn(store, 'readManagedAppConfig'), writeApp = vi.spyOn(store, 'writeManagedAppConfig');
  const list = vi.spyOn(media, 'list'), save = vi.spyOn(media, 'save');
  await guard('admin.apps.read', client => client.get(at), { account: 'admin', spies: [readApp], without: ['admin.apps.write', 'admin.images.read'] });
  await allowed('admin', 'get', apps);
  const { revision } = (await allowed('admin', 'get', one, { at })).body;
  await allowed('admin', 'get', one, { at: apps + '/unknown/config', status: 400 });
  await allowed('admin', 'get', one, { at: apps + '/finance/config', status: 404 });
  const change = send({ expectedRevision: revision, raw: 'enabled: false\n' });
  await guard('admin.apps.write', client => change(client.put(at)), { account: 'admin', spies: [writeApp], without: ['admin.apps.read'] });
  await allowed('admin', 'put', one, { at, build: change });
  expect(read(configPath)).toBe('enabled: false\n');
  await allowed('admin', 'put', one, { at, build: change, status: 409 });
  await allowed('admin', 'put', one, { at, build: send({ expectedRevision: null, raw: 'a: [' }), status: 400 });
  rmSync(join(root, 'household'), { recursive: true });
  await allowed('admin', 'put', one, { at, build: change, status: 404 });

  await guard('admin.images.read', client => client.get(images + '/list'), { account: 'admin', spies: [list], without: ['admin.images.write', 'admin.apps.read'] });
  const png = request => request.attach('image', Buffer.from([1, 2, 3]), { filename: 'sample.png', contentType: 'image/png' });
  const from = name => send({ url: 'https://images.example/' + name });
  await guard('admin.images.write', client => png(client.post(images + '/upload')), { account: 'admin', spies: [save, download], without: ['admin.images.read'] });
  await guard('admin.images.write', client => from('sample.png')(client.post(images + '/upload-url')), { account: 'admin', spies: [save, download], without: ['admin.images.read'] });
  await allowed('admin', 'post', images + '/upload', { build: png });
  expect(existsSync(join(root, 'img/lists/sample.png'))).toBe(true);
  await allowed('admin', 'post', images + '/upload', { status: 400 });
  await allowed('admin', 'post', images + '/upload', { status: 413, build: request => request.attach('image', Buffer.alloc(5 * 1024 * 1024 + 1), { filename: 'big.png', contentType: 'image/png' }) });
  await allowed('admin', 'post', images + '/upload-url', { build: from('sample.png') });
  await allowed('admin', 'post', images + '/upload-url', { build: from('missing'), status: 400 });
  await allowed('admin', 'post', images + '/upload-url', { build: from('big'), status: 413 });
  expect((await allowed('admin', 'get', images + '/list')).body.images).toHaveLength(1);
  save.mockImplementation(() => { throw new Error('full'); });
  await allowed('admin', 'post', images + '/upload', { build: png, status: 500 });
  await allowed('admin', 'post', images + '/upload-url', { build: from('sample.png'), status: 500 });
  list.mockImplementation(() => { throw new Error('unreadable'); });
  await allowed('admin', 'get', images + '/list', { status: 500 });
  complete();
});

it('keeps integrations and notification settings with the installation owner', async () => {
  const { store } = dataTree();
  const info = vi.fn();
  const saved = {};
  const repository = { load: vi.fn(() => saved), save: vi.fn(next => Object.assign(saved, next)) };
  const ledger = new YamlNotificationLedgerStore({ basePath: root });
  ledger.recordSent({ username: 'sample', dedupeKey: 'sample:1', category: 'system', atMs: 1 });
  const connection = { url: 'http://media.example:32400', credential: 'sample-credential' };
  let stored = { ...connection, refusal: null };
  const connectionStore = { read: vi.fn(() => stored), write: vi.fn((provider, before, next) => { stored = { url: null, credential: null, ...next, refusal: null }; }),
    open: vi.fn(() => { if (stored.refusal) throw new SetupProblem(409, stored.refusal, 'These settings were edited by hand. Change them in Config.'); return stored; }) };
  const verify = vi.fn(async ({ url }) => ({ url, libraries: { movies: 'available' } }));
  const connections = new ServiceConnections({ store: connectionStore, readers: { plex: { verify } } });
  const base = '/api/v1/admin/integrations', settings = '/api/v1/admin/notifications', one = base + '/{provider}';
  const { allowed, guard, complete } = await backendArea({ paths: [base, settings], count: 15, mount(app) {
    app.use(base, createAdminIntegrationsRouter({ integrationsQueryService: new IntegrationsQueryService({ configStore: store, logger: { info } }), logger,
      connections, checkAuthority: async () => ({ allowed: true }) }));
    app.use(settings, createAdminNotificationsRouter({ logger, adminNotificationOperations: new AdminNotificationOperations({ ledger,
      configuration: new NotificationConfigService({ repository, logger }) }) }));
  } });
  const integrations = vi.spyOn(store, 'readIntegrations');
  await guard('installation.integrations.read', client => client.get(base + '/plex'), { account: 'owner', spies: [integrations, info], without: ['installation.integrations.write'] });
  await allowed('owner', 'get', base);
  await allowed('owner', 'get', one, { at: base + '/plex' });
  await allowed('owner', 'get', one, { at: base + '/telegram' });
  await allowed('owner', 'get', one, { at: base + '/unknown', status: 404 });
  await guard('installation.integrations.write', client => client.post(base + '/plex/test'), { account: 'owner', spies: [integrations, info], without: ['installation.integrations.read'] });
  await allowed('owner', 'post', one + '/test', { at: base + '/plex/test' });
  expect(info).toHaveBeenCalledWith('admin.integrations.test.requested', { provider: 'plex' });
  const link = one + '/connection', at = base + '/plex/connection', elsewhere = base + '/telegram/connection';
  const reached = [verify, connectionStore.read, connectionStore.open, connectionStore.write];
  await guard('installation.integrations.read', client => client.get(at), { account: 'owner', spies: reached, without: ['installation.integrations.write'] });
  expect(JSON.stringify((await allowed('owner', 'get', link, { at })).body)).not.toContain(connection.credential);
  await allowed('owner', 'get', link, { at: elsewhere, status: 404 });
  const changes = [['post', '/test', connection], ['put', '', connection], ['delete', '', { confirm: true }]];
  for (const [method, suffix, body] of changes) {
    await guard('installation.integrations.write', client => client[method](at + suffix).send(body), { account: 'owner', spies: reached, without: ['installation.integrations.read'] });
    expect(JSON.stringify((await allowed('owner', method, link + suffix, { at: at + suffix, build: send(body) })).body)).not.toContain(connection.credential);
    await allowed('owner', method, link + suffix, { at: at + suffix, build: send({}), status: 400 });
    await allowed('owner', method, link + suffix, { at: elsewhere + suffix, build: send(body), status: 404 });
  }
  stored = { ...connection, refusal: 'edited_by_hand' };
  for (const [method, , body] of changes.slice(1)) await allowed('owner', method, link, { at, build: send(body), status: 409 });
  stored = { ...connection, refusal: null };
  verify.mockRejectedValue(new SetupProblem(503, 'service_unavailable', 'The service did not answer.'));
  for (const [method, suffix, body] of changes.slice(0, 2)) await allowed('owner', method, link + suffix, { at: at + suffix, build: send(body), status: 503 });
  for (const port of [connectionStore.read, connectionStore.open]) port.mockImplementation(() => { throw new SetupProblem(503, 'store_unreadable', 'Setup data needs operator review.'); });
  await allowed('owner', 'get', link, { at, status: 503 });
  await allowed('owner', 'delete', link, { at, build: send({ confirm: true }), status: 503 });
  const next = { quiet_hours: { enabled: true, start: '21:00', end: '07:00' }, cooldowns: { system: 5 } };
  await guard('installation.notifications.read', client => client.get(settings), { account: 'owner', spies: [repository.load, repository.save], without: ['installation.notifications.write'] });
  await allowed('owner', 'get', settings);
  await allowed('owner', 'get', settings + '/ledger', { build: request => request.query({ limit: 5 }) });
  await guard('installation.notifications.write', client => client.put(settings).send(next), { account: 'owner', spies: [repository.load, repository.save], without: ['installation.notifications.read'] });
  await allowed('owner', 'put', settings, { build: send({ quiet_hours: { start: '9pm' } }), status: 400 });
  expect(repository.save).not.toHaveBeenCalled();
  expect((await allowed('owner', 'put', settings, { build: send(next) })).body.cooldowns.system).toBe(5);
  complete();
});

it('runs collectors and catalogue updates only with the write grant', async () => {
  const service = new HarvesterService({ resolveDefaultUserId: () => 'sample', logger });
  const collect = vi.fn(async () => ({ status: 'success', count: 1 }));
  for (const serviceId of ['weather', 'shopping']) service.register({ serviceId, category: 'other', harvest: collect, getStatus: () => ({ state: 'closed' }) });
  const harvest = '/api/v1/harvest', sync = '/api/v1/sync', one = harvest + '/{serviceId}', at = harvest + '/weather';
  const adapter = { sync: vi.fn(async () => ({ synced: 12, errors: 0 })), getStatus: vi.fn(async () => ({ lastSynced: null, itemCount: 0 })) };
  const syncService = new SyncService({ logger });
  syncService.registerSyncSource('games', adapter);
  const { allowed, guard, complete } = await backendArea({ paths: [harvest, sync], count: 10, mount(app) {
    app.use(harvest, createHarvestRouter({ harvesterService: service, principalResolver: { resolve: () => 'sample' }, requestIds: { next: () => 'sample-1' },
      deadline: { run: work => work }, timeoutPolicy: () => 1000, healthReport: async () => ({ weather: { lastError: 'token=sample' } }), logger }));
    app.use(sync, createSyncRouter({ syncService, logger }));
  } });
  const spies = [collect, adapter.sync, adapter.getStatus];
  await guard('installation.harvest.read', client => client.get(harvest), { account: 'owner', spies, without: ['installation.harvest.write'] });
  expect((await allowed('owner', 'get', harvest)).body.health.weather.lastError).toBe('token=[REDACTED]');
  await allowed('owner', 'get', harvest + '/status/{serviceId}', { at: harvest + '/status/weather' });
  await allowed('owner', 'get', harvest + '/status/{serviceId}', { at: harvest + '/status/unknown', status: 404 });
  // GET and HEAD run the collector, so the read grant does not cover them.
  for (const method of ['get', 'post']) await guard('installation.harvest.write', client => client[method](at), { account: 'owner', spies, without: ['installation.harvest.read'] });
  await allowed('owner', 'get', one, { at });
  expect(collect).toHaveBeenCalledTimes(2);
  await allowed('owner', 'post', one, { at, build: send({ full: true }) });
  for (const method of ['get', 'post']) {
    await allowed('owner', method, one, { at: harvest + '/unknown', status: 404 });
    await allowed('owner', method, one, { at: harvest + '/shopping', status: 403 });
    for (const [status, failure] of [[429, Object.assign(new Error('limited'), { response: { status: 429 } })], [500, new Error('failed')], [503, new Error('in cooldown')], [504, new Error('Timeout: late')]]) {
      collect.mockRejectedValue(failure);
      await allowed('owner', method, one, { at, status });
    }
    collect.mockResolvedValue({ status: 'error', error: 'refused' });
    await allowed('owner', method, one, { at, status: 502 });
  }
  await guard('installation.sync.read', client => client.get(sync + '/games/status'), { account: 'owner', spies, without: ['installation.sync.write'] });
  await allowed('owner', 'get', sync + '/{source}/status', { at: sync + '/games/status' });
  await allowed('owner', 'get', sync + '/{source}/status', { at: sync + '/unknown/status', status: 404 });
  await guard('installation.sync.write', client => client.post(sync + '/games'), { account: 'owner', spies, without: ['installation.sync.read'] });
  await allowed('owner', 'post', sync + '/{source}', { at: sync + '/games' });
  await allowed('owner', 'post', sync + '/{source}', { at: sync + '/unknown', status: 404 });
  adapter.sync.mockRejectedValue(new Error('no answer'));
  adapter.getStatus.mockRejectedValue(new Error('no answer'));
  await allowed('owner', 'post', sync + '/{source}', { at: sync + '/games', status: 500 });
  await allowed('owner', 'get', sync + '/{source}/status', { at: sync + '/games/status', status: 500 });
  complete();
});

it('takes feedback from a household member and keeps the inbox with the installation owner', async () => {
  const items = new Map(), audio = join(root, 'note.webm');
  writeFileSync(audio, 'sound');
  let guardState = null;
  const repository = { saveAudio: vi.fn(({ id }) => id + '.webm'), save: vi.fn(item => items.set(item.id, structuredClone(item))), load: vi.fn((_app, id) => items.get(id) ?? null),
    listApps: vi.fn(() => ['piano']), list: vi.fn(() => [...items.values()]), remove: vi.fn(({ id }) => items.delete(id)), loadGuard: vi.fn(() => guardState), saveGuard: vi.fn(),
    findAudioResource: vi.fn((_app, id) => items.has(id) ? createLocalFileResource(audio) : null) };
  const service = new FeedbackService({ feedbackRepository: repository, logger });
  const base = '/api/v1/feedback', one = base + '/{app}/{id}';
  const { allowed, guard, complete } = await backendArea({ paths: [base], count: 11, mount: app => app.use(base, createFeedbackRouter({ feedbackService: service, logger })) });
  const spies = Object.values(repository), note = { app: 'piano', audioBase64: 'AAAA', durationMs: 10, context: { route: '/piano' } };
  await guard('feedback.submit.write', client => client.post(base).send(note), { spies });
  const { id } = (await allowed('member', 'post', base, { build: send(note), status: 201 })).body;
  await allowed('member', 'post', base, { build: send({}), status: 400 });
  await allowed('member', 'post', base, { build: send({ app: 'Bad App' }), status: 500 });
  const at = `${base}/piano/${id}`, missing = base + '/piano/unknown';
  await guard('installation.feedback.read', client => client.get(at), { account: 'owner', spies, without: ['feedback.submit.write', 'installation.feedback.write'] });
  await allowed('owner', 'get', base, { build: request => request.query({ app: 'piano' }) });
  await allowed('owner', 'get', base + '/cooldown', { build: request => request.query({ device: 'den-screen' }) });
  await allowed('owner', 'get', one, { at });
  await allowed('owner', 'get', one, { at: missing, status: 404 });
  await allowed('owner', 'get', one + '/audio', { at: at + '/audio' });
  await allowed('owner', 'get', one + '/audio', { at: at + '/audio', build: request => request.set('Range', 'bytes=0-1'), status: 206 });
  await allowed('owner', 'get', one + '/audio', { at: missing + '/audio', status: 404 });
  const change = { account: 'owner', spies, without: ['installation.feedback.read', 'feedback.submit.write'] };
  await guard('installation.feedback.write', client => client.patch(at).send({ status: 'done' }), change);
  await guard('installation.feedback.write', client => client.delete(at), change);
  expect((await allowed('owner', 'patch', one, { at, build: send({ status: 'done' }) })).body.status).toBe('done');
  await allowed('owner', 'patch', one, { at: missing, build: send({}), status: 404 });
  await allowed('owner', 'delete', one, { at });
  await allowed('owner', 'delete', one, { at: missing, status: 404 });
  expect(items.size).toBe(0);
  guardState = { devices: { unidentified: { lockedUntil: new Date(Date.now() + 60000).toISOString(), lockReason: 'silly' } } };
  await allowed('member', 'post', base, { build: send(note), status: 429 });
  repository.listApps.mockImplementation(() => { throw new Error('unreadable'); });
  await allowed('owner', 'get', base, { status: 500 });
  complete();
});

it('switches the developer proxy only for the installation owner and never on a refused call', async () => {
  const forwarder = { getTargetHost: vi.fn(() => 'dev.example:3112'), forward: vi.fn() };
  const base = '/api/v1/dev';
  let proxy;
  const { allowed, guard, complete } = await backendArea({ paths: [base], count: 3, mount(app) { proxy = createDevProxy({ logger, forwarder }); app.use(base, proxy.router); } });
  await guard('installation.development.read', client => client.get(base + '/proxy_status'), { account: 'owner', spies: [forwarder.getTargetHost], without: ['installation.development.write'] });
  await allowed('owner', 'get', base + '/proxy_status');
  await guard('installation.development.write', client => client.post(base + '/proxy_toggle'), { account: 'owner', spies: [forwarder.getTargetHost], without: ['installation.development.read'] });
  expect(proxy.getState().proxyEnabled).toBe(false);
  expect((await allowed('owner', 'post', base + '/proxy_toggle')).body.proxyEnabled).toBe(true);
  expect(forwarder.forward).not.toHaveBeenCalled();
  complete();
  const scoped = await backendArea({ paths: [base], count: 3, mount: app => app.use(base, createDevProxy({ logger, forwarder, allowForwarding: false }).router) });
  scoped.grant('installation.development.write', 'owner');
  await scoped.allowed('owner', 'post', base + '/proxy_toggle', { status: 403 });
});

it('separates household status from installation reload and boot reports', async () => {
  resetLogging();
  initializeLogging({ defaultLevel: 'info' });
  const dispatch = vi.spyOn(getDispatcher(), 'dispatch').mockImplementation(() => {});
  try {
    const service = { reloadHouseholdAppConfig: vi.fn((_household, app) => app === 'fitness' ? {} : null), getHouseholdAppNames: vi.fn(() => ['fitness', 'broken']) };
    const base = '/api/v1', status = base + '/status', reload = base + '/system/reload', boot = base + '/system/boot-error';
    const area = configReloadService => backendArea({ paths: [status, base + '/system'], count: 4,
      mount: app => app.use(base, createApiRouter({ safeConfig: { sample: true }, routers: {}, configReloadService, logger })) });
    const { allowed, guard, complete, as } = await area(service);
    await guard('status.read', client => client.get(status), { spies: Object.values(service), without: [] });
    expect((await as('other').get(status)).text).not.toContain('sample');
    expect((await allowed('member', 'get', status)).body.config).toEqual({ sample: true });
    const spies = [...Object.values(service), dispatch];
    await guard('installation.system.write', client => client.post(reload), { account: 'owner', spies });
    await guard('installation.system.write', client => client.post(boot).send({ data: { kind: 'module' } }), { account: 'owner', spies });
    expect((await allowed('owner', 'post', reload)).body.failed).toEqual([{ app: 'broken', reason: 'not_found' }]);
    await allowed('owner', 'post', reload, { build: request => request.query({ app: 'fitness' }) });
    await allowed('owner', 'post', boot, { build: send({ data: { kind: 'module' } }), status: 204 });
    expect(dispatch.mock.calls.map(([event]) => event.event)).toContain('boot.failed');
    service.getHouseholdAppNames.mockImplementation(() => { throw new Error('unreadable'); });
    await allowed('owner', 'post', reload, { status: 500 });
    complete();
    const without = await area(null);
    without.grant('installation.system.write', 'owner');
    await without.allowed('owner', 'post', reload, { status: 503 });
  } finally { resetLogging(); }
});
