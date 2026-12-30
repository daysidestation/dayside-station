#!/usr/bin/env node
/**
 * Holds one disposable installation up, as a house runs today (the policy switch on,
 * warnings on, no pinned release, today's sign-in), so the Access view can be walked
 * against a real server. Invented data, loopback only, outbound connections denied.
 *
 *   node scripts/access/e2e/serve.mjs --state /tmp/access-e2e/state.json
 *
 * The state file names the port, the data directory, the server's output and the
 * invented callers' passwords. Stop it with SIGTERM; it removes everything it made.
 * One installation at a time on a host: never beside `npm run access:differential`.
 */
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { setPriority, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { installationIdentity, verifyInstallation } from './startup.mjs';
import { createInstallation, withInstallation } from '../differential/run.mjs';

const { values } = parseArgs({ options: { state: { type: 'string' }, keep: { type: 'boolean', default: false } } });
if (!values.state) throw new Error('Usage: serve.mjs --state <file>');
if (existsSync('.env') || process.platform !== 'linux') throw new Error('Requires a clean Linux checkout');
if (!existsSync('frontend/dist/index.html')) throw new Error('Build the frontend first: frontend/dist is missing');
try { setPriority(15); } catch { /* not permitted to change it */ }

const startup = installationIdentity();
const root = mkdtempSync(join(tmpdir(), 'dayside-access-e2e-'));
let server = null;
let stop;
const stopped = new Promise(resolve => { stop = resolve; });
process.on('SIGINT', stop).on('SIGTERM', stop);
try {
  const installation = await createInstallation(root);
  const { env, port, data, secrets } = installation;
  // The starter is the made-up demo household, and the demo has a shell of its own. A house has neither.
  rmSync(join(data, 'demo-seed.marker'), { force: true });
  // Supervision treats a browser as a kiosk to be paired before any page opens. This house does not use it.
  rmSync(join(data, 'household/supervision/config.yml'), { force: true });
  // A display name that is not the id, so a warning can be seen to carry the id alone.
  for (const id of Object.keys(secrets.passwords)) {
    const profile = join(data, 'users', id, 'profile.yml');
    const saved = readFileSync(profile, 'utf8');
    if (saved.trimStart().startsWith('{')) writeFileSync(profile, JSON.stringify({ ...JSON.parse(saved), display_name: `Invented Name Of ${id}` }));
  }
  const log = join(root, 'private/server.log');
  // The server's own event file: one JSON event a line, with its time.
  const events = join(env.DAYSIDE_BASE_PATH, 'media/logs/backend.log');
  env.DAYSIDE_E2E_LOG = events;
  // The refusals are read from the server's own output once this file exists.
  env.DAYSIDE_E2E_LOGSTORE_SWITCH = join(root, 'private/logstore-on');
  env.NODE_OPTIONS += ' --import=./scripts/access/e2e/logstore.mjs';
  const out = openSync(log, 'a');
  try {
    await withInstallation(installation, async child => {
      server = child;
      verifyInstallation(startup);
      mkdirSync(dirname(values.state), { recursive: true });
      // Written new, so the mode holds: it names the invented callers' passwords and keys.
      rmSync(values.state, { force: true });
      writeFileSync(values.state, JSON.stringify({
        ...startup, pid: process.pid, serverPid: child.pid, root, port, data, log, events, logStoreSwitch: env.DAYSIDE_E2E_LOGSTORE_SWITCH,
        host: 'default.test', env, passwords: secrets.passwords, services: secrets.services,
        screens: Object.fromEntries(Object.entries(secrets.screens).map(([id, { credentialId, privateKey }]) =>
          [id, { credentialId, privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }) }])),
      }, null, 2), { mode: 0o600 });
      console.log(JSON.stringify({ ready: true, port, serverPid: child.pid, root }));
      await Promise.race([stopped, new Promise(resolve => child.once('close', resolve))]);
    }, { stdio: ['ignore', out, out] });
  } finally { closeSync(out); }
} catch (error) {
  console.error('access e2e installation could not run: ' + error.message);
  process.exitCode = 2;
} finally {
  server?.kill('SIGKILL');
  rmSync(values.state, { force: true });
  if (values.keep) console.error('Kept ' + root); else rmSync(root, { recursive: true, force: true });
}
