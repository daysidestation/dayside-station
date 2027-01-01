// @vitest-environment node
// Printers, pressure mats, fleet, shutdown state, screens, QR codes and static images.
import { expect, it, vi } from 'vitest';
import { ThermalPrinterRegistry } from '#adapters/hardware/thermal-printer/ThermalPrinterRegistry.mjs';
import { PressureMatAdapter } from '#adapters/hardware/pressure-mat/PressureMatAdapter.mjs';
import { createFleetRouter } from '#api/v1/routers/fleet.mjs';
import { createPressureMatRouter } from '#api/v1/routers/pressureMat.mjs';
import { createPrinterRouter } from '#api/v1/routers/printer.mjs';
import { createQRCodeRouter } from '#api/v1/routers/qrcode.mjs';
import { createScreensRouter } from '#api/v1/routers/screens.mjs';
import { createShutdownRouter } from '#api/v1/routers/shutdown.mjs';
import { createStaticRouter } from '#api/v1/routers/static.mjs';
import { HardwareCheckService } from '#apps/devices/services/HardwareCheckService.mjs';
import { DeviceRegistryService } from '#apps/devices/services/DeviceRegistryService.mjs';
import { PressureMatOperations } from '#apps/hardware/PressureMatOperations.mjs';
import { PrinterControlService } from '#apps/printer/PrinterControlService.mjs';
import { ShutdownService } from '#apps/shutdown/ShutdownService.mjs';
import { StaticAssetService } from '#apps/static-assets/StaticAssetService.mjs';
import { IStaticImageRepository } from '#apps/static-assets/ports/IStaticImageRepository.mjs';
import { readPrintOutcome } from '#domains/core/utils/printOutcome.mjs';
import { ScreensQueryService } from '../../../__capabilities/screen-host/server/application/ScreensQueryService.mjs';
import { observeOutcome } from '../../_lib/api-contract/observeOutcome.mjs';
import { backendArea, logger } from './backendContractFixture.mjs';
import { createPrintImagePolicy } from '#adapters/hardware/thermal-printer/printImagePolicy.mjs';

// Each case walks real files or compiles the contract: on a busy host that can exceed the default limit.
vi.setConfig({ testTimeout: 120_000 });

function fakePrinter() {
  return { getHost: () => '192.0.2.10', getPort: () => 9100,
    ping: vi.fn(async () => ({ success: true, configured: true, message: 'Printer is reachable', host: '192.0.2.10', port: 9100, latency: 1 })),
    getStatus: vi.fn(async () => ({ success: true, online: true, feedButtonEnabled: 'unknown', paperPresent: true, errors: [], coverOpen: false, cutterOk: true, answered: 4, rawResponses: [[22]] })),
    print: vi.fn(async () => ({ dispatched: true, verified: true, verification: 'verified', faults: null, printerState: { online: true } })),
    createTextPrint: (text, options) => ({ config: options.config, items: [{ type: 'text', content: text }] }),
    createImagePrint: path => ({ items: [{ type: 'image', path }] }), createReceiptPrint: ({ header }) => ({ items: [{ type: 'text', content: header }] }),
    createTablePrint: ({ title }) => ({ items: [{ type: 'text', content: title }] }), setFeedButton: enabled => ({ items: [{ type: 'feedButton', enabled }] }) };
}

it('keeps the receipt printer behind separate read and print grants', async () => {
  const printer = fakePrinter();
  const fleet = new ThermalPrinterRegistry({ logger });
  fleet.register('den', printer, { isDefault: true });
  const base = '/api/v1/printer';
  const { allowed, guard, complete } = await backendArea({ paths: [base], count: 17,
    mount: app => app.use(base, createPrinterRouter({ printerService: new PrinterControlService({ fleet, readPrintOutcome,
      isAllowedImagePath: createPrintImagePolicy({ roots: ['/srv/images'] }) }) })) });
  const spies = [printer.ping, printer.getStatus, printer.print];
  await guard('printer.read', client => client.get(base + '/status/den'), { spies, without: ['printer.write'] });
  await allowed('member', 'get', base);
  for (const name of ['ping', 'status']) {
    await allowed('member', 'get', `${base}/${name}`);
    await allowed('member', 'get', `${base}/${name}/{location}`, { at: `${base}/${name}/den` });
    await allowed('member', 'get', `${base}/${name}/{location}`, { at: `${base}/${name}/attic`, status: 404 });
  }
  printer.ping.mockResolvedValue({ success: false, configured: true, error: 'Connection timeout' });
  await allowed('member', 'get', base + '/ping', { status: 503 });
  printer.ping.mockResolvedValue({ success: false, configured: false, error: 'Printer IP not configured' });
  await allowed('member', 'get', base + '/ping', { status: 501 });
  printer.getStatus.mockResolvedValueOnce({ success: false, error: 'Connection failed', details: 'refused' });
  await allowed('member', 'get', base + '/status', { head: false });
  for (const spy of spies) spy.mockClear();
  await guard('printer.write', client => client.post(base + '/text').send({ text: 'Sample' }), { spies, without: ['printer.read'] });
  await guard('printer.write', client => client.get(base + '/feed-button/off/den'), { spies, without: ['printer.read'] });
  const jobs = { text: { text: 'Sample', options: { align: 'center' } }, image: { path: '/srv/images/sample.png' }, receipt: { header: 'Sample shop' },
    table: { title: 'Chores', headers: ['Task'] }, print: { items: [{ type: 'text', content: 'Sample' }] } };
  for (const [name, value] of Object.entries(jobs)) {
    const build = request => request.send(value);
    expect((await allowed('member', 'post', `${base}/${name}`, { build })).body).toMatchObject({ success: true, printedOn: null });
    expect((await allowed('member', 'post', `${base}/${name}/{location}`, { at: `${base}/${name}/den`, build })).body.printedOn).toBe('den');
    await allowed('member', 'post', `${base}/${name}/{location}`, { at: `${base}/${name}/attic`, build, status: 404 });
    if (name !== 'receipt') await allowed('member', 'post', `${base}/${name}`, { build: request => request.send({}), status: 400 });
  }
  expect(printer.print).toHaveBeenCalledTimes(10);
  printer.print.mockClear();
  await allowed('member', 'get', base + '/feed-button');
  await allowed('member', 'get', base + '/feed-button/{location}', { at: base + '/feed-button/den' });
  for (const name of ['on', 'off']) {
    await allowed('member', 'get', `${base}/feed-button/${name}/{location}`, { at: `${base}/feed-button/${name}/den` });
    // Without a printer name the status route answers first and takes the word as a printer.
    await allowed('member', 'get', `${base}/feed-button/${name}`, { status: 404 });
    fleet.register(name, printer);
    expect((await allowed('member', 'get', `${base}/feed-button/${name}`)).body).toHaveProperty('note');
  }
  // Reading the button prints nothing; on and off reach the printer for GET and for HEAD.
  expect(printer.print.mock.calls.map(([job]) => job.items[0].enabled)).toEqual([true, true, false, false]);
  complete();
});

it('reads pressure mats and commands them only with the write grant', async () => {
  let receive;
  const eventBus = { onClientMessage: handler => { receive = handler; }, broadcast: vi.fn(() => 1), subscribe() {} };
  const fetchImpl = vi.fn(async () => ({ ok: true, json: async () => ({ occupied: false, uptime_s: 60 }) }));
  const adapter = new PressureMatAdapter({ eventBus, fetchImpl, logger, config: { pressure_mats: { 'sample-mat': { label: 'Sample mat', host: 'mat.example' }, bare: {} } } }).start();
  receive('client', { source: 'pressure-mat-relay', type: 'reading', id: 'sample-mat', voltage: 1, delta_v: 0, gradient_vps: 0 });
  eventBus.broadcast.mockClear();
  const base = '/api/v1/pressure-mats';
  const { allowed, guard, complete } = await backendArea({ paths: [base], count: 9,
    mount: app => app.use(base, createPressureMatRouter({ pressureMatOperations: new PressureMatOperations({ pressureMats: adapter }), logger })) });
  const spies = [eventBus.broadcast, fetchImpl];
  await guard('pressure-mats.read', client => client.get(base + '/sample-mat/device'), { spies, without: ['pressure-mats.write'] });
  await allowed('member', 'get', base);
  await allowed('member', 'get', base + '/{id}', { at: base + '/sample-mat' });
  await allowed('member', 'get', base + '/{id}', { at: base + '/unknown', status: 404 });
  await allowed('member', 'get', base + '/{id}/device', { at: base + '/sample-mat/device' });
  await allowed('member', 'get', base + '/{id}/device', { at: base + '/unknown/device', status: 404 });
  await allowed('member', 'get', base + '/{id}/device', { at: base + '/bare/device', status: 503 });
  fetchImpl.mockRejectedValue(new Error('unreachable'));
  await allowed('member', 'get', base + '/{id}/device', { at: base + '/sample-mat/device', status: 502 });
  fetchImpl.mockClear();
  await guard('pressure-mats.write', client => client.post(base + '/sample-mat/reboot'), { spies, without: ['pressure-mats.read'] });
  const build = request => request.send({ delta: 0.2, gradient: 1 });
  for (const name of ['recalibrate', 'threshold', 'reboot']) {
    await allowed('member', 'post', `${base}/{id}/${name}`, { at: `${base}/sample-mat/${name}`, build });
    await allowed('member', 'post', `${base}/{id}/${name}`, { at: `${base}/unknown/${name}`, build, status: 404 });
  }
  expect(eventBus.broadcast.mock.calls.map(([, message]) => message.action)).toEqual(['recalibrate', 'threshold', 'reboot']);
  await allowed('member', 'post', base + '/{id}/threshold', { at: base + '/sample-mat/threshold', build: request => request.send({ delta: -1 }), status: 400 });
  eventBus.broadcast.mockReturnValue(0);
  await allowed('member', 'post', base + '/{id}/reboot', { at: base + '/sample-mat/reboot', status: 503 });
  complete();
});

it('shows fleet and shutdown state only to an installation owner', async () => {
  const read = vi.fn(async () => ({ state: 'online', lastSeenAt: 1767225600000, detail: 'Connected' }));
  const queryLogs = vi.fn(async () => [{ _time: '2026-01-01T08:00:00Z', level: 'info', _msg: 'relay.connected', 'data.attempt': 1 }]);
  const deviceRegistry = new DeviceRegistryService({ scheduler: { withDeadline: work => work }, queryLogs,
    sources: [{ id: 'sample-relay', name: 'Sample relay', kind: 'relay', read, info: () => [{ label: 'Firmware', value: '1.0' }], logs: 'event:relay' },
      { id: 'plain', name: 'Plain', kind: 'service', read }] });
  const saveChecks = vi.fn();
  const hardwareChecks = new HardwareCheckService({ store: { load: () => null, save: saveChecks },
    readChecks: () => [{ id: 'sample-bike', name: 'Bike', do: 'Pedal' }] });
  const repo = { save: vi.fn(), read: vi.fn(async () => ({ state: null, invalid: false })) };
  const shutdownService = new ShutdownService({ repo, notifier: { publishState: vi.fn() }, getPolicy: () => ({}), logger });
  const deviceCommands = { run: vi.fn(async () => ({ state: 'done', result: null })) };
  let operator = 'account:owner';
  const camera = { key: 'usb:1a2b:0001:0123456789ab', basis: 'id', type: 'device', name: 'North camera', reportedName: 'Webcam', connected: false,
    lastSeenAt: '2026-01-01T07:00:00.000Z', place: '1-4', functions: ['video-input'] };
  const hardwareManifests = { list: vi.fn(() => ({ devices: [{ id: 'den-tv', readAt: null, receivedAt: '2026-01-01T08:00:00.000Z', current: true,
    interfaces: { usb: { state: 'read', items: [camera] }, wifi: { state: 'not_readable', reason: 'permission', items: [] } } }] })) };
  const screenChecks = { results: vi.fn(() => [{ build: 'a1', state: 'passed', pages: { home: { state: 'ok', picture: true } } }]),
    picture: vi.fn((_id, _build, page) => (page === 'home' ? Buffer.from([0xff, 0xd8, 0xff]) : null)) };
  const packages = { add: vi.fn(async (_id, digest, at) => (digest === 'bad' ? { ok: false, error: 'invalid' } : at ? { ok: false, error: 'not_next', size: 0 } : { ok: true, size: 3 })) };
  let checksReady = true, packagesReady = true;
  const fleet = '/api/v1/fleet', shutdown = '/api/v1/shutdown';
  const { as, allowed, guard, complete } = await backendArea({ paths: [fleet, shutdown], count: 20, mount(app) {
    app.use(fleet, createFleetRouter({ deviceRegistry, hardwareChecks, deviceCommands, hardwareManifests, packages: () => (packagesReady ? packages : null), screenChecks: () => (checksReady ? screenChecks : null), operatorOf: async () => operator }));
    app.use(shutdown, createShutdownRouter({ shutdownService }));
  } });
  await guard('installation.fleet.read', client => client.get(fleet + '/sample-relay'), { account: 'owner', spies: [read, queryLogs], without: ['installation.shutdown.read'] });
  await allowed('owner', 'get', fleet + '/status');
  await allowed('owner', 'get', fleet + '/devices');
  await allowed('owner', 'get', fleet + '/checks');
  await guard('installation.fleet.read', client => client.get(fleet + '/hardware'), { account: 'owner', spies: [hardwareManifests.list], without: ['installation.shutdown.read'] });
  expect((await allowed('owner', 'get', fleet + '/hardware')).body.devices[0].interfaces.usb.items).toEqual([camera]);
  expect(hardwareManifests.list).toHaveBeenCalledWith('home');
  const seen = fleet + '/{id}/screen-checks', picture = seen + '/{build}/{page}', at = fleet + '/den-tv/screen-checks';
  await guard('installation.fleet.read', client => client.get(at), { account: 'owner', spies: [screenChecks.results], without: ['installation.shutdown.read'] });
  await guard('installation.fleet.read', client => client.get(at + '/a1/home'), { account: 'owner', spies: [screenChecks.picture], without: ['installation.shutdown.read'] });
  for (const method of ['get', 'head']) {
    for (const [route, path, prefix] of [[seen, at, 'fleet.screen-checks'], [picture, at + '/a1/home', 'fleet.screen-checks.picture']]) {
      const id = prefix + '.' + method;
      screenChecks.results.mockClear();
      screenChecks.picture.mockClear();
      observeOutcome(id, 'invalid-context', await as(null)[method](path).expect(401));
      observeOutcome(id, 'denied', await as('member')[method](path).expect(403));
      expect(screenChecks.results).not.toHaveBeenCalled();
      expect(screenChecks.picture).not.toHaveBeenCalled();
      const answer = await allowed('owner', method, route, { at: path, head: false });
      if (method === 'head') expect(answer.text ?? '').toBe('');
      else if (route === seen) expect(answer.body.runs[0].build).toBe('a1');
      else expect(answer.headers['content-type']).toContain('image/jpeg');
      observeOutcome(id, 'positive', answer);
      checksReady = false;
      observeOutcome(id, 'unavailable', await allowed('owner', method, route, { at: path, status: 503, head: false }));
      checksReady = true;
    }
  }
  await allowed('owner', 'get', picture, { at: at + '/a1/other', status: 404 });
  await allowed('owner', 'get', seen, { at: fleet + '/a.b/screen-checks', status: 404 });
  const next = fleet + '/{id}/package/{digest}', ours = fleet + '/den-tv/package/' + 'a'.repeat(64);
  const sent = request => request.type('application/octet-stream').send(Buffer.from('abc'));
  await guard('installation.fleet.write', client => sent(client.put(ours)), { account: 'owner', spies: [packages.add], without: ['installation.fleet.read'] });
  packages.add.mockClear();
  observeOutcome('fleet.package.put', 'invalid-context', await sent(as(null).put(ours)).expect(401));
  observeOutcome('fleet.package.put', 'denied', await sent(as('member').put(ours)).expect(403));
  expect(packages.add).not.toHaveBeenCalled();
  observeOutcome('fleet.package.put', 'positive', await allowed('owner', 'put', next, { at: ours, build: sent }));
  await allowed('owner', 'put', next, { at: ours + '?at=9', build: sent, status: 409 });
  await allowed('owner', 'put', next, { at: fleet + '/den-tv/package/bad', build: sent, status: 400 });
  packagesReady = false;
  observeOutcome('fleet.package.put', 'unavailable', await allowed('owner', 'put', next, { at: ours, build: sent, status: 503 }));
  const answer = state => request => request.send({ state });
  await guard('installation.fleet.write', client => client.post(fleet + '/checks/start'), { account: 'owner', spies: [saveChecks], without: ['installation.fleet.read'] });
  await allowed('owner', 'post', fleet + '/checks/{id}', { at: fleet + '/checks/sample-bike', build: answer('passed'), status: 409 });
  await allowed('owner', 'post', fleet + '/checks/start');
  await allowed('owner', 'post', fleet + '/checks/{id}', { at: fleet + '/checks/sample-bike', build: answer('passed') });
  await allowed('owner', 'post', fleet + '/checks/{id}', { at: fleet + '/checks/sample-bike', build: answer('maybe'), status: 400 });
  await allowed('owner', 'post', fleet + '/checks/{id}', { at: fleet + '/checks/unknown', build: answer('passed'), status: 404 });
  const commands = fleet + '/{id}/commands', reload = request => request.send({ action: 'reload' });
  const command = extra => allowed('owner', 'post', commands, { at: fleet + '/den-tv/commands', build: reload, ...extra });
  await guard('installation.fleet.write', client => client.post(fleet + '/den-tv/commands').send({ action: 'reload' }), { account: 'owner', spies: [deviceCommands.run], without: ['installation.fleet.read'] });
  await command();
  for (const [status, answer] of [[409, { state: 'in_use', reason: 'It is making sound' }], [422, { state: 'unsupported', commands: [] }],
    [424, { state: 'failed', error: 'no window' }], [424, { state: 'no_answer', fetched: true }], [409, { state: 'offline', lastSeenAt: '2026-01-01T08:00:00.000Z' }]]) {
    deviceCommands.run.mockResolvedValueOnce(answer);
    await command({ status });
  }
  await command({ build: request => request.send({}), status: 400 });
  operator = null;
  await command({ status: 401 });
  await allowed('owner', 'get', fleet + '/hardware', { status: 401 });
  const build = request => request.query({ q: 'connected', hours: 24 });
  expect((await allowed('owner', 'get', fleet + '/{id}', { at: fleet + '/sample-relay', build })).body.logs.events).toHaveLength(1);
  await allowed('owner', 'get', fleet + '/{id}', { at: fleet + '/plain' });
  await allowed('owner', 'get', fleet + '/{id}', { at: fleet + '/unknown', status: 404 });
  await guard('installation.shutdown.read', client => client.get(shutdown + '/status?target=school:sample'), { account: 'owner', spies: [repo.read], without: ['installation.fleet.read'] });
  await allowed('owner', 'get', shutdown + '/status', { build: request => request.query({ target: 'school:sample' }) });
  await allowed('owner', 'get', shutdown + '/status', { status: 400 });
  expect(repo.save).not.toHaveBeenCalled();
  complete();
});

it('lists screens for a household reader and confirms an app only for its own screen', async () => {
  const repository = { listScreenDocuments: vi.fn(async () => ({ entries: [{ id: 'den-screen', document: { screen: 'den-screen', name: 'Den', resolution: { width: 1280, height: 800 } } }, { id: 'plain', document: null }], unreadable: 0 })),
    findScreenById: vi.fn(async id => ({ 'den-screen': { screen: 'den-screen', layout: {}, resolution: { width: 1280, height: 800 } }, broken: { layout: {} } })[id] ?? null) };
  const base = '/api/v1/screens', app$ = base + '/{stationId}/apps/{appId}';
  let screen;
  const { allowed, guard, complete, as } = await backendArea({ paths: [base], count: 6, mount(app) {
    app.use((req, _res, next) => { if (screen) req.screen = screen; next(); });
    app.use(base, createScreensRouter({ logger, screensQueryService: new ScreensQueryService({ screensRepository: repository, logger }) }));
  } });
  await guard('screens.read', client => client.get(base + '/den-screen'), { spies: Object.values(repository) });
  await allowed('member', 'get', base);
  await allowed('member', 'get', base + '/{screenId}', { at: base + '/den-screen' });
  await allowed('member', 'get', base + '/{screenId}', { at: base + '/unknown', status: 404 });
  await allowed('member', 'get', base + '/{screenId}', { at: base + '/broken', status: 400 });
  await allowed('member', 'get', base + '/{screenId}', { at: base + '/a.b', status: 400 });
  repository.listScreenDocuments.mockRejectedValue(new Error('The screen folder could not be read'));
  await allowed('member', 'get', base, { status: 500 });
  // A granted account on an ordinary browser is still not the screen itself.
  expect((await as('member').get(base + '/den-screen/apps/art')).text).toBe('Forbidden');
  screen = { id: 'den-screen', householdId: 'home', appId: 'piano', activity: true };
  await allowed('member', 'get', app$, { at: base + '/den-screen/apps/piano' });
  expect((await as('member').get(base + '/den-screen/apps/fitness')).status).toBe(403);
  expect((await as('member').get(base + '/other-screen/apps/piano')).status).toBe(403);
  complete();
});

it('draws QR codes and serves static images only with their own grants', async () => {
  const generateQRCode = vi.fn(async () => '<svg xmlns="http://www.w3.org/2000/svg"/>');
  const image = { identity: 'sample.png', buffer: Buffer.from([1, 2, 3]), size: 3, mtimeMs: 1, contentType: 'image/png' };
  const getImage = vi.fn(async (_kind, id) => id.startsWith('sample') ? image : null);
  class Images extends IStaticImageRepository { getImage(...args) { return getImage(...args); } }
  const resizeImage = vi.fn(async source => ({ ...source, buffer: Buffer.from([1]), size: 1 }));
  const qr = '/api/v1/qrcode', files = '/api/v1/static';
  const { allowed, guard, complete } = await backendArea({ paths: [qr, files], count: 12, mount(app) {
    app.use(qr, createQRCodeRouter({ generateQRCode, logger, contentExpression: { fromQuery: query => ({ action: query.play ? 'play' : null }) } }));
    app.use(files, createStaticRouter({ logger, staticAssetService: new StaticAssetService({ repository: new Images(), resizeImage, logger }) }));
  } });
  await guard('qrcode.read', client => client.get(qr + '?data=sample'), { spies: [generateQRCode, getImage], without: ['static.read'] });
  await allowed('member', 'get', qr, { build: request => request.query({ play: 'sample:1', size: 200, label: 'Sample' }) });
  await allowed('member', 'get', qr, { status: 400 });
  generateQRCode.mockRejectedValue(new Error('no'));
  await allowed('member', 'get', qr, { build: request => request.query({ data: 'x' }), status: 500 });
  generateQRCode.mockClear();
  await guard('static.read', client => client.get(files + '/users/sample'), { spies: [generateQRCode, getImage], without: ['qrcode.read'] });
  for (const [route, path] of [['art/{splat}', 'art/'], ['entropy/{icon}', 'entropy/'], ['equipment/{id}', 'equipment/'], ['users/{id}', 'users/'], ['img/{splat}', 'img/']]) {
    await allowed('member', 'get', `${files}/${route}`, { at: `${files}/${path}sample.png` });
    await allowed('member', 'get', `${files}/${route}`, { at: `${files}/${path}missing.png`, status: 404 });
  }
  await allowed('member', 'get', files + '/img/{splat}', { at: files + '/img/sample/deep.png?w=10&h=10' });
  expect(resizeImage).toHaveBeenCalled();
  complete();
});
