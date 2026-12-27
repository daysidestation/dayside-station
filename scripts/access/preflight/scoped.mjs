import { randomBytes } from 'node:crypto';
import { atHome } from '../../../tests/_lib/atHome.mjs';
import { sessionWorkload } from './parity.mjs';
import { once } from 'node:events';
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { request } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { WebSocket } from 'ws';
import { readYamlFromPath, saveYamlToPathAtomic } from '#system/utils/FileIO.mjs';
import { foundationGrants } from '#apps/auth/ActionCatalog.mjs';
import { captureRelease } from '#composition/access/releaseInventory.mjs';
import { installedBuild } from '#adapters/auth/InstalledBuild.mjs';
import { publishRelease, setBrowserPolicy } from '../../../tools/cli/iam-rollout.mjs';

export function prepareScoped(env, runtime, build) {
  const root = env.DAYSIDE_DATA_PATH;
  if (env.NODE_ENV !== 'test' || root !== join(env.HOME, 'base/data') || build !== installedBuild()) {
    throw new Error('Expected matching synthetic installation');
  }
  const capture = captureRelease({ ...runtime, build });
  const candidate = runtime.registrations.actions.map(action => action.id);
  // A deliberately narrower synthetic baseline keeps sessions and sensor
  // delivery available while withdrawing the calendar capability.
  const baseline = candidate.filter(id => id !== 'calendar.read');
  const revision = publishRelease(root, { capture, baseline, candidate });
  const path = join(root, 'system/config/auth.yml');
  const auth = readYamlFromPath(path);
  auth.iam.release_revision = revision;
  saveYamlToPathAtomic(path, auth);
  setBrowserPolicy('on', root);
  for (const dir of ['household', 'household-east']) {
    const grants = [...foundationGrants(), ...['calendar.read', 'fitness.sensor.read'].map(action => ({
      action, id: 'probe.' + action, grantee: { kind: 'role', id: 'owner' }, effect: 'allow', scope: 'household',
    }))];
    writeFileSync(join(root, dir, 'auth/access.yml'), JSON.stringify({
      schema: 'household-access/v1', revision: 1, grants,
    }), { flag: 'wx', mode: 0o600 });
  }
}

function call(path, cookie, body, host = 'default.test') {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port: 23114, path: '/api/v1/' + path,
      method: body ? 'POST' : 'GET', signal: AbortSignal.timeout(5000),
      headers: { host, origin: 'https://' + host, ...atHome,
        'content-type': 'application/json', ...(cookie && { cookie }) },
    }, res => {
      let text = '';
      res.setEncoding('utf8').on('data', part => { text += part; }).on('error', reject).on('end', () => {
        let value;
        try { value = JSON.parse(text); } catch { /* no content */ }
        resolve({ status: res.statusCode, value, cookie: res.headers['set-cookie']?.[0]?.split(';')[0] });
      });
    });
    req.on('error', reject);
    req.end(body && JSON.stringify(body));
  });
}

export async function exerciseScoped(env, server, original, secret) {
  const password = randomBytes(32).toString('hex');
  const repair = () => call('auth/claim', null, { username: 'admin', password, secret });
  const reset = await repair();
  const duplicate = await repair();
  const old = await call('auth/session', null, { username: 'admin', password: original });
  const login = await call('auth/session', null, { username: 'admin', password });
  const result = { login: login.status, steps: [],
    repair: { reset: reset.status, replay: duplicate.status, oldLogin: old.status,
      passed: reset.status === 204 && !reset.cookie && duplicate.status === 409 && !duplicate.cookie
        && old.status === 401 && !old.cookie && login.status === 204 && Boolean(login.cookie) } };
  const { cookie } = login;
  if (!cookie || login.status !== 204) return result;
  for (const mode of ['on', 'off', 'on']) {
    setBrowserPolicy(mode, env.DAYSIDE_DATA_PATH);
    const sessions = await call('auth/sessions', cookie);
    const anonymous = await call('auth/sessions');
    const foreign = await call('auth/sessions', cookie, null, 'east.test');
    const calendar = await call('calendar/events', cookie);
    result.steps.push({ mode, sessions: sessions.status, anonymous: anonymous.status,
      foreign: foreign.status, calendar: calendar.status, current: sessions.value?.sessions?.some(s => s.current) === true });
  }
  result.switchVerified = result.steps.every(s => s.sessions === 200 && s.current && s.foreign === 401
    && s.anonymous === 401 && s.calendar === (s.mode === 'off' ? 503 : 200))
    && server.exitCode === null && !server.signalCode;
  result.workload = await sessionWorkload(key => call('auth/sessions', key), cookie);
  const ws = new WebSocket('ws://127.0.0.1:23114/ws', {
    headers: { host: 'default.test', origin: 'https://default.test', cookie },
  });
  const seen = [];
  ws.on('message', raw => {
    const frame = JSON.parse(raw);
    if (frame.topic === 'vibration') seen.push(frame.probe);
  });
  const counts = [];
  try {
    await once(ws, 'open', { signal: AbortSignal.timeout(5000) });
    const ack = once(ws, 'message', { signal: AbortSignal.timeout(5000) });
    ws.send(JSON.stringify({ type: 'bus_command', action: 'subscribe', topic: 'vibration' }));
    await ack;
    for (const i of [1, 2, 3]) {
      if (i === 2) {
        const logout = await call('auth/logout', cookie, {});
        result.logout = logout.status;
        result.revoked = logout.value?.revoked === true;
      }
      server.kill('SIGUSR2');
      const file = join(env.HOME, 'private', 'delivery-' + i);
      for (let j = 0; j < 100 && !existsSync(file); j++) await delay(25);
      counts.push(Number(readFileSync(file, 'utf8')));
    }
    await delay(100);
    result.delivery = { counts, seen };
    result.revocationVerified = JSON.stringify(counts) === '[1,0,0]' && JSON.stringify(seen) === '[1]'
      && result.logout === 200 && result.revoked && (await call('auth/sessions', cookie)).status === 401;
  } catch (error) {
    result.socket = error.message.match(/Unexpected server response: \d+/)?.[0] ?? 'unverified';
  } finally { ws.terminate(); }
  return result;
}
