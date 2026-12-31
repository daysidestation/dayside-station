// @vitest-environment node
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import WebSocket from 'ws';
import { expect, it, onTestFinished } from 'vitest';
import { BACKGROUND_SERVICES } from '#apps/auth/backgroundService.mjs';
import { hashPassword } from '#system/auth/password.mjs';
import yaml from 'js-yaml';
import { atHome } from '../../../_lib/atHome.mjs';
import { install, withServer } from '../../../../scripts/access/preflight/install.mjs';
import { setBrowserPolicy, setWarningMode } from '../../../../tools/cli/iam-rollout.mjs';

const firstPort = 23213;
const port = firstPort + 1;
const host = 'default.test:' + port;


function call(path, { cookie, body, key, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path: '/api/v1' + path, method: body ? 'POST' : 'GET',
      headers: { host, 'content-type': 'application/json', ...(cookie && { cookie }), ...(key && { authorization: 'Bearer ' + key }), ...headers } }, res => {
      let raw = '';
      res.setEncoding('utf8').on('data', part => { raw += part; }).on('end', () => resolve({ status: res.statusCode, raw, cookie: res.headers['set-cookie']?.[0]?.split(';')[0] }));
    });
    req.on('error', reject);
    req.end(body && JSON.stringify(body));
  });
}

const files = dir => readdirSync(dir, { withFileTypes: true, recursive: true }).filter(entry => entry.isFile())
  .map(entry => join(entry.parentPath, entry.name)).filter(file => statSync(file).size >= 0).sort();

it('a house without IAM keeps working in warning mode and logs what enforcement would refuse', async () => {
  const root = mkdtempSync(join(tmpdir(), 'dayside-warning-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const password = 'p'.repeat(24);
  const env = await install(root, { bridgePassword: password, firstPort });
  const data = env.DAYSIDE_DATA_PATH;
  // A signed-in household member has a session but no Admin app grant.
  const roster = join(data, 'household/household.yml');
  const home = yaml.load(readFileSync(roster, 'utf8'));
  writeFileSync(roster, yaml.dump({ ...home, users: [...home.users, 'resident'] }));
  const memberDir = join(data, 'users/resident');
  mkdirSync(join(memberDir, 'account'), { recursive: true });
  writeFileSync(join(memberDir, 'profile.yml'), yaml.dump({
    username: 'resident', household_id: 'default', type: 'user', birthyear: 1985, roles: ['member'],
  }));
  writeFileSync(join(memberDir, 'account/login.yml'), yaml.dump({ password_hash: await hashPassword(password) }));
  // Warnings leave the protection setting alone, whichever way it is set.
  for (const policy of ['off', 'on']) {
    setBrowserPolicy(policy, data);
    for (const warnings of ['on', 'off', 'on']) {
      expect(setWarningMode(warnings, data)).toBe(warnings);
      expect(setBrowserPolicy('status', data)).toBe(policy);
    }
  }
  // Issue service keys before enforcement with the command an operator runs.
  const issue = async id => {
    const file = join(root, id + '.key');
    await promisify(execFile)(process.execPath, ['tools/cli/service-key.cli.mjs', 'issue', id, '--out', file], { env });
    return readFileSync(file, 'utf8').trim();
  };
  const key = await issue('content-filter-worker');
  const operator = await issue('device-operator');
  const atStation = { origin: 'https://' + host, ...atHome };
  writeFileSync(join(data, 'household/hardware/devices.yml'), 'devices:\n  den: {type: screen, fleet: true}\n'
    + '  pocket: {type: phone, fleet: true, content_control: {provider: phone-inbox}}\n');
  // Instruct reads its learners from School.
  mkdirSync(join(data, 'household/school'), { recursive: true });
  writeFileSync(join(data, 'household/school/school.yml'), yaml.dump({ enabled: true, learners: ['resident'], teachers: ['admin'] }));
  const token = 'pocket-token-' + 'q'.repeat(24);
  mkdirSync(join(data, 'household/auth'), { recursive: true });
  writeFileSync(join(data, 'household/auth/dayside-android.yml'), 'pocket: {token: ' + token + '}\n');
  const file = join(root, 'server.log');
  const out = openSync(file, 'w');
  const log = () => readFileSync(file, 'utf8').replace(/\x1b\[[0-9;]*m/g, '').split('\n')
    .map(line => /(iam\.warning\.\w+) (\{.*\})/.exec(line)).filter(Boolean).map(([, event, value]) => ({ event, ...JSON.parse(value) }));
  await withServer(env, async server => {
    for (let i = 0; i < 120 && !await call('/auth/context').catch(() => null); i += 1) {
      if (server.exitCode !== null) throw new Error('The house did not start');
      await delay(500);
    }
    const { cookie } = await call('/auth/token', { body: { username: 'admin', password } });
    expect(cookie).toBeTruthy();
    const member = await call('/auth/token', { body: { username: 'resident', password } });
    expect(member.status).toBe(200);
    expect(JSON.parse((await call('/auth/context', { cookie: member.cookie })).raw).user)
      .toMatchObject({ sub: 'resident', roles: ['member'] });
    // Instruct's parent side opens with the administrator sign-in alone, lessons included.
    expect((await call('/instruct/enrollments')).status).toBe(401);
    expect((await call('/instruct/enrollments', { cookie: member.cookie })).status).toBe(403);
    const enrollments = await call('/instruct/enrollments', { cookie });
    expect(enrollments.status, enrollments.raw).toBe(200);
    expect(enrollments.raw).toContain('resident');
    expect((await call('/instruct/sessions', { cookie: member.cookie })).status).toBe(403);
    expect((await call('/instruct/sessions', { cookie })).status).toBe(200);
    const access = files(data).filter(path => /access|membership|iam|audit/.test(path));
    for (const path of ['/device/config', '/health/day', '/calendar/events', '/admin/features', '/finance/accounts']) {
      // Admin and Finance are already behind a sign-in here, and stay there.
      expect((await call(path)).status, path).toBe(/admin|finance/.test(path) ? 401 : 200);
      expect((await call(path, { cookie })).status, path).toBe(200);
    }
    // The mode names this state on the installed Admin router, behind the same sign-in.
    expect((await call('/admin/access/mode')).status).toBe(401);
    expect(JSON.parse((await call('/admin/access/mode', { cookie })).raw)).toMatchObject({ mode: 'warn', live: 'on', enforce: { ready: false } });
    expect((await call('/admin/access/mode', { body: { mode: 'off' } })).status).toBe(401);
    expect(JSON.parse((await call('/admin/access/mode', { cookie, body: { mode: 'warn' } })).raw)).toEqual({ mode: 'warn' });
    expect(setBrowserPolicy('status', data)).toBe('on');
    expect((await call('/content-filter/jobs/claim', { key, body: { owner: 'worker' } })).status).toBeLessThan(400);
    expect((await call('/calendar/events', { key })).status).toBe(200);
    // A phone that shows its own token is ready. One that shows none is let in only today.
    const phone = { 'x-dayside-device': 'fleet:pocket' };
    const logs = { events: [{ event: 'app.started' }] };
    for (const headers of [{ ...phone, authorization: 'Bearer ' + token }, phone]) {
      expect((await call('/device/pocket/commands?wait=0', { headers })).status).toBe(204);
      expect((await call('/client-log', { headers, body: logs })).status).toBe(202);
    }
    expect((await call('/client-log', { headers: { ...phone, authorization: 'Bearer guess' }, body: logs })).status).toBe(401);
    // A screen paired from Admin before enforcement, with the owner's ordinary sign-in.
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const ask = async (path, body) => JSON.parse((await call('/device/station/' + path, { body, headers: atStation })).raw);
    const mine = { publicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64') };
    const { code } = await ask('pair', mine);
    const pairing = { screenId: 'den', code, areas: [{ id: 'home', act: false }] };
    expect((await call('/admin/access/workloads/pair', { body: pairing })).status).toBe(401);
    expect((await call('/admin/access/workloads/pair', { cookie, body: pairing, headers: { origin: 'http://' + host } })).status).toBe(200);
    const { challenge } = await ask('challenge', { credentialId: (await ask('pair', mine)).paired.credentialId });
    const { credential } = await ask('session', { challenge, signature: sign('sha256', Buffer.from(challenge), privateKey).toString('base64') });
    const { origin: _origin, ...page } = atStation;
    const screen = { cookie: '__Host-dayside_station=' + credential, headers: page };
    // In Warn the network grants sysadmin to the loopback peer. That grant, the
    // screen's pairing and an ordinary user's sign-in must all stop at the router.
    const command = options => call('/fleet/den/commands', { ...options, body: { action: 'reload', interrupt: true } });
    for (const caller of [{}, { cookie: member.cookie }, screen, { key: credential }, { key }]) {
      const reply = await command(caller);
      expect(reply.status).toBe(401);
      expect(JSON.parse(reply.raw)).toEqual({ ok: false, error: 'operator_required' });
    }
    // Only an operator reaches the device capability check. This invented
    // screen has no command transport, so nothing is sent.
    for (const caller of [{ cookie }, { key: operator }]) {
      const permitted = await command(caller);
      expect(permitted.status).toBe(422);
      expect(JSON.parse(permitted.raw).state).toBe('unsupported');
    }
    for (const path of ['/home/weather', '/health/day']) expect((await call(path, screen)).status, path).toBeLessThan(400);
    // A proxy that does not say for whom it asks: the visitor counts as outside, unless its own paired key says which screen it is.
    const { 'x-forwarded-for': _chain, 'x-real-ip': _visitor, ...unnamed } = page;
    expect((await call('/health/day', { headers: unnamed })).status).toBe(401);
    expect((await call('/health/day', { cookie: '__Host-dayside_station=invalid', headers: unnamed })).status).toBe(401);
    expect((await call('/health/day', { ...screen, headers: unnamed })).status).toBeLessThan(400);
    // Nobody at home is refused in Warn: a screen by its name alone, a page without one, a member signed in.
    for (const caller of [{ headers: { ...page, 'x-dayside-device': 'fleet:den' } }, { headers: page }, { headers: page, cookie: member.cookie }]) {
      for (const path of ['/device/activities?version=1', '/device/den/activities?version=1', '/device/den/meetings/zoom', '/home/weather', '/economy/events?context=piano', '/earnings/rewards', '/learning/preparation', ...caller.cookie ? [] : ['/health/day', '/calendar/events', '/device/config']]) {
        const reply = await call(path, caller);
        expect([401, 403], path + ' ' + reply.status + ' ' + reply.raw.slice(0, 120)).not.toContain(reply.status);
      }
    }
    // Its owner, signed in on it, is judged as themselves.
    expect((await call('/home/events', { headers: page, cookie: screen.cookie + '; ' + cookie })).status).toBeLessThan(400);
    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { host } });
    await new Promise((resolve, reject) => socket.once('open', resolve).once('error', reject));
    socket.send(JSON.stringify({ type: 'bus_command', action: 'subscribe', topics: ['device-state:den', 'media:queue'] }));
    await delay(1000);
    socket.close();
    // Entering warn saved the policy the judge proposed, once, before the first request. Judging
    // itself leaves no policy, member list or audit entry behind. The new records
    // are the existing Admin check's own, for the owner who opened it, read and set the mode and paired a screen.
    const added = files(data).filter(path => /access|membership|iam|audit/.test(path) && !access.includes(path));
    expect(added).toEqual(Array(4).fill(expect.stringContaining('/auth/audit/')));
    for (const path of added) expect(readFileSync(path, 'utf8')).toContain('action: admin.enter');
    // The access model describes the same rules the judge uses, to the owner and nobody else.
    for (const path of ['/model', '/operations', '/search?query=den', '/principals/screen/den', '/refusals']) {
      expect((await call('/admin/access' + path)).status, path).toBe(401);
      expect((await call('/admin/access' + path, screen)).status, path).toBe(401);
    }
    const read = async path => JSON.parse((await call('/admin/access' + path, { cookie })).raw);
    // Nothing listens where this house's log store is named, and the page that asks is told so.
    expect(await read('/refusals?since=3d')).toMatchObject({ available: false, reason: 'log_store_unreachable', since: '3d', kinds: [] });
    // Each warning names its caller and its operation by the ids the model's own pages answer to.
    const named = log().filter(entry => entry.event === 'iam.warning.would_refuse' && entry.callerId);
    expect(named.map(entry => entry.callerKind).sort()).toEqual(expect.arrayContaining(['person', 'screen', 'service']));
    for (const entry of named) {
      expect((await call(`/admin/access/principals/${entry.callerKind}/${entry.callerId}`, { cookie })).status, entry.callerId).toBe(200);
      expect((await call('/admin/access/operations/' + encodeURIComponent(entry.operationId), { cookie })).status, entry.operationId).toBe(200);
    }
    const model = await read('/model');
    expect(model).toMatchObject({
      mode: 'warn', live: 'on', liveState: 'judged', policyRevision: 1, policySaved: true, rosterSaved: false, invalid: 0, invalidContracts: [], reasons: {},
      counts: { people: 2, screens: 1, services: Object.keys(BACKGROUND_SERVICES).length, roles: 3 },
      unchecked: { routes: expect.any(Number), withoutRule: expect.any(Number), undeclared: expect.any(Number), reasons: {} },
    });
    expect(model.unchecked.withoutRuleRoutes).toHaveLength(Math.min(100, model.unchecked.withoutRule));
    // This installation has unbound provider and webhook prefixes. Counts
    // describe its mounted methods, not those of the scoped CI installation.
    expect(model.unchecked.undeclaredRoutes).toHaveLength(Math.min(100, model.unchecked.undeclared));
    expect(model.unchecked.undeclaredRoutes).toContainEqual({
      id: null, method: 'ACL', path: '/api/v1/proxy/plex{/*splat}',
      selectorCount: 1,
      selectors: [{ id: null, owner: '__backend', surfaceId: 'unattributed-http', variant: '' }],
    });
    expect(model.counts.views).toBeGreaterThan(100);
    expect(model.counts.apis).toBeGreaterThan(1000);
    expect(await read('/principals/screen/den')).toMatchObject({ kind: 'screen', paired: true, areas: [{ id: 'home', act: false }] });
    const weather = (await read('/operations?query=' + encodeURIComponent('GET /api/v1/home/weather'))).items[0];
    const { callers } = await read('/operations/' + encodeURIComponent(weather.id));
    expect(callers.screens).toEqual([{ id: 'den', via: { area: 'home', kind: 'view' } }]);
    expect(callers.people).toEqual([{ id: 'admin', via: { kind: 'role', id: 'owner', pattern: '*' } }]);
    const claim = (await read('/operations?query=' + encodeURIComponent('POST /api/v1/content-filter/jobs/claim'))).items[0];
    expect((await read('/operations/' + encodeURIComponent(claim.id))).callers.services)
      .toEqual([{ id: 'content-filter-worker', via: { entry: 'POST /content-filter/jobs/claim' } }]);
    const fleet = (await read('/operations?query=' + encodeURIComponent('POST /api/v1/fleet/:id/commands'))).items[0];
    expect((await read('/operations/' + encodeURIComponent(fleet.id))).callers.services)
      .toEqual([{ id: 'device-operator', via: { entry: 'POST /fleet/:id/commands' } }]);
    // Admin's policy routes read that saved policy, for the owner and nobody else.
    const policyFile = join(data, 'household/auth/access.yml');
    expect(access).toContain(policyFile);
    const seeded = readFileSync(policyFile, 'utf8');
    expect(seeded).toContain('seeded from profiles and declared defaults');
    expect((await call('/admin/access')).status).toBe(401);
    expect((await call('/admin/access', screen)).status).toBe(401);
    expect((await call('/admin/access/preview', { body: { revision: 1, candidate: { householdId: 'default' } } })).status).toBe(401);
    expect((await call('/admin/access/activate', { body: { revision: 1, digest: 'none' } })).status).toBe(401);
    expect(await read('')).toMatchObject({ revision: 1, mode: 'warn', policySaved: true, canChange: true, catalogAvailable: true,
      history: [{ kind: 'published', oldRevision: 0, newRevision: 1, note: 'seeded from profiles and declared defaults' }] });
    expect(readFileSync(policyFile, 'utf8')).toBe(seeded);
    expect(setBrowserPolicy('status', data)).toBe('on');
    // Reading it saves no policy and no member list.
    expect(files(data).filter(path => /access|membership|iam/.test(path) && !/audit/.test(path) && !access.includes(path))).toEqual([]);
  }, undefined, { stdio: ['ignore', out, out] });

  const rows = log();
  expect(rows[0]).toMatchObject({ event: 'iam.warning.started', policy: 'ready', members: 2 });
  const refused = rows.filter(entry => entry.event === 'iam.warning.would_refuse');
  const about = (route, caller) => refused.find(entry => entry.route === route && entry.caller === caller);
  for (const [route, permission] of [['GET /api/v1/health/day', 'nutrition.history'], ['GET /api/v1/calendar/events', 'calendar.read']]) {
    expect(about(route, 'nobody signed in')).toMatchObject({ permission, reason: 'sign_in_required' });
  }
  // The owner holds all four, so signing in is all that is missing. Requests refused today are not news.
  for (const path of ['health/day', 'calendar/events']) expect(about('GET /api/v1/' + path, 'member'), path).toBeUndefined();
  expect(refused.filter(entry => /admin|finance/.test(entry.route))).toEqual([]);
  // The owner may use the screens. A caller with no session needs to sign in or be an
  // enrolled device, and enrolling as a shared screen would not open this list.
  expect(about('GET /api/v1/device/config', 'member')).toBeUndefined();
  expect(about('GET /api/v1/device/config', 'nobody signed in')).toMatchObject({
    reason: 'sign_in_or_enrolled_device_required', screenArea: null });
  // Its own calls are ready for enforcement, and anything else is named.
  expect(refused.filter(entry => entry.caller === 'service')).toEqual([expect.objectContaining({
    route: 'GET /api/v1/calendar/events', device: 'content-filter-worker', reason: 'not_on_the_service_list' })]);
  // The paired screen has its own area and nothing more.
  expect(refused.filter(entry => entry.caller === 'screen').map(({ route, reason, device }) => [route, reason, device ?? null])).toEqual([
    ['GET /api/v1/health/day', 'not_open_to_this_screen', 'den']]);
  expect(JSON.stringify(rows)).not.toContain(key);
  expect(JSON.stringify(rows)).not.toContain(operator);
  expect(JSON.stringify(rows)).not.toContain(token);
  expect(refused.filter(entry => entry.device === 'fleet:pocket').map(({ route, reason }) => [route, reason]).sort()).toEqual([
    ['GET /api/v1/device/:deviceId/commands', 'needs_enrolled_device_or_service'],
    ['POST /api/v1/client-log', 'needs_enrolled_device_or_service']]);
  expect(about('WS connect', 'nobody signed in')).toMatchObject({ reason: 'sign_in_or_enrolled_device_required' });
  expect(refused.filter(entry => entry.route.startsWith('WS subscribe'))).toEqual([
    expect.objectContaining({ route: 'WS subscribe device-state', reason: 'sign_in_or_enrolled_device_required' }),
    expect.objectContaining({ route: 'WS subscribe media', reason: 'sign_in_or_enrolled_device_required' })]);
  expect(rows.filter(entry => ['iam.warning.judge_failed', 'iam.warning.unavailable'].includes(entry.event))).toEqual([]);
  // A person is named by member id, as the caller's id and nowhere else.
  expect(refused.filter(entry => entry.callerKind === 'person').map(entry => entry.callerId)).toEqual(expect.arrayContaining(['admin']));
  expect(JSON.stringify(rows.map(({ callerId: _callerId, ...rest }) => rest))).not.toContain('admin"');
  expect(refused.filter(entry => entry.callerKind === 'anonymous' || entry.callerKind === 'program').map(entry => entry.callerId ?? null)
    .filter(id => id !== null)).toEqual([]);
}, 180_000);
