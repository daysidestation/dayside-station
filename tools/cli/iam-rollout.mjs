#!/usr/bin/env node
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readYamlFromPath, saveYamlToPathAtomic } from '#system/utils/FileIO.mjs';

import { installedBuild } from '#adapters/auth/InstalledBuild.mjs';
import { releaseSnapshot } from '#apps/auth/AccessCutover.mjs';
import { releaseRevision } from '#adapters/auth/YamlAccessCutoverStore.mjs';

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

/**
 * Warnings are a flag of their own. `enabled` also guards Admin and Finance in a
 * house without scoped sign-in, so switching warnings must never change it.
 */
export function setWarningMode(command, dataDir) {
  if (!['status', 'on', 'off'].includes(command)) throw new Error('Expected warn status, warn on or warn off');
  const file = resolve(dataDir, 'system/auth/iam-rollout.yml');
  const saved = savedSwitch(file);
  if (command === 'status') return saved.warn === true ? 'on' : 'off';
  // A house without the file runs as if it said false.
  const { enabled = false } = saved;
  if (typeof enabled !== 'boolean') throw new Error('Invalid IAM switch');
  saveYamlToPathAtomic(file, { ...saved, enabled, warn: command === 'on' }, { durable: true, newFileMode: 0o644 });
  const written = savedSwitch(file);
  if (written.enabled !== enabled || written.warn !== (command === 'on')) throw new Error('Switch changed concurrently');
  return command;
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

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = process.env.DAYSIDE_DATA_PATH || '/usr/src/app/data';
  if (process.argv[2] === 'build') console.log(installedBuild());
  else if (process.argv[2] === 'publish') console.log('Release revision', publishRelease(root, readYamlFromPath(process.argv[3])));
  else if (process.argv[2] === 'warn') console.log('Warnings', setWarningMode(process.argv[3], root));
  else if (process.argv[2] === 'live') console.log('Live connection rules', setLiveMode(process.argv[3], root));
  else console.log('Browser policy', setBrowserPolicy(process.argv[2], root));
}
