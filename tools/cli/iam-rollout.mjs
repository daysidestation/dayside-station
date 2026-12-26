#!/usr/bin/env node
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readYamlFromPath, resolveYamlPath, saveYamlToPathAtomic } from '#system/utils/FileIO.mjs';
import { listHouseholdDirs, parseHouseholdId } from '#system/utils/householdDirs.mjs';

import { installedBuild } from '#adapters/auth/InstalledBuild.mjs';
import { releaseSnapshot } from '#apps/auth/AccessCutover.mjs';
import { releaseRevision } from '#adapters/auth/YamlAccessCutoverStore.mjs';
import { ACTIVATION_PROCEDURE, enforceReadiness, liveSetting, readMode, releasePinned, setMode } from '#apps/auth/accessMode.mjs';
import { reportLines } from '#apps/auth/warningReport.mjs';
import { createRefusalsReader, logStoreBase } from '#composition/access/accessWarningReport.mjs';

// publish <file> expects the captureRelease report and two reviewed action lists.
// Pin the returned digest in auth.iam.release_revision on scoped installations.
export function publishRelease(dataDir, input) {
  const snapshot = releaseSnapshot(input);
  const revision = releaseRevision(snapshot);
  const file = resolve(dataDir, 'system/auth/iam-release.yml');
  saveYamlToPathAtomic(file, { ...snapshot, revision }, { durable: true, newFileMode: 0o644 });
  if (releaseRevision(readYamlFromPath(file)) !== revision) throw new Error('Release changed concurrently');
  return revision;
}

function savedSwitch(file) {
  try { return readYamlFromPath(file) ?? {}; } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw error;
  }
}

const switchFile = dataDir => resolve(dataDir, 'system/auth/iam-rollout.yml');

/** The switch record of an installation's data folder, for setMode. */
function switchStore(dataDir) {
  const file = switchFile(dataDir);
  return {
    read() {
      try { return readYamlFromPath(file) ?? {}; } catch (error) {
        if (error.code === 'ENOENT') return null;
        throw error;
      }
    },
    write: record => saveYamlToPathAtomic(file, record, { durable: true, newFileMode: 0o644 }),
  };
}

/** The start-up settings the mode also depends on: the pinned release and each household's session kind. */
function installationSettings(dataDir) {
  const path = resolveYamlPath(resolve(dataDir, 'system/config/auth'));
  const iam = (path ? readYamlFromPath(path) : null)?.iam;
  const ids = listHouseholdDirs(dataDir).map(parseHouseholdId);
  return { iam, ids };
}

/** The pinned release is the one published in this data folder. Whether it matches the running build is the server's to say. */
function releasePublished(dataDir, revision) {
  try {
    const snapshot = readYamlFromPath(resolve(dataDir, 'system/auth/iam-release.yml'));
    return snapshot?.revision === revision && releaseRevision(snapshot) === revision;
  } catch { return false; }
}

/**
 * The access mode: one name for the warning flag and the pinned release.
 * `status` reads; `off` and `warn` write the warning flag only; `enforce` is never
 * set here. Returns the lines to print, the mode afterwards and the exit code.
 * __docs/reference/iam/access-mode.md
 */
export function modeCommand(command = 'status', dataDir) {
  if (!['status', 'off', 'warn', 'enforce'].includes(command)) throw new Error('Expected mode status, mode off, mode warn');
  const store = switchStore(dataDir);
  const { iam, ids } = installationSettings(dataDir);
  const pinned = releasePinned({ iam, ids });
  const record = store.read();
  const mode = readMode({ record, pinned });
  if (command === 'status') {
    const flag = (value, absent) => (typeof value === 'boolean' ? (value ? 'on' : 'off') : absent);
    return { mode, exitCode: 0, lines: [
      'Mode ' + mode,
      `  policy (enabled) ${flag(record?.enabled, 'unconfigured')} · warnings ${flag(record?.warn, 'off')} · live ${liveSetting(record)}`
        + ` · release ${iam?.release_revision === undefined ? 'not pinned' : 'pinned'}`,
    ] };
  }
  if (mode === 'enforce') {
    return { mode, exitCode: 1, lines: ['Mode enforce (unchanged)', 'Enforce is not left with this command. Follow ' + ACTIVATION_PROCEDURE] };
  }
  if (command === 'enforce') {
    const release = { revision: iam?.release_revision, verified: releasePublished(dataDir, iam?.release_revision) };
    const households = ids.map(id => ({ id, sessions: iam?.households?.[id]?.sessions }));
    const { missing } = enforceReadiness({ record, release, households });
    return { mode, exitCode: 1, lines: [`Mode ${mode} (unchanged)`,
      'Enforce is not set with this command. Follow ' + ACTIVATION_PROCEDURE, 'Still missing:', ...missing.map(line => '  - ' + line)] };
  }
  return { mode: setMode(command, store, { pinned }), exitCode: 0, lines: ['Mode ' + command] };
}

/**
 * Warnings are a flag of their own. `enabled` also guards Admin and Finance in a
 * house without scoped sign-in, so switching warnings must never change it.
 * Without a pinned release `warn on` is `mode warn` and `warn off` is `mode off`.
 */
export function setWarningMode(command, dataDir) {
  if (!['status', 'on', 'off'].includes(command)) throw new Error('Expected warn status, warn on or warn off');
  const store = switchStore(dataDir);
  if (command === 'status') return store.read()?.warn === true ? 'on' : 'off';
  setMode(command === 'on' ? 'warn' : 'off', store);
  return command;
}

/** The line the `warn` verb prints. */
export function warnCommand(command, dataDir) {
  const result = setWarningMode(command, dataDir);
  return 'Warnings ' + result + (command === 'status' ? '' : ` (same as: mode ${result === 'on' ? 'warn' : 'off'})`);
}

/**
 * Live connections, apart from HTTP. `off` leaves them open to the home network as
 * before scoped sign-in, in a one-household installation only (liveSwitch.mjs).
 */
export function setLiveMode(command, dataDir) {
  if (!['status', 'on', 'off'].includes(command)) throw new Error('Expected live status, live on or live off');
  const file = resolve(dataDir, 'system/auth/iam-rollout.yml');
  const saved = savedSwitch(file);
  if (command === 'status') return saved.live === false ? 'off' : 'on';
  const { enabled = false } = saved;
  if (typeof enabled !== 'boolean') throw new Error('Invalid IAM switch');
  const live = command === 'on';
  saveYamlToPathAtomic(file, { ...saved, enabled, live }, { durable: true, newFileMode: 0o644 });
  const written = savedSwitch(file);
  if (written.enabled !== enabled || written.live !== live) throw new Error('Switch changed concurrently');
  return command;
}

export function setBrowserPolicy(command, dataDir) {
  if (!['status', 'on', 'off'].includes(command)) throw new Error('Expected status, on or off');
  const file = resolve(dataDir, 'system/auth/iam-rollout.yml');
  if (command !== 'status') {
    saveYamlToPathAtomic(file, { ...savedSwitch(file), enabled: command === 'on' }, { durable: true, newFileMode: 0o644 });
  }
  try {
    const { enabled } = readYamlFromPath(file);
    if (typeof enabled !== 'boolean') throw new Error('Invalid IAM switch');
    if (command !== 'status' && enabled !== (command === 'on')) throw new Error('Switch changed concurrently');
    return enabled ? 'on' : 'off';
  } catch (error) {
    if (command === 'status' && error.code === 'ENOENT') return 'unconfigured';
    throw error;
  }
}

/**
 * `report [--since 3d] [--json] [--log-store URL]`: every kind of request that
 * enforcement would refuse, by caller and by route, and what nobody judged, from
 * the warning events in the log store. Exit 2 when the store cannot be asked: a
 * report that could not look must not read as nothing to fix.
 */
export async function reportCommand(args = [], { baseUrl = null, fetchImpl, clock = Date.now, operationIdOf, source } = {}) {
  const option = name => (args.includes(name) ? args[args.indexOf(name) + 1] ?? '' : null);
  const since = option('--since') ?? '3d';
  const read = createRefusalsReader({ baseUrl: option('--log-store') ?? baseUrl, fetchImpl, clock, operationIdOf, ...(source && { source }) });
  const report = await read({ since, limit: 500 });
  if (report.invalid) return { exitCode: 1, lines: ['Expected report [--since 90m | 24h | 3d, at most 7d] [--json] [--log-store URL]'] };
  if (!report.available) {
    return { exitCode: 2, lines: [report.reason === 'log_store_not_configured'
      ? 'No report: no log store is set up. Name it with --log-store URL or DAYSIDE_LOGSTORE.'
      : 'No report: the log store could not be reached. Nothing was looked at.'] };
  }
  return { exitCode: 0, lines: args.includes('--json') ? [JSON.stringify(report, null, 2)] : reportLines(report, { since }) };
}

/** What the command needs of the installation: where its log store is, and each route's operation id. */
async function reportSettings({ storeNamed }) {
  let baseUrl = logStoreBase();
  let operationIdOf;
  if (!storeNamed) try { baseUrl ??= logStoreBase({ configService: await (await import('./_bootstrap.mjs')).getConfigService() }); } catch { /* Named on the command line, or not at all. */ }
  try { operationIdOf = (await import('#composition/access/warningOperations.mjs')).installedOperationIds; } catch { /* Older events then show their route only. */ }
  return { baseUrl, operationIdOf };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = process.env.DAYSIDE_DATA_PATH || '/usr/src/app/data';
  if (process.argv[2] === 'build') console.log(installedBuild());
  else if (process.argv[2] === 'publish') console.log('Release revision', publishRelease(root, readYamlFromPath(process.argv[3])));
  else if (process.argv[2] === 'mode') {
    const { lines, exitCode } = modeCommand(process.argv[3], root);
    console.log(lines.join('\n'));
    process.exitCode = exitCode;
  }
  else if (process.argv[2] === 'report') {
    const args = process.argv.slice(3);
    const { lines, exitCode } = await reportCommand(args, await reportSettings({ storeNamed: args.includes('--log-store') }));
    (exitCode ? console.error : console.log)(lines.join('\n'));
    process.exitCode = exitCode;
  }
  else if (process.argv[2] === 'warn') console.log(warnCommand(process.argv[3], root));
  else if (process.argv[2] === 'live') console.log('Live connection rules', setLiveMode(process.argv[3], root));
  else console.log('Browser policy', setBrowserPolicy(process.argv[2], root));
}
