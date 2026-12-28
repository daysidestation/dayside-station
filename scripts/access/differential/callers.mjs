/**
 * Who sends the differential requests: invented people, screens, services and a phone.
 * Each is set up the way a house sets it up before enforcement (profiles, pair-ahead
 * screen keys, service keys), so the same data serves both runs.
 */
import { generateKeyPairSync, randomBytes, randomUUID, sign } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { DataService } from '#adapters/persistence/files/DataService.mjs';
import { BACKGROUND_SERVICES } from '#apps/auth/backgroundService.mjs';
import { SHARED_SCREEN_AREAS } from '#apps/auth/sharedScreen.mjs';
import { createDefaultAuthenticationConfiguration } from '#apps/auth/defaultAuthenticationConfiguration.mjs';
import { hashPassword } from '#system/auth/password.mjs';
import { createAccountFactors } from '#composition/access/accountFactors.mjs';
import { INSTALLED_STATE_GATES_POLICY } from '#composition/modules/installedStateGatesPolicy.mjs';
import { createMembershipRuntime } from '#composition/access/memberships.mjs';
import { atHome } from '../../../tests/_lib/atHome.mjs';
import { createScreenKeys } from '../../../tools/cli/screen-key.cli.mjs';
import { createServiceKeys } from '../../../tools/cli/service-key.cli.mjs';
import { KioskSessionAuthority } from '../../../__app_modules/household/supervision/server/adapters/KioskSessionAuthority.mjs';

const HOUSEHOLD = 'default';
const HOST = 'default.test';
export const PHONE = 'handset';
export const UNPAIRED = 'screen-unpaired';

// `admin` is the starter's owner. The others are added to the roster.
export const people = {
  owner: { id: 'admin' },
  admin: { id: 'steward', profile: { type: 'user', birthyear: 1982, roles: ['admin', 'household-admin'] } },
  member: { id: 'resident', profile: { type: 'user', birthyear: 1985, roles: ['member'] } },
  // A child has a profile and a password today. The new sign-in gives a child no account.
  child: { id: 'junior', profile: { type: 'child', birthyear: 2016, roles: ['member'] } },
};
export const screenFor = area => 'screen-' + area;
const serviceCaller = id => 'service-' + id;
/** Every caller a request may name in `as`. */
export const CALLERS = Object.freeze([
  ...Object.keys(people), ...SHARED_SCREEN_AREAS.map(screenFor), UNPAIRED,
  ...Object.keys(BACKGROUND_SERVICES).map(serviceCaller), 'service-outside',
  'phone-token', 'phone-no-token', 'anonymous', 'owner-elsewhere',
]);
// A key that is real, used for calls no service list holds.
const OUTSIDE = 'eink-panels';

const configFor = data => ({
  getDataDir: () => data, getDefaultHouseholdId: () => HOUSEHOLD, getAllHouseholdIds: () => [HOUSEHOLD],
  householdExists: id => id === HOUSEHOLD, getHouseholdPath: path => join(data, 'household', path),
});
const dataServiceFor = data => new DataService({ configService: configFor(data) });

/** Writes the callers into a disposable installation. Returns what each needs to prove itself. */
export async function provisionCallers(env) {
  const data = env.DAYSIDE_DATA_PATH;
  if (env.NODE_ENV !== 'test' || data !== join(env.HOME, 'base/data')) throw new Error('Synthetic installation required');
  const write = (path, value) => {
    const file = join(data, path + '.yml');
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(value));
  };
  const secrets = { passwords: {}, screens: {}, services: {}, phone: 'p_' + randomBytes(24).toString('base64url') };
  // One manual statement for the owner to record and retract. No gate depends on it.
  const gates = INSTALLED_STATE_GATES_POLICY;
  write('household/state-gates/config', {
    ...gates, policy_revision: gates.policy_revision + 1,
    publishers: { ...gates.publishers, 'manual-attestation': { description: 'Differential' } },
    claim_types: { ...gates.claim_types, 'sample.finished': {
      schema_version: 1, value: { type: 'boolean' }, subject_kinds: ['learner'], period_kinds: ['occurrence'],
      accepted_publishers: ['manual-attestation'], visibility: 'subscriber',
    } },
  });
  for (const { id, profile } of Object.values(people)) {
    secrets.passwords[id] = randomBytes(24).toString('hex');
    if (profile) write(`users/${id}/profile`, { version: '1.0', username: id, household_id: HOUSEHOLD, display_name: id, ...profile });
    write(`users/${id}/account/login`, { password_hash: await hashPassword(secrets.passwords[id]) });
  }
  const roster = join(data, 'household/household.yml');
  const others = Object.values(people).filter(person => person.profile).map(person => '  - ' + person.id).join('\n');
  writeFileSync(roster, readFileSync(roster, 'utf8').replace(/^(\s*)- admin\s*$/m, match => match + '\n' + others));
  // The house network gives the kiosk role, as in a house that has not been enrolled.
  const auth = join(data, 'system/config/auth.yml');
  const { jwt } = JSON.parse(readFileSync(auth, 'utf8'));
  writeFileSync(auth, JSON.stringify({ ...createDefaultAuthenticationConfiguration(jwt.secret), jwt }));

  const screens = [...SHARED_SCREEN_AREAS.map(screenFor), UNPAIRED];
  const devicesFile = join(data, 'household/hardware/devices.yml');
  let devices = {};
  try { devices = JSON.parse(readFileSync(devicesFile, 'utf8')).devices ?? {}; } catch { /* the starter's own list is replaced */ }
  write('household/hardware/devices', { devices: { ...devices,
    ...Object.fromEntries(screens.map(id => [id, { type: 'screen', fleet: true }])),
    [PHONE]: { type: 'phone', owner: people.owner.id, content_control: { provider: 'phone-inbox' } } } });
  write('household/auth/dayside-android', { [PHONE]: { host: '127.0.0.1', token: secrets.phone } });

  const dataService = dataServiceFor(data);
  const screenKeys = createScreenKeys({ dataService, householdId: HOUSEHOLD, screens: () => screens });
  for (const area of SHARED_SCREEN_AREAS) {
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const { credentialId } = await screenKeys.pair(screenFor(area), {
      publicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'), areas: [{ id: area, act: true }] });
    secrets.screens[screenFor(area)] = { credentialId, privateKey };
  }
  // The supervision stop sample targets child-public before the school samples run.
  // Give the existing school station its own scope so that stop stays in effect.
  const school = screenFor('school');
  const supervision = JSON.parse(readFileSync(join(data, 'household/supervision/config.yml'), 'utf8'));
  supervision.scopes.school = [school];
  supervision.devices.push({ id: school, required_capabilities: ['browser'] });
  write('household/supervision/config', supervision);
  const credential = randomBytes(32).toString('hex');
  const authConfig = JSON.parse(readFileSync(join(data, 'household/auth/supervision.yml'), 'utf8'));
  authConfig.devices = { ...authConfig.devices, [school]: { credential } };
  write('household/auth/supervision', authConfig);
  const kiosk = new KioskSessionAuthority({ ...authConfig, householdId: HOUSEHOLD, clock: { now: Date.now }, makeId: randomUUID });
  secrets.schoolKiosk = (await kiosk.issue({ deviceId: school, credential })).token;
  const serviceKeys = createServiceKeys({ dataService, householdId: HOUSEHOLD });
  for (const id of Object.keys(BACKGROUND_SERVICES)) secrets.services[id] = (await serviceKeys.issue(id)).credential;
  return secrets;
}

const { TOTP, Secret } = createRequire(new URL('../../../__backend/src/app.mjs', import.meta.url))('otpauth');
const code = secret => new TOTP({ secret: Secret.fromBase32(secret) }).generate();

/** Where the second factors are kept: beside the data, never in it. */
export const factorSettings = env => ({ enabled: true, directory: join(env.HOME, 'private', 'factors'), origins: { ['https://' + HOST]: HOST } });

/**
 * Gives the owner and the admin a second factor. The enforcing stack opens the
 * administration area only to a session that showed one, and the judge assumes it.
 * `cli` is the operator's command, with the server running.
 */
export async function enrolFactors({ env, cli, secrets }) {
  const data = env.DAYSIDE_DATA_PATH;
  const dataService = dataServiceFor(data);
  const { directory } = createMembershipRuntime({ configService: configFor(data), dataService });
  const factors = createAccountFactors({ config: factorSettings(env), directory, dataRoot: data });
  secrets.factors = {};
  for (const as of ['owner', 'admin']) {
    const claim = cli('factor-enrollment', '--household', HOUSEHOLD, '--person', people[as].id);
    if (claim.exit !== 0) throw new Error(`${as} could not be given a second factor`);
    const ceremony = { householdId: HOUSEHOLD, method: 'totp', browserId: 'differential-' + as, origin: 'https://' + HOST, purpose: 'enroll' };
    const setup = await factors.begin({ ...ceremony, authorization: claim.value.claim });
    await factors.finish({ ...ceremony, ceremonyId: setup.ceremonyId, response: code(setup.options.secret) });
    secrets.factors[as] = setup.options.secret;
  }
}

/** One request to the disposable server, from a caller at home. Resolves with the status and the cookies it set. */
export function send(port, { method = 'GET', path, headers = {}, body }) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const req = request({ host: '127.0.0.1', port, path, method, signal: AbortSignal.timeout(30000),
      headers: { host: HOST, ...atHome, ...(payload && { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) }), ...headers },
    }, res => {
      let text = '';
      res.setEncoding('utf8').on('data', part => { if (text.length < 65536) text += part; }).on('error', reject).on('end', () => {
        let value;
        try { value = JSON.parse(text); } catch { /* not every answer is JSON */ }
        resolve({ status: res.statusCode, value, cookie: res.headers['set-cookie']?.[0]?.split(';')[0] ?? null });
      });
    });
    req.on('error', reject);
    req.end(payload);
  });
}

const browser = { origin: 'https://' + HOST, 'sec-fetch-site': 'same-origin' };

/**
 * Signs each caller in, the way that stack expects. `mode` is `legacy` or `enforcing`.
 * Returns `headersFor(as)`, which may sign a screen in again: its session lasts five minutes.
 */
export async function signIn({ mode, port, secrets }) {
  const call = (path, body, headers = browser) => send(port, { method: 'POST', path: '/api/v1/' + path, body, headers });
  const cookies = {};
  // The password, then the code: the sign-in the administration area asks for.
  async function withFactor(as, id) {
    const start = { purpose: 'sign-in', method: 'totp', username: id, password: secrets.passwords[id] };
    for (let turn = 0; turn < 2; turn += 1) {
      const asked = await call('auth/factors/session/options', start);
      if (!asked.value?.ceremonyId || !asked.cookie) throw new Error(`${as} was not asked for a code (${asked.status})`);
      const answer = await call('auth/factors/session/finish',
        { purpose: 'sign-in', ceremonyId: asked.value.ceremonyId, response: code(secrets.factors[as]) }, { ...browser, cookie: asked.cookie });
      if (answer.cookie) return answer.cookie;
      // A code works once. The one used to enrol may still be the current one.
      await new Promise(done => setTimeout(done, 31_000));
    }
    throw new Error(`${as} could not sign in with a code`);
  }
  for (const [as, { id }] of Object.entries(people)) {
    if (mode === 'enforcing' && secrets.factors?.[as]) {
      cookies[as] = await withFactor(as, id);
      continue;
    }
    // A child cannot sign in once accounts are enforced, and is then whoever uses the page.
    const answer = await call(mode === 'legacy' ? 'auth/token' : 'auth/session', { username: id, password: secrets.passwords[id] });
    if (answer.cookie) cookies[as] = answer.cookie;
    else if (as !== 'child' || mode === 'legacy') throw new Error(`${as} could not sign in (${answer.status})`);
  }
  const stations = new Map();
  async function station(id) {
    const held = stations.get(id);
    if (held && Date.now() - held.at < 120_000) return held.cookie;
    const { credentialId, privateKey } = secrets.screens[id];
    const asked = await call('device/station/challenge', { credentialId });
    if (!asked.value?.challenge) throw new Error(`${id} got no challenge (${asked.status})`);
    const signature = sign('sha256', Buffer.from(asked.value.challenge), privateKey).toString('base64');
    const session = await call('device/station/session', { challenge: asked.value.challenge, signature });
    if (!session.value?.credential) throw new Error(`${id} could not sign in (${session.status})`);
    const cookie = '__Host-dayside_station=' + session.value.credential;
    stations.set(id, { cookie, at: Date.now() });
    return cookie;
  }
  // The browser heartbeat expires after five seconds. Refresh before school requests.
  async function liveSchoolHeaders(id) {
    const schoolHeaders = { ...browser, cookie: await station(id), 'x-dayside-device': id, 'x-kiosk-session': secrets.schoolKiosk };
    const bootstrap = await send(port, { path: '/api/v1/supervision/bootstrap', headers: schoolHeaders });
    if (!Number.isSafeInteger(bootstrap.value?.commandRevision)) throw new Error(`school kiosk got no supervision revision (${bootstrap.status})`);
    const acknowledgement = await send(port, { method: 'POST', path: '/api/v1/supervision/consumer-ack', headers: schoolHeaders,
      body: { protocol: 2, blocked: false, commandRevision: bootstrap.value.commandRevision } });
    if (!acknowledgement.value?.acknowledged) throw new Error(`school kiosk could not acknowledge enforcement (${acknowledgement.status})`);
    // The ACK starts asynchronous reconciliation.
    const until = Date.now() + 4000;
    do {
      const permit = await send(port, { path: '/api/v1/supervision/access?activityId=school%3Aworkspace', headers: schoolHeaders });
      if (permit.value?.allowed === true) return schoolHeaders;
      if (permit.value?.reason !== 'SUPERVISION_ENFORCEMENT_UNAVAILABLE') {
        throw new Error(`school supervision refused access (${permit.status}, ${permit.value?.reason ?? 'no permit'})`);
      }
      await new Promise(done => setTimeout(done, 50));
    } while (Date.now() < until);
    throw new Error('school browser acknowledgement was not reconciled');
  }
  return async function headersFor(as) {
    if (!CALLERS.includes(as)) throw new Error('Unknown caller: ' + as);
    // The owner's own session, at an address this household does not answer to.
    if (as === 'owner-elsewhere') return { ...browser, host: 'elsewhere.test', origin: 'https://elsewhere.test', cookie: cookies.owner };
    if (as in people) return { ...browser, ...(cookies[as] && { cookie: cookies[as] }) };
    if (as === 'anonymous') return browser;
    if (as === screenFor('school')) return liveSchoolHeaders(as);
    if (as === UNPAIRED) return { ...browser, 'x-dayside-device': UNPAIRED };
    if (as.startsWith('screen-')) return { ...browser, cookie: await station(as), 'x-dayside-device': as };
    if (as === 'phone-token') return { 'x-dayside-device': 'fleet:' + PHONE, authorization: 'Bearer ' + secrets.phone };
    if (as === 'phone-no-token') return { 'x-dayside-device': 'fleet:' + PHONE };
    const service = as === 'service-outside' ? OUTSIDE : as.slice('service-'.length);
    return { authorization: 'Bearer ' + secrets.services[service] };
  };
}
