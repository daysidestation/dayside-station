import { generateKeyPairSync, sign, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Agent, request } from 'node:http';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { DataService } from '#adapters/persistence/files/DataService.mjs';
import { YamlServiceCredentialStore, NodeServiceCredentialSecrets } from '#adapters/auth/YamlServiceCredentialStore.mjs';
import { ServiceCredentialRegistry } from '#apps/auth/ServiceCredentialRegistry.mjs';
import { sharedScreenGrants } from '#apps/auth/sharedScreen.mjs';
import { createMembershipRuntime } from '#composition/access/memberships.mjs';
import { atHome } from '../../../tests/_lib/atHome.mjs';

const householdId = 'default';
const stationId = 'den';
const credentialId = 'den-station';
const participantId = 'visitor';
const origin = 'https://station.test';

function call(agent, path, body, credential) {
  return new Promise((resolve, reject) => {
    const req = request({
      agent, host: '127.0.0.1', port: 23114, path: '/api/v1/' + path,
      signal: AbortSignal.timeout(10000), method: body ? 'POST' : 'GET',
      headers: { host: 'station.test', origin, ...atHome, 'content-type': 'application/json',
        ...(credential && { cookie: '__Host-dayside_station=' + credential }) },
    }, response => {
      const socket = response.socket;
      let raw = '';
      response.setEncoding('utf8').on('data', part => { raw += part; }).on('error', reject).on('end', () => {
        let value;
        try { value = JSON.parse(raw); } catch { /* Refusals may be text. */ }
        resolve({ status: response.statusCode, value, socket, cache: response.headers['cache-control'] });
      });
    });
    req.on('error', reject);
    req.end(body && JSON.stringify(body));
  });
}

async function pair(agent, claim) {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const input = { claim, publicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64') };
  const redeemed = await call(agent, 'device/station/redeem', input);
  if (redeemed.status !== 200 || redeemed.value?.id !== stationId || redeemed.value?.householdId !== householdId) {
    throw new Error('Station redeem ' + redeemed.status);
  }
  const replay = await call(agent, 'device/station/redeem', input);
  if (replay.status !== 401) throw new Error('Unexpected claim replay status ' + replay.status);
  const asked = await call(agent, 'device/station/challenge', { credentialId });
  const challenge = asked.value?.challenge;
  if (!challenge) throw new Error('Station challenge ' + asked.status);
  const signature = sign('sha256', Buffer.from(challenge), privateKey).toString('base64');
  const session = await call(agent, 'device/station/session', { challenge, signature });
  if (!session.value?.credential) throw new Error('Station session ' + session.status);
  return { credential: session.value.credential, version: redeemed.value.version };
}

async function visit(send, reader, revision, data) {
  const eventId = 'visit';
  const payload = JSON.stringify({ purpose: 'dayside.activity', stationId, hostId: householdId, activityId: 'fitness',
    proof: 'verified', participantId, eventId, revision, expiresAt: Date.now() + 45000, heartRate: 120 });
  const signature = sign(null, Buffer.from(payload), reader.privateKey).toString('base64url');
  const seat = 'fitness/activity/seat';
  const forged = await send(seat, { payload: payload.replace('"heartRate":120', '"heartRate":121'), signature });
  const issued = await send(seat, { payload, signature });
  const seatId = issued.value?.seatId;
  if (forged.status !== 403 || !seatId) return false;
  const wrong = await send('fitness/activity', { seatId, eventId: 'other' });
  const result = await send('fitness/activity', { seatId, eventId });
  const replay = await send('fitness/activity', { seatId, eventId });
  const link = result.value?.groupReceipt;
  if (wrong.status !== 403 || !link || replay.value?.groupReceipt !== link || result.value.personalReceipt) return false;
  const db = new DatabaseSync(join(data, 'system/auth/activities/receipts.sqlite'), { readOnly: true });
  try {
    const rows = db.prepare('SELECT * FROM activity_group JOIN activity_personal USING(link)').all();
    const [row] = rows;
    return rows.length === 1 && row.link === link && row.hostId === householdId && row.homeId === 'east'
      && row.activityId === 'fitness' && row.personId === participantId && row.bpm === 120 && row.reward === 1;
  } finally { db.close(); }
}

// Provision only the disposable tree. The installed process independently
// redeems the one-use claim, validates each proof and reopens the credential store.
export async function prepareStations(env) {
  const data = env.DAYSIDE_DATA_PATH;
  if (env.NODE_ENV !== 'test' || data !== join(env.HOME, 'base/data')) throw new Error('Synthetic installation required');
  const configService = {
    getDataDir: () => data, getDefaultHouseholdId: () => householdId,
    getAllHouseholdIds: () => [householdId, 'east'], householdExists: id => [householdId, 'east'].includes(id),
    getHouseholdPath: (path, id) => join(data, id === householdId ? 'household' : 'household-east', path),
  };
  const dataService = new DataService({ configService });
  const { directory, delegation } = createMembershipRuntime({ configService, dataService });
  const member = directory.member('east', participantId);
  const state = delegation.snapshot();
  if (!member?.active || member.ageClass !== 'child' || directory.member(householdId, participantId)
      || !state?.homes.some(home => home.householdId === 'east' && home.personIds.includes(participantId))) {
    throw new Error('Missing imported visitor');
  }
  const reader = generateKeyPairSync('ed25519');
  const readerKey = reader.publicKey.export({ type: 'spki', format: 'pem' });
  for (const id of configService.getAllHouseholdIds()) {
    if (!dataService.household.writeAtomic('auth/room-activities', {
      fitness: { gates: [], rewards: id === 'east' }, ...(id === 'east' && { readerKey }),
    }, id)) throw new Error('Activity policy unavailable');
  }
  const share = { personId: participantId, homeId: 'east', hostId: householdId, memberRevision: member.revision,
    action: 'use', resource: 'fitness', expiresAt: Date.now() + 300000 };
  if (!delegation.update(state, state.revision, { id: 'fixture' }, { shares: [...(state.shares ?? []), share] }).ok) {
    throw new Error('Visitor delegation failed');
  }
  // Activity reports have their own list of devices, read at start.
  if (!dataService.household.writeAtomic('hardware/device-activity', { version: 1, publishers: [stationId], readers: [] }, householdId)) {
    throw new Error('Activity list unavailable');
  }
  const proof = readFileSync(env.DAYSIDE_OPERATOR_KEY_FILE);
  const ctx = { householdId, proof };
  const registry = new ServiceCredentialRegistry({
    repository: new YamlServiceCredentialStore({ dataService, householdIds: configService.getAllHouseholdIds }),
    secrets: new NodeServiceCredentialSecrets(), now: Date.now,
    runManagementAuthorized(input, effect) {
      if (input.householdId !== householdId || input.credentialId !== credentialId || !['issue', 'revoke'].includes(input.operation)
          || !timingSafeEqual(input.ctx.proof, readFileSync(env.DAYSIDE_OPERATOR_KEY_FILE))) throw new Error('Invalid fixture authority');
      return effect();
    },
  });
  // The grants Admin gives a paired screen, plus two apps the shared TV and piano checks need.
  const paired = sharedScreenGrants(stationId, [{ id: 'fitness', act: true }, { id: 'home', act: false }]);
  const grants = paired.concat([['room.view', 'party-games'], ['room.view', 'piano']].map(([action, id]) => ({ id: action + '-' + id, action, scope: 'resource',
      grantee: { kind: 'device', id: stationId }, resource: { type: 'app', id } })));
  const { credential: claim } = await registry.issue({ ctx, householdId, credentialId,
    kind: 'device', id: stationId, usages: ['station'], grants });

  return async function probe() {
    const agent = new Agent({ keepAlive: true, maxSockets: 1 });
    try {
      const { credential, version } = await pair(agent, claim);
      const send = (path, body) => call(agent, path, body, credential);
      const tv = 'screens/den/apps/party-games';
      const piano = 'piano/display-config';
      const anonymous = await call(agent, tv);
      const room = await send(tv);
      const wrong = await send('screens/other/apps/party-games');
      const admin = await send('admin');
      const wall = await send('home/weather');
      const wallRefusals = await Promise.all(['finance/data/daytoday', 'health/daily', 'home/ha/state/fixture', 'list/plex/1'].map(path => send(path)));
      const report = { protocol: 'device-activities.v1', action: 'open', slot: 'browser', instanceId: 'fixture' };
      const own = await send('device/den/activities?version=1', report);
      const other = await send('device/other/activities?version=1', report);
      const seen = { wall: wall.status, refusals: wallRefusals.map(answer => answer.status), own: own.status, other: other.status };
      const first = await send(piano);
      const visited = await visit(send, reader, delegation.snapshot().revision, data);
      const refreshed = await send(piano);
      const displayed = response => response.status === 200 && !!response.value?.parsed && response.cache?.includes('no-store');
      await registry.revoke({ ctx, householdId, credentialId, expectedVersion: version });
      const revoked = await send(piano);
      const blocked = await send(tv);
      const shared = ![401, 403].includes(wall.status) && wallRefusals.every(answer => answer.status === 403)
        && own.status === 200 && Boolean(own.value?.lease) && other.status === 403;
      if (!shared) process.stderr.write('shared-screen ' + JSON.stringify(seen) + '\n');
      return {
        'shared-tv': anonymous.status === 401 && room.status === 200 && room.value?.stationId === stationId
          && room.value.householdId === householdId && room.value.appId === 'party-games'
          && wrong.status === 403 && admin.status === 403,
        // The weather itself is not configured here. Reaching the handler is what counts.
        'shared-screen': shared,
        'idle-piano': Boolean(displayed(first) && displayed(refreshed)),
        'visiting-child': visited && !directory.member(householdId, participantId),
        'station-revoked': Boolean(displayed(refreshed) && refreshed.socket === revoked.socket
          && revoked.status === 401 && blocked.status === 401 && !revoked.value?.parsed && !blocked.value?.stationId),
      };
    } finally { agent.destroy(); }
  };
}
