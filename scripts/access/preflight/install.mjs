import { provisionBroker } from './broker.mjs';
import { randomBytes } from 'node:crypto';
import { appendFileSync, cpSync, existsSync, mkdirSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { hashPassword } from '#system/auth/password.mjs';

// Every scheduled job the app can run, listed but switched off, so the capture sees who runs each.
// The jobs a plain installation can run. configured.mjs adds the ones that need a service set up.
const SHIPPED_JOBS = ['archive-rotation', 'budget', 'calendar-reminders', 'camera-archive', 'camera-ledger', 'clickup', 'course-sequence', 'feed-headlines', 'fitsync', 'foursquare', 
  'freshvideo', 'gcal', 'github', 'gmail', 'goodreads', 'health', 'lastfm', 'letterboxd', 'location-history', 'media-memory-validator', 'piano-lesson-expectations', 
  'piano-mp3', 'piano-png', 'reddit', 'strava', 'todoist', 'weather', 'withings'];
export const jobsFor = ids => [...SHIPPED_JOBS, ...ids].map(id => ({ id, schedule: '0 3 * * *', enabled: false }));

export async function install(root, { bridgePassword, ownerPassword, firstPort = 23113, broker = true, brokerHouseholds } = {}) {
  // The installation is the same on every host: a group-writable umask (0002) makes directories the
  // server's own stores refuse as unsafe, so its answers would differ from a hosted run's.
  process.umask(0o022);
  const [appPort, serverPort, operatorPort, logPort] = [0, 1, 2, 3].map(offset => firstPort + offset);
  for (const port of [appPort, serverPort, operatorPort, logPort]) {
    const listener = createServer().listen(port, '127.0.0.1');
    await once(listener, 'listening');
    await new Promise(resolve => listener.close(resolve));
  }
  const base = join(root, 'base');
  const data = join(base, 'data');
  const privateDir = join(root, 'private');
  mkdirSync(privateDir, { mode: 0o700 });
  mkdirSync(join(base, 'media'), { recursive: true });
  cpSync('__docs/configuration/starter/data', data, { recursive: true });
  cpSync(join(data, 'household'), join(data, 'household-east'), { recursive: true });
  cpSync(join(data, 'users/admin'), join(data, 'users/east'), { recursive: true });
  const east = join(data, 'household-east/household.yml');
  writeFileSync(east, readFileSync(east, 'utf8').replaceAll('admin', 'east'));
  for (const household of ['household', 'household-east']) {
    appendFileSync(join(data, household, 'household.yml'),
      '\nhousehold_id: ' + (household === 'household' ? 'default' : 'east') + '\n');
    const hardware = join(data, household, 'hardware');
    mkdirSync(hardware);
    // Same declared devices on both rosters. Neither header is an authority.
    writeFileSync(join(hardware, 'devices.yml'), 'devices:\n  den: {type: screen}\n  piano: {type: screen}\n');
  }
  for (const user of ['admin', 'east']) {
    const dir = join(data, 'users', user);
    const profile = join(dir, 'profile.yml');
    const text = readFileSync(profile, 'utf8');
    writeFileSync(profile, (user === 'admin' ? text : text.replace(/^username: admin/m, 'username: east')
      .replace(/^household_id: default/m, 'household_id: east')) + '\ntype: owner\nbirthyear: 1980\n');
    mkdirSync(join(dir, 'account'));
    writeFileSync(join(dir, 'account/login.yml'), 'password_hash: ' + await hashPassword(user === 'admin' && (bridgePassword || ownerPassword) || randomBytes(32).toString('hex')) + '\n');
  }
  if (!bridgePassword) {
    writeFileSync(east, readFileSync(east, 'utf8').replace('  - east', '  - east\n  - visitor'));
    mkdirSync(join(data, 'users/visitor'));
    writeFileSync(join(data, 'users/visitor/profile.yml'), JSON.stringify({
      username: 'visitor', household_id: 'east', type: 'child', birthyear: 2016, roles: [],
    }));
  }
  const config = join(data, 'system/config');
  writeFileSync(join(config, 'jobs.yml'), JSON.stringify(jobsFor([])));
  appendFileSync(join(config, 'system.yml'), `\napp:\n  port: ${appPort}\n`);
  writeFileSync(join(config, 'domains.yml'), `domain_mapping:\n  default.test:${serverPort}: default\n  east.test:${serverPort}: east\n  default.test: default\n  east.test: east\n  station.test: default\n`);
  writeFileSync(join(config, 'auth.yml'), JSON.stringify({
    jwt: { secret: randomBytes(32).toString('hex'), issuer: 'dayside-station', expiry: '1h', algorithm: 'HS256' },
    iam: bridgePassword ? undefined : {
      factors: { enabled: true, directory: join(privateDir, 'factors'),
        origins: { 'https://default.test': 'default.test', 'https://east.test': 'east.test' } },
      households: { default: { sessions: 'scoped' }, east: { sessions: 'scoped' } } },
  }));
  if (!bridgePassword && broker) await provisionBroker(data, brokerHouseholds);
  if (bridgePassword) {
    rmSync(join(data, 'household-east'), { recursive: true });
    rmSync(join(data, 'users/east'), { recursive: true });
    writeFileSync(join(config, 'domains.yml'), `domain_mapping:\n  default.test:${serverPort}: default\n`);
  }
  const key = name => {
    const path = join(privateDir, name);
    writeFileSync(path, 'v1_' + randomBytes(32).toString('base64url'), { mode: 0o600 });
    return path;
  };
  return {
    PATH: process.env.PATH, HOME: root, TMPDIR: root, NODE_ENV: 'test',
    DAYSIDE_BASE_PATH: base, DAYSIDE_DATA_PATH: data, DAYSIDE_LOCAL_OPERATOR_ENABLED: bridgePassword ? '0' : '1',
    DAYSIDE_OPERATOR_URL: `http://127.0.0.1:${operatorPort}`, DAYSIDE_OPERATOR_KEY_FILE: key('operator'),
    DAYSIDE_RECOVERY_KEY_FILE: key('recovery'), DAYSIDE_LOGSTORE: `http://127.0.0.1:${logPort}`,
    DAYSIDE_ACCESS_EVIDENCE: join(privateDir, 'observations.json'),
    ...(existsSync('frontend/dist/index.html') && { DAYSIDE_TEST_MOUNT_FRONTEND: '1' }),
  };
}

export async function withServer(env, run, preload = './scripts/access/preflight/bind.cjs', { stdio = 'ignore' } = {}) {
  const server = spawn('python3', ['scripts/access/preflight/isolate.py', preload], {
    env, stdio,
  });
  const closed = new Promise(resolve => server.once('close', resolve));
  try {
    return await run(server);
  } finally {
    server.kill();
    if (!await Promise.race([closed.then(() => true), delay(3000, false, { ref: false })])) server.kill('SIGKILL');
    await closed;
  }
}

export async function withBackend(env, cli, run, preload) {
  return withServer(env, async server => {
    for (let i = 0; i < 120; i++) {
      if (server.exitCode !== null || server.signalCode) throw new Error('Synthetic boot failed');
      const report = cli('preflight');
      if (report.exit === 0) return await run(report.value, server);
      await delay(1000);
    }
    throw new Error('Synthetic boot timed out');
  }, preload);
}
