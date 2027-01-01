import { describe, expect, it, vi } from 'vitest';
import { DaysideAndroidRemoteAdministrationAdapter } from './DaysideAndroidRemoteAdministrationAdapter.mjs';

const TOKEN = 'tok-super-secret';
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

const deviceSource = {
  tablet: {
    name: 'Piano tablet',
    type: 'tablet',
    content_control: { provider: 'dayside-android', host: 'kiosk.test', port: 8780, auth_ref: 'dayside-android' },
  },
  'web-panel': {
    content_control: { provider: 'websocket', topic: 'panel' },
  },
  'no-control': { type: 'speaker' },
  'no-auth': {
    content_control: { provider: 'dayside-android', host: 'kiosk.test' },
  },
  'no-token': {
    content_control: { provider: 'dayside-android', host: 'kiosk.test', auth_ref: 'dayside-android' },
  },
};

/** `table` maps "METHOD /route" to an axios-style response or a function of the request. */
function build(table = {}) {
  const calls = [];
  const respond = method => async (url, a, b) => {
    const parsed = new URL(url);
    const body = method === 'POST' ? a : undefined;
    const config = method === 'POST' ? b : a;
    calls.push({ method, route: parsed.pathname, query: Object.fromEntries(parsed.searchParams), body, config, url });
    const entry = table[`${method} ${parsed.pathname}`];
    const response = typeof entry === 'function' ? entry({ body }) : entry;
    return response ?? { status: 200, data: { ok: true } };
  };
  const httpClient = { get: vi.fn(respond('GET')), post: vi.fn(respond('POST')), delete: vi.fn(respond('DELETE')) };
  const resolveAuth = vi.fn(() => ({ tablet: { host: 'kiosk.test', token: TOKEN } }));
  const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const adapter = new DaysideAndroidRemoteAdministrationAdapter({
    readDevices: () => deviceSource,
    resolveAuth,
    httpClient,
    logger,
  });
  return { adapter, httpClient, resolveAuth, logger, calls };
}

const json = data => ({ status: 200, data: { ok: true, ...data } });
const lastCall = calls => calls[calls.length - 1];

describe('DaysideAndroidRemoteAdministrationAdapter', () => {
  it('requires its collaborators', () => {
    const httpClient = { get: vi.fn(), post: vi.fn(), delete: vi.fn() };
    expect(() => new DaysideAndroidRemoteAdministrationAdapter({ resolveAuth: () => ({}), httpClient })).toThrow(/readDevices/);
    expect(() => new DaysideAndroidRemoteAdministrationAdapter({ readDevices: () => ({}), httpClient })).toThrow(/resolveAuth/);
    expect(() => new DaysideAndroidRemoteAdministrationAdapter({ readDevices: () => ({}), resolveAuth: () => ({}) })).toThrow(/httpClient/);
  });

  describe('target resolution', () => {
    it.each([
      ['../etc', 'INVALID_DEVICE_ID'],
      ['missing', 'DEVICE_NOT_FOUND'],
      ['web-panel', 'NOT_DAYSIDE_ANDROID'],
      ['no-control', 'NOT_DAYSIDE_ANDROID'],
      ['no-auth', 'DAYSIDE_ANDROID_CONFIGURATION_ERROR'],
      ['no-token', 'DAYSIDE_ANDROID_CONFIGURATION_ERROR'],
    ])('rejects %s with %s before any request', async (deviceId, code) => {
      const { adapter, calls } = build();
      await expect(adapter.readTypedSettings(deviceId)).rejects.toMatchObject({ code });
      expect(calls).toHaveLength(0);
    });

    it('reads the token for the device id from the auth file and sends it as a header only', async () => {
      const { adapter, calls, resolveAuth, logger } = build({ 'GET /settings': json({ settings: [] }) });

      await adapter.readTypedSettings('tablet');

      expect(resolveAuth).toHaveBeenCalledWith('dayside-android');
      expect(calls[0].url).toBe('http://kiosk.test:8780/settings');
      expect(calls[0].config.headers['X-Dayside-Token']).toBe(TOKEN);
      expect(JSON.stringify(logger.debug.mock.calls)).not.toContain(TOKEN);
    });
  });

  describe('executeAction', () => {
    it.each([
      ['screen-on', {}, '/screen', { on: true }],
      ['screen-off', {}, '/screen', { on: false }],
      ['set-brightness', { level: 120 }, '/screen/brightness', { level: 120 }],
      ['load-start-url', {}, '/kiosk/load-start', {}],
      ['load-url', { url: 'https://dayside.test/piano' }, '/kiosk/load', { url: 'https://dayside.test/piano' }],
      ['refresh', {}, '/kiosk/reload', {}],
      ['reset-webview', {}, '/kiosk/renderer/reset', {}],
      ['foreground', {}, '/kiosk/foreground', {}],
      ['restart-app', {}, '/kiosk/restart', {}],
      ['kiosk-lock', {}, '/lockdown/lock', {}],
      ['kiosk-unlock', {}, '/lockdown/unlock', {}],
      ['maintenance-enable', {}, '/lockdown/unlock', { forMs: 900_000 }],
      ['maintenance-disable', {}, '/lockdown/lock', {}],
      ['overlay-message', { text: 'Dinner' }, '/kiosk/overlay', { text: 'Dinner' }],
      ['set-volume', { level: 40 }, '/volume', { level: 40, stream: 3 }],
      ['speak', { text: 'Hello', locale: 'en-US' }, '/speak', { text: 'Hello', locale: 'en-US' }],
      ['speak', { text: 'Hello' }, '/speak', { text: 'Hello' }],
      ['launch-app', { package: 'org.example.player' }, '/launch', { package: 'org.example.player' }],
      ['reboot', {}, '/device/reboot', {}],
      ['owner-release', {}, '/device-owner/release', {}],
      ['owner-resume', {}, '/device-owner/resume', {}],
      ['home-lock', {}, '/home/lock', {}],
      ['drill-kiosk-loss', {}, '/kiosk/drill/loss', {}],
    ])('%s %j posts %s', async (action, params, route, body) => {
      const { adapter, calls } = build();

      await adapter.executeAction('tablet', action, params);

      expect(calls).toHaveLength(1);
      expect(calls[0]).toMatchObject({ method: 'POST', route });
      expect(calls[0].body).toEqual(body);
    });

    it('returns what the device reported', async () => {
      const { adapter } = build({ 'POST /screen': json({ screenOn: true }) });
      await expect(adapter.executeAction('tablet', 'screen-on')).resolves.toEqual({ ok: true, screenOn: true });
    });

    it('takes the maintenance window from device config when it is set', async () => {
      const { adapter, calls } = build();
      deviceSource.tablet.content_control.maintenance_ms = 60_000;
      try {
        await adapter.executeAction('tablet', 'maintenance-enable');
      } finally {
        delete deviceSource.tablet.content_control.maintenance_ms;
      }
      expect(calls[0].body).toEqual({ forMs: 60_000 });
    });

    it.each(['screensaver-start', 'screensaver-stop', 'self-destruct'])(
      'refuses %s as INVALID_ACTION without a request',
      async (action) => {
        const { adapter, calls } = build();
        await expect(adapter.executeAction('tablet', action)).rejects.toMatchObject({ code: 'INVALID_ACTION' });
        expect(calls).toHaveLength(0);
      },
    );

    it('gives a page load longer than the default request timeout', async () => {
      const { adapter, calls } = build();
      await adapter.executeAction('tablet', 'load-url', { url: 'https://dayside.test/' });
      expect(calls[0].config.timeout).toBeGreaterThan(20_000);
    });

    it.each([
      [{ status: 401, data: { ok: false, error: 'unauthorized' } }, 'DAYSIDE_ANDROID_AUTH_REJECTED'],
      [{ status: 501, data: { ok: false, error: 'unsupported', reason: 'device owner required' } }, 'DAYSIDE_ANDROID_UNSUPPORTED'],
      [{ status: 400, data: { ok: false, error: 'bad_request' } }, 'DAYSIDE_ANDROID_COMMAND_REJECTED'],
      [{ status: 200, data: { ok: false, error: 'not_installed' } }, 'DAYSIDE_ANDROID_COMMAND_REJECTED'],
      [{ status: 500, data: { ok: false, error: 'internal' } }, 'DAYSIDE_ANDROID_COMMAND_REJECTED'],
      [{ status: 200, data: '<html></html>' }, 'DAYSIDE_ANDROID_INVALID_RESPONSE'],
    ])('maps a device failure to a gateway error code', async (response, code) => {
      const { adapter } = build({ 'POST /device/reboot': response });
      await expect(adapter.executeAction('tablet', 'reboot')).rejects.toMatchObject({
        name: 'DeviceRemoteGatewayError', code,
      });
    });

    it.each([
      [Object.assign(new Error('timeout of 10000ms exceeded'), { code: 'ECONNABORTED' }), 'DAYSIDE_ANDROID_TIMEOUT'],
      [Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }), 'DAYSIDE_ANDROID_UNREACHABLE'],
    ])('maps a transport failure to a gateway error code', async (error, code) => {
      const { adapter, httpClient } = build();
      httpClient.post.mockRejectedValue(error);
      await expect(adapter.executeAction('tablet', 'refresh')).rejects.toMatchObject({ code });
    });

    it.each([
      ['no_kiosk_activity', 'the kiosk window is not open'],
      ['not_in_foreground', 'the kiosk is not in front'],
      ['update_in_progress', 'an update is already running'],
      ['not_ready', 'the device is not ready yet'],
      ['not_a_kiosk', 'nothing on this device would bring a lost kiosk window back'],
      ['kiosk_loss_in_progress', 'the kiosk window is already lost and being brought back'],
      ['another_app_in_front', 'another app (a game) is in front'],
      ['child_active', 'someone touched the screen or played a note in the last 5 minutes'],
      ['just_started', 'the app started less than 5 minutes ago, so it cannot yet tell whether anyone is there'],
      ['no_kiosk_task', 'the kiosk window has no task to remove'],
    ])('says in plain words why the device could not act on a 409 %s', async (word, words) => {
      const { adapter } = build({ 'POST /kiosk/renderer/reset': { status: 409, data: { ok: false, error: word } } });
      const error = await adapter.executeAction('tablet', 'reset-webview').catch(e => e);
      expect(error.code).toBe('DAYSIDE_ANDROID_CONFLICT');
      expect(error.message).toBe(`The kiosk cannot do that right now: ${words}`);
    });

    it('names an unfamiliar 409 word as the device gave it, and never a sentence', async () => {
      const word = build({ 'POST /kiosk/renderer/reset': { status: 409, data: { ok: false, error: 'apk_refused' } } });
      await expect(word.adapter.executeAction('tablet', 'reset-webview')).rejects.toMatchObject({
        code: 'DAYSIDE_ANDROID_CONFLICT', message: 'The kiosk cannot do that right now: apk_refused',
      });
      const sentence = build({ 'POST /kiosk/renderer/reset': { status: 409, data: { ok: false, error: 'page https://private.test/x is busy' } } });
      const error = await sentence.adapter.executeAction('tablet', 'reset-webview').catch(e => e);
      expect(error.message).toBe('The kiosk cannot do that right now');
    });

    it.each([
      [502, 'DAYSIDE_ANDROID_DEPENDENCY_FAILED'],
      [504, 'DAYSIDE_ANDROID_DEVICE_TIMEOUT'],
    ])('maps a device HTTP %i to %s', async (status, code) => {
      const { adapter } = build({ 'POST /kiosk/renderer/reset': { status, data: { ok: false, error: 'page_failed' } } });
      await expect(adapter.executeAction('tablet', 'reset-webview')).rejects.toMatchObject({ code });
    });

    it('refuses home-alias: changing the home app is left to the CLI', async () => {
      const { adapter, calls } = build();
      await expect(adapter.executeAction('tablet', 'home-alias', { enabled: true })).rejects.toMatchObject({ code: 'INVALID_ACTION' });
      expect(calls).toHaveLength(0);
    });

    it('carries the device reason for an unsupported action in the message and on the error', async () => {
      const { adapter } = build({ 'POST /device/reboot': { status: 501, data: { ok: false, error: 'unsupported', reason: 'device owner required' } } });
      const error = await adapter.executeAction('tablet', 'reboot').catch(e => e);
      expect(error.code).toBe('DAYSIDE_ANDROID_UNSUPPORTED');
      expect(error.reason).toBe('device owner required');
      expect(error.message).toContain('device owner required');
    });

    it.each([
      ['restart-app', '/kiosk/restart', Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' })],
      ['restart-app', '/kiosk/restart', Object.assign(new Error('timeout of 10000ms exceeded'), { code: 'ECONNABORTED' })],
      ['reboot', '/device/reboot', Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' })],
      ['reboot', '/device/reboot', Object.assign(new Error('timeout of 10000ms exceeded'), { code: 'ECONNABORTED' })],
    ])('%s: a connection dropped after the request went out is the device doing as asked', async (action, _route, error) => {
      const { adapter, httpClient } = build();
      httpClient.post.mockRejectedValue(error);
      await expect(adapter.executeAction('tablet', action)).resolves.toMatchObject({ accepted: true });
    });

    it.each(['restart-app', 'reboot'])('%s: a connection that was never made is still a failure', async (action) => {
      const { adapter, httpClient } = build();
      httpClient.post.mockRejectedValue(Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }));
      await expect(adapter.executeAction('tablet', action)).rejects.toMatchObject({ code: 'DAYSIDE_ANDROID_UNREACHABLE' });
    });

    it('a dropped connection on any other action is a failure', async () => {
      const { adapter, httpClient } = build();
      httpClient.post.mockRejectedValue(Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }));
      await expect(adapter.executeAction('tablet', 'refresh')).rejects.toMatchObject({ code: 'DAYSIDE_ANDROID_UNREACHABLE' });
    });

    it('error messages never carry the token', async () => {
      const { adapter, httpClient } = build();
      httpClient.post.mockRejectedValue(new Error(`connect ECONNREFUSED ${TOKEN}`));
      const error = await adapter.executeAction('tablet', 'refresh').catch(e => e);
      expect(error.message).not.toContain(TOKEN);
    });
  });

  describe('settings', () => {
    it('readTypedSettings returns the device descriptors with normalised types', async () => {
      const { adapter, calls } = build({
        'GET /settings': json({
          settings: [
            { key: 'webview.startUrl', type: 'string', value: 'https://dayside.test/piano', default: '', overridden: true },
            { key: 'webview.loadTimeoutSec', type: 'int', value: 20 },
            { key: 'debug.execEnabled', type: 'bool', value: false },
            { key: 'update.channel', type: 'enum', value: 'stable' },
            { type: 'string', value: 'no key' },
          ],
        }),
      });

      await expect(adapter.readTypedSettings('tablet')).resolves.toEqual([
        { key: 'webview.startUrl', type: 'string', value: 'https://dayside.test/piano' },
        { key: 'webview.loadTimeoutSec', type: 'integer', value: 20 },
        { key: 'debug.execEnabled', type: 'boolean', value: false },
        { key: 'update.channel', type: 'enum', value: 'stable' },
      ]);
      expect(calls[0]).toMatchObject({ method: 'GET', route: '/settings' });
    });

    it.each([
      ['STRING', 'string'], ['BOOLEAN', 'boolean'], ['INTEGER', 'integer'],
      ['String', 'string'], ['boolean', 'boolean'], ['integer', 'integer'],
      ['bool', 'boolean'], ['int', 'integer'], ['long', 'integer'],
      ['number', 'number'], ['float', 'number'], ['double', 'number'],
    ])('readTypedSettings reads the type %s as %s', async (deviceType, type) => {
      const { adapter } = build({ 'GET /settings': json({ settings: [{ key: 'k', type: deviceType, value: 1 }] }) });
      await expect(adapter.readTypedSettings('tablet')).resolves.toEqual([{ key: 'k', type, value: 1 }]);
    });

    it('readTypedSettings rejects a body without a settings list', async () => {
      const { adapter } = build({ 'GET /settings': json({ settings: 'nope' }) });
      await expect(adapter.readTypedSettings('tablet')).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
    });

    it('writeSetting posts the key and value with its type kept', async () => {
      const { adapter, calls } = build({ 'POST /settings': ({ body }) => json(body) });

      await expect(adapter.writeSetting('tablet', 'debug.execEnabled', true))
        .resolves.toEqual({ ok: true, key: 'debug.execEnabled', value: true });
      await adapter.writeSetting('tablet', 'webview.loadTimeoutSec', 30);

      expect(calls.map(call => call.body)).toEqual([
        { key: 'debug.execEnabled', value: true },
        { key: 'webview.loadTimeoutSec', value: 30 },
      ]);
    });

    it('writeSetting surfaces an unknown setting as a rejected command', async () => {
      const { adapter } = build({ 'POST /settings': { status: 404, data: { ok: false, error: 'unknown_setting' } } });
      await expect(adapter.writeSetting('tablet', 'startURL', 'https://x.test/'))
        .rejects.toMatchObject({ code: 'DAYSIDE_ANDROID_COMMAND_REJECTED' });
    });
  });

  describe('session', () => {
    const deviceSession = {
      rev: 1765300000000,
      for: 'kid-a',
      experience: { kind: 'game', ref: 'pokemon-red', title: 'Pokémon Red' },
      durationMs: 1_800_000,
      remainingMs: 1_200_000,
      startedAt: '2026-12-09T18:00:00.000Z',
      reason: 'Math done',
    };

    it('readSession reads GET /session and passes the session through', async () => {
      const { adapter, calls } = build({ 'GET /session': json({ active: true, session: deviceSession }) });

      await expect(adapter.readSession('tablet')).resolves.toEqual({ active: true, session: deviceSession });
      expect(calls[0]).toMatchObject({ method: 'GET', route: '/session' });
      expect(calls[0].config.headers['X-Dayside-Token']).toBe(TOKEN);
    });

    it('readSession reports a locked device with no session', async () => {
      const { adapter } = build({ 'GET /session': json({ active: false }) });
      await expect(adapter.readSession('tablet')).resolves.toEqual({ active: false, session: null });
    });

    it('readSession fills what the device leaves out with null or empty', async () => {
      const { adapter } = build({ 'GET /session': json({ active: true, session: { rev: 5, for: 'kid-a', experience: { kind: 'video' } } }) });
      await expect(adapter.readSession('tablet')).resolves.toEqual({
        active: true,
        session: {
          rev: 5, for: 'kid-a', experience: { kind: 'video', ref: '', title: '' },
          durationMs: null, remainingMs: null, startedAt: null, reason: '',
        },
      });
    });

    it('readSession rejects an answer without an active flag', async () => {
      const { adapter } = build({ 'GET /session': json({ session: deviceSession }) });
      await expect(adapter.readSession('tablet')).rejects.toMatchObject({ code: 'DAYSIDE_ANDROID_INVALID_RESPONSE' });
    });

    it('startSession posts the contract body to /session and returns the device session', async () => {
      const { adapter, calls } = build({ 'POST /session': json({ session: deviceSession }) });
      const start = {
        rev: 1765300000000,
        for: 'kid-a',
        experience: { kind: 'game', ref: 'pokemon-red', title: 'Pokémon Red' },
        durationMs: 1_800_000,
        reason: 'Math done',
      };

      await expect(adapter.startSession('tablet', start)).resolves.toEqual(deviceSession);
      expect(calls[0]).toMatchObject({ method: 'POST', route: '/session' });
      expect(calls[0].body).toEqual(start);
    });

    it('startSession answers null when the device does not echo the session', async () => {
      const { adapter } = build({ 'POST /session': json({}) });
      await expect(adapter.startSession('tablet', {
        rev: 1, for: 'kid-a', experience: { kind: 'video', ref: 'plex:1', title: 'Film' }, durationMs: 60_000, reason: '',
      })).resolves.toBeNull();
    });

    it('endSession posts the rev to /session/end', async () => {
      const { adapter, calls } = build();
      await expect(adapter.endSession('tablet', { rev: 42 })).resolves.toEqual({ ended: true });
      expect(calls[0]).toMatchObject({ method: 'POST', route: '/session/end' });
      expect(calls[0].body).toEqual({ rev: 42 });
    });

    it.each([
      ['readSession', [], 'GET /session'],
      ['startSession', [{ rev: 1, for: 'kid-a', experience: { kind: 'game', ref: 'g', title: 'G' }, durationMs: 60_000, reason: '' }], 'POST /session'],
      ['endSession', [{ rev: 1 }], 'POST /session/end'],
    ])('%s on a build without the session player is unsupported, with a reason', async (method, args, route) => {
      const { adapter } = build({ [route]: { status: 404, data: { ok: false, error: 'unknown_route', message: route } } });
      const error = await adapter[method]('tablet', ...args).catch(e => e);
      expect(error.code).toBe('DAYSIDE_ANDROID_UNSUPPORTED');
      expect(error.reason).toBe('no session player on this build');
    });

    it('a refused start stays a rejected command', async () => {
      const { adapter } = build({ 'POST /session': { status: 400, data: { ok: false, error: 'stale_rev' } } });
      await expect(adapter.startSession('tablet', {
        rev: 1, for: 'kid-a', experience: { kind: 'game', ref: 'g', title: 'G' }, durationMs: 60_000, reason: '',
      })).rejects.toMatchObject({ code: 'DAYSIDE_ANDROID_COMMAND_REJECTED' });
    });

    it('resolves the device before any session request', async () => {
      const { adapter, calls } = build();
      await expect(adapter.readSession('web-panel')).rejects.toMatchObject({ code: 'NOT_DAYSIDE_ANDROID' });
      expect(calls).toHaveLength(0);
    });
  });

  describe('readLockdown', () => {
    const read = response => build({ 'GET /lockdown': response }).adapter.readLockdown('tablet');
    it('gives the answer as the device said it, and asks nothing else', async () => {
      const { adapter, calls } = build({ 'GET /lockdown': json({ locked: true, mode: 'owner' }) });
      expect(await adapter.readLockdown('tablet')).toEqual({ answer: { ok: true, locked: true, mode: 'owner' } });
      expect(calls.map(call => `${call.method} ${call.route}`)).toEqual(['GET /lockdown']);
    });
    it('says why there is no answer', async () => {
      expect(await read({ status: 401, data: {} })).toEqual({ failure: 'refused' });
      expect(await read({ status: 404, data: { ok: false, error: 'unknown_route' } })).toEqual({ failure: 'missing' });
      expect(await read({ status: 500, data: {} })).toEqual({ answer: null });
      expect(await read(() => { throw Object.assign(new Error('no route'), { code: 'EHOSTUNREACH' }); })).toEqual({ failure: 'silent' });
      expect(await build().adapter.readLockdown('no-token')).toEqual({ failure: 'not-set-up' });
      expect(await build().adapter.readLockdown('no-auth')).toEqual({ failure: 'not-set-up' });
    });
  });

  describe('captureScreenshot', () => {
    it('returns the PNG the device sent', async () => {
      const { adapter, calls } = build({ 'GET /debug/screenshot': { status: 200, data: PNG, headers: { 'content-type': 'image/png' } } });

      const shot = await adapter.captureScreenshot('tablet');

      expect(lastCall(calls)).toMatchObject({ method: 'GET', route: '/debug/screenshot' });
      expect(lastCall(calls).config).toMatchObject({ responseType: 'arraybuffer', timeout: 20_000 });
      expect(shot.buffer.equals(PNG)).toBe(true);
      expect(shot.contentType).toBe('image/png');
      expect(Number.isNaN(Date.parse(shot.capturedAt))).toBe(false);
    });

    it('rejects bytes that are not a PNG', async () => {
      const { adapter } = build({ 'GET /debug/screenshot': { status: 200, data: Buffer.from('GIF89a not a png') } });
      await expect(adapter.captureScreenshot('tablet')).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
    });

    it('rejects an empty body', async () => {
      const { adapter } = build({ 'GET /debug/screenshot': { status: 200, data: Buffer.alloc(0) } });
      await expect(adapter.captureScreenshot('tablet')).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
    });

    it.each([
      ['game_in_front', 'a game (RetroArch) is in front, and only Dayside Station\'s own screens can be captured'],
      ['not_in_front', 'no Dayside Station screen is in front (the screen is off, or another app is open)'],
    ])('says why there is no picture when %s', async (word, words) => {
      const { adapter } = build({ 'GET /debug/screenshot': { status: 409, data: { ok: false, error: word } } });
      await expect(adapter.captureScreenshot('tablet')).rejects.toMatchObject({
        code: 'DAYSIDE_ANDROID_CONFLICT', message: `The kiosk cannot do that right now: ${words}`,
      });
    });
  });

  describe('useHands', () => {
    it('finds a thing by its words and puts a finger on it', async () => {
      const { adapter, calls } = build({ 'POST /debug/eval': json({ result: { name: 'Play', x: 0.5, y: 0.25 } }) });
      expect(await adapter.useHands('tablet', 'touch', { name: 'Play', ms: 800 })).toEqual({ touched: 'Play' });
      expect(lastCall(calls)).toMatchObject({ route: '/debug/touch', body: { from: { x: 0.5, y: 0.25 }, page: true, ms: 800 } });
    });

    it('touches nothing when the page has no such thing, and says what it has', async () => {
      const { adapter, calls } = build({ 'POST /debug/eval': json({ result: { error: 'not_found', names: ['Stop'] } }) });
      await expect(adapter.useHands('tablet', 'touch', { name: 'Play' })).rejects.toThrow('Nothing on the page has that name. On the page: Stop');
      expect(calls.some(call => call.route === '/debug/touch')).toBe(false);
    });

    it('switches test mode on in the page it opened', async () => {
      const { adapter, calls } = build({ 'GET /kiosk/status': json({ startUrl: 'https://dayside.test/screen' }), 'POST /debug/eval': json({ result: true }) });
      expect(await adapter.useHands('tablet', 'open', { path: '/piano', test: true })).toEqual({ opened: '/piano', test: true });
      expect(calls.slice(-2).map(call => call.route)).toEqual(['/kiosk/load', '/debug/eval']);
      expect(lastCall(calls).body.js).toContain('__daysideTestMode');
    });

    it('reads, moves and measures what the page holds', async () => {
      const held = { state: { on: true }, moves: ['stop'] };
      const { adapter, calls } = build({ 'POST /debug/eval': json({ result: held }) });
      expect(await adapter.useHands('tablet', 'state', { machine: 'game' })).toEqual(held);
      expect(await adapter.useHands('tablet', 'move', { machine: 'game', move: 'stop' })).toEqual(held);
      expect(lastCall(calls).body.js).toContain('{"machine":"game","move":"stop"}');
      await adapter.useHands('tablet', 'measure', { seconds: 20 });
      expect(lastCall(calls).body.timeoutMs).toBeGreaterThan(20_000);
      expect(await adapter.useHands('tablet', 'eval', { js: '1 + 1' })).toEqual({ value: held });
      expect(lastCall(calls).body.js).toBe('1 + 1');
    });

    describe('a page that is only looked at', () => {
      const routes = { 'GET /kiosk/status': json({ startUrl: 'https://dayside.test/screen' }), 'POST /debug/rehearse': json({ url: 'x' }), 'POST /debug/rehearse/end': json({ was: true }),
        'POST /debug/eval': json({ result: { settled: true, stopped: ['LIVE lights'] } }), 'GET /debug/rehearse': json({ rehearsing: true, stopped: ['POST /api/v1/a'], answered: ['/api/v1/b'] }) };
      const answers = { '/api/v1/b': { n: 1 } };

      it('says what it tried to change', async () => {
        const { adapter, calls } = build(routes);
        expect(await adapter.useHands('tablet', 'open', { path: '/piano', rehearse: true, answers })).toEqual({ opened: '/piano', settled: true, rehearsal: true, liveStopped: true,
          stopped: ['POST /api/v1/a', 'LIVE lights'], answered: ['/api/v1/b'] });
        expect(calls.find(call => call.route === '/debug/rehearse' && call.body).body).toMatchObject({ url: 'https://dayside.test/piano', answers, script: expect.stringContaining('__daysideStopped') });
        expect(calls.some(call => call.route === '/kiosk/load')).toBe(false);
        expect(await adapter.useHands('tablet', 'home', {})).toEqual({ rehearsal: false, was: true });
      });

      it.each([['its live messages were not stopped', { 'POST /debug/eval': json({ result: { settled: true, stopped: null } }) }, /could not be stopped/],
        ['somebody took the screen', { 'GET /debug/rehearse': json({ rehearsing: false, stopped: [], answered: [] }) }, /Somebody is using/]])('is not left up when %s', async (_why, changed, words) => {
        const { adapter, calls } = build({ ...routes, ...changed });
        await expect(adapter.useHands('tablet', 'open', { path: '/piano', rehearse: true })).rejects.toThrow(words);
        expect(lastCall(calls).route).toBe('/debug/rehearse/end');
      });
    });

    it('says when the app on the device is too old for a command', async () => {
      const { adapter } = build({ 'POST /debug/rehearse/end': { status: 404, data: { ok: false, error: 'unknown_route' } } });
      await expect(adapter.useHands('tablet', 'home', {})).rejects.toMatchObject({ code: 'DAYSIDE_ANDROID_UNSUPPORTED', message: 'The app on this device does not have this command yet. Install its newer version' });
    });

    it('says that a dark screen draws nothing', async () => {
      const { adapter } = build({ 'POST /debug/eval': { status: 408, data: { ok: false, error: 'timeout' } } });
      await expect(adapter.useHands('tablet', 'measure', { seconds: 2 })).rejects.toThrow(/screen is off/);
    });

    it('says why the page has no such thing to move', async () => {
      const { adapter } = build({ 'POST /debug/eval': json({ result: { error: 'The page has no "game"' } }) });
      await expect(adapter.useHands('tablet', 'move', { machine: 'game', move: 'stop' })).rejects.toThrow('The page has no "game"');
    });

    it('opens pages of the station only', async () => {
      const { adapter, calls } = build({ 'GET /kiosk/status': json({ startUrl: 'https://dayside.test/screen' }) });
      expect(await adapter.useHands('tablet', 'open', { path: '/piano/games' })).toEqual({ opened: '/piano/games' });
      expect(lastCall(calls).body).toEqual({ url: 'https://dayside.test/piano/games' });
      expect(calls.some(call => call.route === '/debug/eval')).toBe(false);
      await expect(adapter.useHands('tablet', 'open', { path: '/\\elsewhere.example/' })).rejects.toThrow(/this station/);
    });
  });

  describe('readStatus', () => {
    const table = {
      'GET /kiosk/status': json({
        ready: true,
        currentUrl: 'https://dayside.test/piano',
        startUrl: 'https://dayside.test/piano',
        screenOn: true,
        foreground: 'net.example.kiosk',
        kioskInForeground: true,
        locked: true,
        rendererAlive: true,
        batteryLevel: 88,
        plugged: true,
        ramFreeMb: 512,
        ramTotalMb: 2048,
        wifiSsid: 'home',
        wifiSignalLevel: 4,
      }),
      'GET /status': json({ device: 'piano-tablet', payloadVersion: '1.4.0', shellVersionCode: 7, uptimeMs: 1000, capabilities: ['webview-host'] }),
      'GET /debug/info': json({ device: 'gta4lwifi', model: 'SM-T590', sdkInt: 29 }),
    };

    it('summarises the device under the names the admin console reads', async () => {
      const { adapter } = build(table);

      const status = await adapter.readStatus('tablet');

      expect(status.device).toEqual({ id: 'tablet', name: 'Piano tablet', type: 'tablet', address: 'kiosk.test:8780' });
      expect(status.provider).toBe('dayside-android');
      expect(status.summary).toMatchObject({
        deviceName: 'piano-tablet',
        model: 'SM-T590',
        appVersion: '1.4.0',
        currentUrl: 'https://dayside.test/piano',
        startUrl: 'https://dayside.test/piano',
        screenOn: true,
        batteryLevel: 88,
        plugged: true,
        ssid: 'home',
        wifiSignal: 4,
        ramFree: 512 * 1024 * 1024,
        ramTotal: 2048 * 1024 * 1024,
        kioskLocked: true,
        foregroundPackage: 'net.example.kiosk',
        storageFree: null,
      });
      expect(status.details).toMatchObject({ ready: true, rendererAlive: true, payloadVersion: '1.4.0', sdkInt: 29 });
    });

    it('prefers the shell appVersion over the payload version', async () => {
      const { adapter } = build({
        ...table,
        'GET /status': json({ device: 'piano-tablet', appVersion: '2.1.0', payloadVersion: '1.4.0' }),
      });
      const status = await adapter.readStatus('tablet');
      expect(status.summary.appVersion).toBe('2.1.0');
    });

    it('still answers when only the kiosk status route does', async () => {
      const { adapter } = build({
        'GET /kiosk/status': table['GET /kiosk/status'],
        'GET /status': { status: 500, data: { ok: false, error: 'internal' } },
        'GET /debug/info': { status: 404, data: { ok: false, error: 'unknown_route' } },
      });
      const status = await adapter.readStatus('tablet');
      expect(status.summary).toMatchObject({ screenOn: true, appVersion: null, model: null });
    });

    it('fails when the kiosk status route fails', async () => {
      const { adapter } = build({ 'GET /kiosk/status': { status: 401, data: { ok: false, error: 'unauthorized' } } });
      await expect(adapter.readStatus('tablet')).rejects.toMatchObject({ code: 'DAYSIDE_ANDROID_AUTH_REJECTED' });
    });

    it('fills the display, network and storage tiles from the core status', async () => {
      const { adapter } = build({
        ...table,
        'GET /status': json({
          device: 'tablet', android: '10', orientation: 'landscape', resolution: '1920x1200',
          ipAddress: '10.0.0.170', storageFreeMb: 1024, storageTotalMb: 4096,
        }),
      });
      const { summary } = await adapter.readStatus('tablet');
      expect(summary).toMatchObject({
        androidVersion: '10', orientation: 'landscape', resolution: '1920x1200', ipAddress: '10.0.0.170',
        storageFree: 1024 * 1024 * 1024, storageTotal: 4096 * 1024 * 1024,
      });
    });

    describe('a native-home device', () => {
      const home = extra => json({
        state: 'locked', open: null, session: null,
        front: { activity: 'dev.daysidestation.dayside.cap.nativehome.shell.HomeActivity', notOurs: null },
        lock: { wanted: true, applied: true, lockTaskActive: true, confirmed: true, error: null },
        ...extra,
      });
      const routes = json({ routes: ['GET /home', 'POST /home/lock', 'POST /screen', 'POST /kiosk/load', 'POST /kiosk/foreground', 'POST /kiosk/restart', 'POST /device/reboot'] });

      it.each([
        [{}, 'Locked', null],
        [{ state: 'open', open: { for: 'parent-a', name: 'Dad' } }, 'Open for Dad', null],
        [{ state: 'session', session: { for: 'kid-b', name: 'Kid B', kind: 'space', title: "Kid B's space", remainingMs: 11 * 60_000 + 1, parentHere: true } },
          "Kid B's session", "Kid B's space · 12 min left · a parent is with them"],
        [{ lock: { wanted: true, applied: true, lockTaskActive: true, confirmed: false } }, 'Locked', 'lock not confirmed'],
        [{ lock: { wanted: true, applied: false, error: 'not device owner' } }, 'Not locked', 'lock failed: not device owner'],
        [{ lock: { wanted: false, applied: false } }, 'Lock off', null],
      ])('reads the lock from the home, not the web kiosk: %j', async (state, lockState, lockDetail) => {
        const { adapter } = build({ ...table, 'GET /home': home(state) });
        const { summary, details } = await adapter.readStatus('tablet');
        expect(summary).toMatchObject({ lockState, lockDetail, kioskLocked: null });
        expect(details.home.state).toBe(state.state ?? 'locked');
      });

      it.each([
        [{ activity: 'dev.daysidestation.dayside.cap.widgets.shell.PhoneHomeActivity', notOurs: null }, 'Dayside Station · Phone screens'],
        [{ activity: null, notOurs: 'game_in_front' }, 'RetroArch (a game)'],
        [{ activity: null, notOurs: 'not_in_front' }, 'Not Dayside Station (screen off or another app)'],
      ])('says what is in front: %j', async (front, label) => {
        const { adapter } = build({ ...table, 'GET /home': home({ front }) });
        expect((await adapter.readStatus('tablet')).summary.foregroundPackage).toBe(label);
      });

      it('offers the actions the build has routes for, less the web kiosk ones', async () => {
        const { adapter } = build({ ...table, 'GET /home': home(), 'GET /capabilities': routes });
        const { actions } = await adapter.readStatus('tablet');
        expect(actions).toEqual(['screen-on', 'screen-off', 'restart-app', 'reboot', 'home-lock']);
      });

      it('never offers the kiosk-loss drill on a native-home device, whose front is not the web window', async () => {
        const withDrill = json({ routes: ['GET /home', 'POST /home/lock', 'POST /kiosk/drill/loss'] });
        const { adapter } = build({ ...table, 'GET /home': home(), 'GET /capabilities': withDrill });
        const { actions } = await adapter.readStatus('tablet');
        expect(actions).toEqual(['home-lock']);
      });

      it('still answers when the web kiosk is not in the build', async () => {
        const { adapter } = build({
          'GET /kiosk/status': { status: 404, data: { ok: false, error: 'unknown_route' } },
          'GET /home': home({ state: 'open', open: { for: 'parent-a', name: 'Dad' } }),
        });
        await expect(adapter.readStatus('tablet')).resolves.toMatchObject({ summary: { lockState: 'Open for Dad' } });
      });
    });

    it('keeps every action and the web kiosk lock for a kiosk that has no home', async () => {
      const { adapter } = build({
        ...table,
        'GET /home': { status: 404, data: { ok: false, error: 'unknown_route' } },
        'GET /capabilities': json({ routes: ['POST /kiosk/load', 'POST /lockdown/lock', 'POST /lockdown/unlock'] }),
      });
      const { summary, actions } = await adapter.readStatus('tablet');
      expect(summary.kioskLocked).toBe(true);
      expect(summary).not.toHaveProperty('lockState');
      expect(actions).toEqual(['load-url', 'kiosk-lock', 'kiosk-unlock', 'maintenance-enable', 'maintenance-disable']);
    });

    it('offers every action when the build does not list its routes', async () => {
      const { adapter } = build(table);
      expect((await adapter.readStatus('tablet')).actions).toBeNull();
    });

    it('blanks credential-like fields at any depth', async () => {
      const { adapter } = build({
        ...table,
        'GET /status': json({
          device: 'piano-tablet',
          payload: { version: '1.4.0', updateToken: 'abc', source: { url: 'https://x.test/p.apk', password: 'pw' } },
          peers: [{ name: 'a', secret: 's' }, 'plain'],
        }),
      });
      const { details } = await adapter.readStatus('tablet');
      expect(details.payload).toEqual({ version: '1.4.0', updateToken: null, source: { url: 'https://x.test/p.apk', password: null } });
      expect(details.peers).toEqual([{ name: 'a', secret: null }, 'plain']);
      expect(JSON.stringify(details)).not.toMatch(/abc|"pw"|"s"/);
    });

    it('blanks detail fields whose names look like credentials', async () => {
      const { adapter } = build({
        ...table,
        'GET /status': json({ device: 'piano-tablet', payloadVersion: '1.4.0', pairingToken: 'abc' }),
      });
      const status = await adapter.readStatus('tablet');
      expect(status.details.pairingToken).toBeNull();
    });
  });
});
