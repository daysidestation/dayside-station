import { sessionWorkload } from './parity.mjs';
import { randomBytes } from 'node:crypto';
import { request } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { install, withServer } from './install.mjs';
import { setBrowserPolicy } from '../../../tools/cli/iam-rollout.mjs';

function call(path, cookie, body) {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port: 23114, path: '/api/v1/auth/' + path,
      method: body ? 'POST' : 'GET', signal: AbortSignal.timeout(5000),
      headers: { host: 'default.test:23114', 'content-type': 'application/json', ...(cookie && { cookie }) },
    }, res => {
      let data = '';
      res.setEncoding('utf8').on('data', part => { data += part; }).on('error', reject).on('end', () => {
        let value;
        try { value = JSON.parse(data); } catch { return reject(new Error('Invalid auth response')); }
        resolve({ status: res.statusCode, value, access: value.browserAccess, cookie: res.headers['set-cookie']?.[0]?.split(';')[0] });
      });
    });
    req.on('error', reject);
    req.end(body && JSON.stringify(body));
  });
}

export async function rehearseBridge() {
  const root = mkdtempSync(join(tmpdir(), 'dayside-bridge-'));
  try {
    const password = randomBytes(32).toString('hex');
    const env = await install(root, { bridgePassword: password });
    setBrowserPolicy('on', env.DAYSIDE_DATA_PATH);
    return await withServer(env, async server => {
      for (let i = 0; i < 120; i++) {
        if (server.exitCode !== null || server.signalCode) throw new Error('Bridge boot failed');
        if (await call('context').catch(() => null)) break;
        await delay(1000);
      }
      const login = await call('token', null, { username: 'admin', password });
      if (login.status !== 200 || !login.cookie) throw new Error('Bridge sign-in failed ' + login.status);
      const steps = [];
      for (const mode of ['on', 'off', 'on']) {
        setBrowserPolicy(mode, env.DAYSIDE_DATA_PATH);
        const anonymous = await call('context');
        const owner = await call('context', login.cookie);
        const sessions = await call('sessions', login.cookie);
        const denied = await call('sessions');
        const expected = mode === 'on'
          ? anonymous.access?.signedIn === false && anonymous.access.apps?.length === 0
            && owner.access?.signedIn === true && owner.access.apps?.includes('admin')
            && owner.access.apps.includes('finance') && denied.status === 401
          : anonymous.access === undefined && owner.access === undefined;
        steps.push({ mode, ownerStatus: sessions.status, anonymousStatus: denied.status,
          passed: Boolean(expected && anonymous.status === 200 && owner.status === 200 && sessions.status === 200) });
      }
      const workload = await sessionWorkload(cookie => call('sessions', cookie), login.cookie);
      return { steps, workload, passed: steps.every(s => s.passed) && server.exitCode === null && !server.signalCode };
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
