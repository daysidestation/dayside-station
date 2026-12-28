#!/usr/bin/env node
/**
 * Measures the warning judge against the enforcing stack.
 *
 * One disposable installation of invented data, on loopback, with outbound connections
 * denied. It runs twice on the same data: first as a house runs today, with warnings on,
 * and then promoted to enforcement. The same requests go to both. A request where the
 * judge's verdict and the enforcing answer differ is reported, and the run exits 0 only
 * when every difference is listed in known.json. __docs/reference/iam/warning-mode.md
 *
 * Run one at a time, on Linux, from a checkout with a built frontend and no .env file.
 */
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { setPriority, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import yaml from 'js-yaml';
import { installedBuild } from '#adapters/auth/InstalledBuild.mjs';
import { captureRelease } from '#composition/access/releaseInventory.mjs';
import { checkSurfaceCoverage, inventoryCatalog } from '#composition/access/surfaceCatalog.mjs';
import { publishRelease, setBrowserPolicy, setWarningMode } from '../../../tools/cli/iam-rollout.mjs';
import { configureEverything } from '../preflight/configured.mjs';
import { install, withBackend, withServer } from '../preflight/install.mjs';
import { command } from '../rehearse-installed.mjs';
import { CALLERS, enrolFactors, factorSettings, provisionCallers, send, signIn } from './callers.mjs';
import { compare, exitCode, unusedKnown } from './compare.mjs';
import { requestTag, reviewVerdict, samplesRefusal, verdictReader } from './verdicts.mjs';
import { requests } from './requests.mjs';
import { compareOwnSet, countAttempts, displayMarker, measureOwnSet, readOwnSet, setExitCode, withMeasuredServer } from './ownSet.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const PORTS = 5;

async function freePorts() {
  for (let attempt = 0; attempt < 50; attempt++) {
    const first = 28400 + Math.floor(Math.random() * 300) * PORTS;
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

/** A house as it runs today: one household, today's sign-in, the policy switch on and warnings on. */
export async function createInstallation(root) {
  const firstPort = await freePorts();
  const env = await install(root, { ownerPassword: randomBytes(24).toString('hex'), firstPort, brokerHouseholds: ['default'] });
  const data = env.DAYSIDE_DATA_PATH;
  const config = join(data, 'system/config');
  // The rehearsal files hold two households, and a server with two cannot run today's checks:
  // it answers nothing until a release is pinned. Today's house has one.
  for (const path of ['household-east', 'users/east', 'users/visitor']) rmSync(join(data, path), { recursive: true, force: true });
  // The operator needs scoped sign-in, which this house gets at its promotion.
  env.DAYSIDE_LOCAL_OPERATOR_ENABLED = '0';
  // Mount every feature, so each area has routes to ask for. Nothing answers at its addresses.
  configureEverything(env);
  const system = join(config, 'system.yml');
  const displayPort = firstPort + 4;
  writeFileSync(system, readFileSync(system, 'utf8').replace('"displayPort":23117', `"displayPort":${displayPort}`));
  writeFileSync(join(config, 'domains.yml'), yaml.dump({ domain_mapping: { [`default.test:${firstPort + 1}`]: 'default', 'default.test': 'default' } }));
  const secrets = await provisionCallers(env);
  setBrowserPolicy('on', data);
  setWarningMode('on', data);
  env.DAYSIDE_IAM_CONTRACTS = '1';
  env.DAYSIDE_DIFFERENTIAL_VERDICTS = join(root, 'private/verdicts.jsonl');
  writeFileSync(env.DAYSIDE_DIFFERENTIAL_VERDICTS, '');
  env.NODE_OPTIONS = ((env.NODE_OPTIONS ?? '') + ' --import=./scripts/access/differential/tap.mjs').trim();
  return { env, data, port: firstPort + 1, displayPort, secrets };
}

let running = null;
/** Starts the server, waits until it answers, and stops it afterwards. */
export function withInstallation({ env, port }, work, { stdio, timeoutMs = 600_000 } = {}) {
  return withServer(env, async server => {
    running = server;
    const until = Date.now() + timeoutMs;
    for (;;) {
      if (server.exitCode !== null || server.signalCode) throw new Error('The installation did not start');
      const answer = await send(port, { path: '/api/v1/auth/context' }).catch(() => null);
      // While the backend loads, the listener answers 503.
      if (answer && answer.status < 500) break;
      if (Date.now() > until) throw new Error('The installation did not answer in time');
      await delay(1000);
    }
    try { return await work(server); } finally { running = null; }
  }, './scripts/access/preflight/bind.cjs', { stdio });
}

const verdicts = { allow: 'allow', refuse: 'refuse', unchecked: 'unchecked', failed: 'unchecked' };

/** Sends the set, one at a time, so a verdict without a tag can only belong to the request before it. */
async function sendAll({ installation, mode, set }) {
  const { port, secrets, env } = installation;
  const headersFor = await signIn({ mode, port, secrets });
  const file = env.DAYSIDE_DIFFERENTIAL_VERDICTS;
  const fresh = verdictReader(() => readFileSync(file, 'utf8'));
  const rows = [];
  for (const trial of set) {
    const { id, as, method, path, body, replayBody = body } = trial;
    const app = requestTag(trial);
    const headers = { ...await headersFor(as), referer: `https://default.test/${app}` };
    fresh();
    let status, code;
    try {
      const answer = await send(port, { method, path: '/api/v1' + path, headers, body: mode === 'legacy' ? body : replayBody });
      status = answer.status;
      // The refusal's own word, when it gave one. It explains a difference and decides nothing.
      const word = answer.value?.code ?? answer.value?.error ?? answer.value?.reason;
      code = status >= 400 && typeof word === 'string' ? word.slice(0, 60) : null;
    } catch (error) {
      rows.push({ id, status: 599, verdict: 'unchecked', reason: 'no_answer_' + (error.code ?? error.name) });
      continue;
    }
    if (mode !== 'legacy') { rows.push({ id, status, code }); continue; }
    // A refusal sample is a separate read-only judgment in this disposable run.
    const sample = samplesRefusal(trial, status);
    let observed;
    for (let waited = 0; (status < 400 || sample) && !observed && waited < 10_000; waited += 50) {
      const seen = fresh();
      observed = seen.find(row => row.app === app) ?? seen.find(row => !row.app && row.effect === 'failed');
      if (!observed) await delay(50);
    }
    const verdict = reviewVerdict(trial, status, observed);
    rows.push({ id, status, code, ...(sample ? { refusalSample: true } : {}), verdict: verdicts[verdict.effect], reason: verdict.reason ?? (verdict.effect === 'unchecked' ? 'proof_only_its_handler_checks' : null),
      route: verdict.route ?? null, permission: verdict.permission ?? null, caller: verdict.caller ?? null });
  }
  return rows;
}

/**
 * The promotion a house would make: scoped sign-in, the member list imported, the first
 * policy as proposed, and the mounted routes published as the reviewed release and pinned.
 */
async function promote({ env, data, secrets }, inventoryFile = null) {
  const file = join(data, 'system/config/auth.yml');
  const pin = revision => {
    const auth = JSON.parse(readFileSync(file, 'utf8'));
    auth.iam = { factors: factorSettings(env), households: { default: { sessions: 'scoped' } }, release_revision: revision };
    writeFileSync(file, JSON.stringify(auth));
  };
  // No release has this name, so the app stays closed while the operator lists what is mounted.
  pin('capture');
  env.DAYSIDE_LOCAL_OPERATOR_ENABLED = '1';
  const cli = (...args) => command(env, 'tools/cli/identity-access.cli.mjs', ...args);
  const { runtime, policy, imported, owner } = await withBackend(env, cli, async preflight => {
    running = null;
    const runtime = cli('surface-inventory').value;
    const policy = cli('starter-policy').value;
    if (!runtime?.mounted?.length || !policy?.household) throw new Error('The installation could not list its routes or its first policy');
    // Warning mode seeds grants for every declaration, including optional NFC
    // operations. Membership import validates the policy against the installed
    // catalog. Save this disposable household's installed proposal first.
    writeFileSync(join(data, 'household/auth/access.yml'), yaml.dump(policy.household), { mode: 0o600 });
    const found = { runtime, policy, imported: cli('import-memberships', '--source-digest', preflight.digest) };
    if (found.imported.exit === 0) {
      await enrolFactors({ env, cli, secrets });
      // The judge takes the household's owner for the installation's owner. Make it so.
      found.owner = cli('bootstrap-installation-owner', '--household', 'default', '--person', 'admin');
    }
    return found;
  });
  if (imported.exit !== 0) throw new Error('The member list could not be imported: ' + JSON.stringify(imported.refusal ?? null));
  if (owner.exit !== 0) throw new Error('The owner could not be made the installation\'s owner: ' + JSON.stringify(owner.refusal ?? null));
  if (inventoryFile) writeFileSync(inventoryFile, JSON.stringify(runtime));
  const capture = captureRelease({ ...runtime, build: installedBuild() });
  if (!capture.ready) {
    // Everything here is invented, so the names may be shown.
    const coverage = checkSurfaceCoverage({ catalog: inventoryCatalog(runtime.registrations), mounted: runtime.mounted, opaque: runtime.opaque });
    const open = Object.entries(coverage).filter(([, rows]) => Array.isArray(rows) && rows.length)
      .map(([why, rows]) => `${why} (${rows.length}): ${rows.slice(0, 8).map(row => [row.channel, row.operation, row.reason].filter(Boolean).join(' ')).join(', ')}`);
    throw new Error('The installation is not ready for enforcement. ' + open.join('; '));
  }
  const operations = runtime.registrations.actions.map(action => action.id);
  pin(publishRelease(data, { capture, baseline: operations, candidate: operations }));
  // The installation's own policy belongs to its newly established owner.
  const installation = join(data, 'system/auth/access.yml');
  if (existsSync(installation)) throw new Error('The installation already has a policy');
  writeFileSync(installation, yaml.dump({ schema: 'installation-access/v1', revision: 1, ...policy.installation }), { mode: 0o600 });
  setBrowserPolicy('on', data);
  return { mounted: runtime.mounted.length };
}

function table(set, legacy, enforcing, result) {
  const sent = new Map(set.map(row => [row.id, row]));
  const before = new Map(legacy.map(row => [row.id, row]));
  const lines = result.differences.map(row => {
    const { as, method, path } = sent.get(row.id);
    return [row.known ? 'known' : 'NEW', row.kind, row.id, as, `${method} ${path}`, String(row.legacyStatus),
      row.verdict + (row.reason ? ` (${row.reason})` : ''), String(row.enforcingStatus), before.get(row.id).permission ?? ''];
  });
  const head = ['', 'kind', 'id', 'as', 'request', 'today', 'judge', 'enforcing', 'permission'];
  const widths = head.map((_, i) => Math.max(head[i].length, ...lines.map(line => line[i].length)));
  return [head, ...lines].map(line => line.map((cell, i) => cell.padEnd(widths[i])).join('  ').trimEnd()).join('\n');
}

async function main() {
  const { values } = parseArgs({ options: { out: { type: 'string', default: '/tmp/access-differential.json' }, keep: { type: 'boolean', default: false },
    known: { type: 'string', default: join(here, 'known.json') }, inventory: { type: 'string' }, only: { type: 'string' }, set: { type: 'string' }, 'legacy-only': { type: 'boolean', default: false }, verbose: { type: 'boolean', default: false } } });
  if (existsSync('.env') || process.platform !== 'linux') throw new Error('Requires a clean Linux checkout');
  if (!existsSync('frontend/dist/index.html')) throw new Error('Build the frontend first: frontend/dist is missing');
  // A measurement, never in a hurry: it must not take the machine from anything else.
  try { setPriority(15); } catch { /* not permitted to change it */ }
  // --set and --legacy-only are for writing new requests: what does today's stack answer, and what does the judge say?
  // A set of its own has no accepted differences, and may bring what its samples name.
  const own = values.set === undefined ? null : readOwnSet(await import(pathToFileURL(resolve(values.set)).href), CALLERS);
  const all = own?.requests ?? requests;
  const known = own ? [] : JSON.parse(readFileSync(values.known, 'utf8'));
  const set = values.only ? all.filter(row => values.only.split(',').some(part => row.id.startsWith(part))) : all;
  if (own && !set.length) throw new Error('--only leaves nothing of this set');
  const root = mkdtempSync(join(tmpdir(), 'dayside-differential-'));
  // Stopped from outside: no `finally` runs after exit, so take the server and the keys along.
  const stop = () => {
    running?.kill('SIGKILL');
    // A server that is still starting is not yet in `running`. It is this process's own child.
    spawnSync('pkill', ['-KILL', '-P', String(process.pid)]);
    if (!values.keep) rmSync(root, { recursive: true, force: true });
    process.exit(130);
  };
  process.on('SIGINT', stop).on('SIGTERM', stop);
  const stdio = values.verbose ? ['ignore', 'inherit', 'inherit'] : 'ignore';
  try {
    const installation = await createInstallation(root);
    const outbound = join(root, 'private/outbound.jsonl');
    if (own) {
      await own.prepare(installation);
      writeFileSync(outbound, '');
      installation.env.DAYSIDE_DIFFERENTIAL_OUTBOUND = outbound;
      installation.env.NODE_OPTIONS += ' --require=./scripts/access/differential/outbound.cjs';
    }
    const phase = name => { if (own) appendFileSync(outbound, name + '\n'); };
    const attempts = () => countAttempts(readFileSync(outbound, 'utf8'));
    const measure = mode => {
      const send = () => sendAll({ installation, mode, set });
      if (!own) return withInstallation(installation, send, { stdio });
      phase('start');
      const marker = displayMarker(root, mode);
      const env = { ...installation.env, DAYSIDE_DIFFERENTIAL_DISPLAY: marker,
        DAYSIDE_DIFFERENTIAL_DISPLAY_PORT: String(installation.displayPort) };
      return withMeasuredServer(
        work => withInstallation({ ...installation, env }, work, { stdio }),
        server => measureOwnSet({ server, marker, phase, sendAll: send }),
        attempts,
      );
    };
    const legacy = await measure('legacy');
    phase('start');
    if (values['legacy-only']) {
      writeFileSync(values.out, JSON.stringify(legacy.map(row => ({ ...set.find(sent => sent.id === row.id), ...row })), null, 2) + '\n');
      if (own) {
        const counts = attempts();
        console.log(JSON.stringify({ attempts: counts }, null, 2));
        process.exitCode = setExitCode(0, counts);
      }
      return;
    }
    const { mounted } = await promote(installation, values.inventory);
    const enforcing = await measure('enforcing');
    const result = own ? compareOwnSet({ legacy, enforcing })
      : compare({ legacy, enforcing, known: values.only ? known.filter(row => set.some(sent => sent.id === row.id)) : known });
    const count = kind => result.differences.filter(row => row.kind === kind).length;
    const report = {
      at: new Date().toISOString(), build: installedBuild(), mounted, sent: set.length, agree: result.agree,
      differences: result.differences.length, unknown: result.differences.filter(row => !row.known).length,
      byKind: Object.fromEntries(['judge_lenient', 'judge_strict', 'unchecked', 'other'].map(kind => [kind, count(kind)])),
      // What the server tried beyond its own loopback, as counts. See outbound.cjs for what it covers.
      ...(own && { attempts: attempts() }),
      noLongerDiffer: values.only ? [] : unusedKnown(result, known),
      rows: set.map(({ id, as, method, path }) => {
        const before = legacy.find(row => row.id === id);
        const difference = result.differences.find(row => row.id === id);
        const after = enforcing.find(row => row.id === id);
        return { id, as, method, path, today: before.status, todayCode: before.code, verdict: before.verdict, reason: before.reason, route: before.route,
          permission: before.permission, ...(before.refusalSample ? { refusalSample: true } : {}), enforcing: after.status, enforcingCode: after.code,
          kind: difference?.kind ?? 'agree', known: difference?.known ?? null };
      }),
    };
    writeFileSync(values.out, JSON.stringify(report, null, 2) + '\n');
    if (result.differences.length) console.log(table(set, legacy, enforcing, result) + '\n');
    const { rows: _rows, ...summary } = report;
    console.log(JSON.stringify(summary, null, 2));
    if (report.noLongerDiffer.length) console.log('Listed in known.json and no longer different: ' + report.noLongerDiffer.join(', '));
    process.exitCode = own ? setExitCode(exitCode(result), report.attempts) : exitCode(result);
  } finally {
    running?.kill('SIGKILL');
    if (values.keep) console.error('Kept ' + root); else rmSync(root, { recursive: true, force: true });
  }
}

// scripts/access/e2e/serve.mjs imports the installation. Only a direct run measures.
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  try { await main(); } catch (error) {
    console.error('access:differential could not finish: ' + error.message);
    process.exitCode = 2;
  }
}
