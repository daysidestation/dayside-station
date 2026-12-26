/**
 * The runner: builds, starts and removes synthetic installations. This is the control
 * plane behind verbumDei. A server only signs a permit for one installation; the runner
 * checks it and does the work, as ordinary processes on this machine.
 *
 * It never touches a deployment. Every folder it uses is one it has just created.
 */
import { spawnSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { appendFileSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import yaml from 'js-yaml';
import { installedBuild } from '#adapters/auth/InstalledBuild.mjs';
import { captureRelease } from '#composition/access/releaseInventory.mjs';
import { checkSurfaceCoverage, inventoryCatalog } from '#composition/access/surfaceCatalog.mjs';
import { signToken, verifyToken } from '#system/auth/jwt.mjs';
import { isTestEnvironment, writeSyntheticMarker } from '#system/boot/syntheticFence.mjs';
import { publishRelease, setBrowserPolicy } from '../../tools/cli/iam-rollout.mjs';
import { install, withBackend, withServer } from '../access/preflight/install.mjs';
import { composeFor, lintCompose } from './compose.mjs';
import { harnessClient } from './client.mjs';

const ISSUER = 'dayside-harness';
const PORTS = 6;

async function freePorts() {
  for (let attempt = 0; attempt < 50; attempt++) {
    const first = 24000 + Math.floor(Math.random() * 700) * PORTS;
    const servers = [];
    try {
      for (let port = first; port < first + PORTS; port++) {
        const server = createServer().listen(port, '127.0.0.1');
        servers.push(server);
        await once(server, 'listening');
      }
      return first;
    } catch { /* taken: try another block */ } finally {
      await Promise.all(servers.map(server => new Promise(resolve => server.close(resolve))));
    }
  }
  throw new Error('No free ports');
}

/** A token for one run: a principal, some roles, this installation and an end. */
export function mintRunToken(installation, { roles, principal = 'harness', runId = 'run-' + randomUUID().slice(0, 8), lifetimeMs = 30 * 60_000, now = Date.now() }) {
  const token = signToken({ kind: 'run', ins: installation.installationId, run: runId, sub: principal, roles,
    iat: Math.floor(now / 1000), exp: Math.floor((now + lifetimeMs) / 1000) }, installation.key, { issuer: ISSUER, algorithm: 'HS256' });
  return { runId, token };
}

// The rehearsal files hold two households, and a server with two answers nothing before
// its rollout is reviewed. A test run needs one.
function keepOneHousehold(dataDir, port) {
  for (const path of ['household-east', 'users/east', 'users/visitor']) rmSync(join(dataDir, path), { recursive: true, force: true });
  const config = join(dataDir, 'system/config');
  const auth = JSON.parse(readFileSync(join(config, 'auth.yml'), 'utf8'));
  // Keep the private factor store created for this installation. Only the
  // second household and its sign-in origin have gone away.
  delete auth.iam.households.east;
  delete auth.iam.factors.origins['https://east.test'];
  writeFileSync(join(config, 'auth.yml'), JSON.stringify(auth));
  writeFileSync(join(config, 'domains.yml'), yaml.dump({ domain_mapping: { [`default.test:${port}`]: 'default', 'default.test': 'default' } }));
}

/** Builds a cold-start installation from the starter files and invented people. */
export async function createInstallation({ name = 'run', configure = () => {} } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), `dayside-test-${name}-`)));
  try {
    const firstPort = await freePorts();
    const env = await install(root, { firstPort, brokerHouseholds: ['default'] });
    keepOneHousehold(join(root, 'base/data'), firstPort + 1);
    const installationId = `${name}-${randomBytes(4).toString('hex')}`;
    const key = 'h1_' + randomBytes(32).toString('base64url');
    const keyFile = join(root, 'private/harness');
    writeFileSync(keyFile, key + '\n', { mode: 0o600, flag: 'wx' });
    writeSyntheticMarker(join(root, 'base/data'), { installationId, key });
    const harnessPort = firstPort + 4;
    Object.assign(env, { DAYSIDE_ENV: 'test', ENABLE_CRON: 'true', TZ: 'UTC', DAYSIDE_IAM_CONTRACTS: '1',
      DAYSIDE_HARNESS_URL: `http://127.0.0.1:${harnessPort}`, DAYSIDE_HARNESS_KEY_FILE: keyFile });
    const dataDir = join(root, 'base/data');
    await configure({ dataDir, write: (path, value) => writeFileSync(join(dataDir, path), yaml.dump(value)),
      append: (path, text) => appendFileSync(join(dataDir, path), text), read: path => yaml.load(readFileSync(join(dataDir, path), 'utf8')) });
    const compose = composeFor({ installationId, root, port: firstPort + 1 });
    const problems = lintCompose(compose, { root });
    if (problems.length) throw new Error('Generated compose file broke its rules: ' + problems.join('; '));
    writeFileSync(join(root, 'compose.yml'), compose);
    return { name, installationId, root, env, key, dataDir, composeFile: join(root, 'compose.yml'),
      url: `http://127.0.0.1:${firstPort + 1}`, host: `default.test:${firstPort + 1}`, harnessUrl: env.DAYSIDE_HARNESS_URL };
  } catch (error) {
    rmSync(root, { recursive: true, force: true });
    throw error;
  }
}

/** Starts it, waits until it answers, and hands over a client. It is stopped afterwards. */
export function withInstallation(installation, work, { timeoutMs = 240_000 } = {}) {
  return withServer(installation.env, async server => {
    const client = harnessClient(installation);
    const until = Date.now() + timeoutMs;
    for (;;) {
      if (server.exitCode !== null || server.signalCode) throw new Error('The test installation did not start');
      if (await client.ready()) break;
      if (Date.now() > until) throw new Error('The test installation did not answer in time');
      await delay(500);
    }
    return work(client, server);
  }, './scripts/harness/outbound.cjs');
}

/**
 * Turns full enforcement on. The server runs once to list what it has installed, and that
 * list becomes the reviewed release. From the next start every route needs its permission.
 */
export async function enforceAccess(installation) {
  const { env, dataDir } = installation;
  const file = join(dataDir, 'system/config/auth.yml');
  const pin = revision => {
    const auth = yaml.load(readFileSync(file, 'utf8'));
    auth.iam.release_revision = revision;
    writeFileSync(file, yaml.dump(auth));
  };
  // One household installs its route rules only when a release is pinned. No release matches
  // this name, so the app stays closed while the operator command lists the rules.
  pin('capture');
  const cli = (...args) => {
    const { status, stdout } = spawnSync(process.execPath, ['tools/cli/identity-access.cli.mjs', ...args],
      { env, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
    return { exit: status, value: status === 0 ? JSON.parse(stdout) : null };
  };
  const { runtime, policy } = await withBackend(env, cli, () => ({
    runtime: cli('surface-inventory').value, policy: cli('starter-policy').value,
  }), './scripts/harness/outbound.cjs');
  const { mounted, registrations, opaque } = runtime;
  const operations = registrations.actions.map(action => action.id);
  const capture = captureRelease({ ...runtime, build: installedBuild() });
  if (!capture.ready) {
    // Everything here is invented, so the names may be shown. A real report hides them.
    const coverage = checkSurfaceCoverage({ catalog: inventoryCatalog(registrations), mounted, opaque });
    const open = Object.entries(coverage).filter(([, rows]) => Array.isArray(rows) && rows.length)
      .map(([why, rows]) => `${why}: ${rows.slice(0, 10).map(row => [row.channel, row.operation, row.reason].filter(Boolean).join(' ')).join(', ')}`);
    const hint = env.DAYSIDE_TEST_MOUNT_FRONTEND ? '' : ' Build the frontend first: frontend/dist is missing.';
    throw new Error('The installation is not ready for enforcement. ' + open.join('; ') + hint);
  }
  const revision = publishRelease(dataDir, { capture, baseline: operations, candidate: operations });
  pin(revision);
  writeFileSync(join(dataDir, 'household/auth/access.yml'), yaml.dump({ schema: 'household-access/v1', revision: 1, ...policy.household }));
  setBrowserPolicy('on', dataDir);
}

export function removeInstallation({ root }) {
  if (!/\/dayside-test-[a-z0-9-]+-[A-Za-z0-9]{6}$/.test(root)) throw new Error('Not a test installation');
  rmSync(root, { recursive: true, force: true });
}

/**
 * One installation building another. The permit comes from the parent's server, where IAM
 * decided it. The parent must be a test installation, and what it builds always is one.
 */
export function createRunner({ parent }) {
  const used = new Set();
  return {
    async provision(permit, options) {
      const claims = verifyToken(permit, parent.key, { issuer: ISSUER, algorithms: ['HS256'] });
      if (!isTestEnvironment(parent.env.DAYSIDE_ENV) || claims?.kind !== 'installation' || claims.ins !== parent.installationId
          || typeof claims.jti !== 'string' || used.has(claims.jti)) throw new Error('This permit is not valid here');
      used.add(claims.jti);
      return createInstallation({ ...options, name: claims.name });
    },
  };
}
