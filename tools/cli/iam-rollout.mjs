#!/usr/bin/env node
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readYamlFromPath, saveYamlToPathAtomic } from '#system/utils/FileIO.mjs';

export function setBrowserPolicy(command, dataDir) {
  if (!['status', 'on', 'off'].includes(command)) throw new Error('Expected status, on or off');
  const file = resolve(dataDir, 'system/auth/iam-rollout.yml');
  if (command !== 'status') {
    saveYamlToPathAtomic(file, { enabled: command === 'on' }, { durable: true, newFileMode: 0o644 });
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
  console.log('Browser policy', setBrowserPolicy(process.argv[2], process.env.DAYSIDE_DATA_PATH || '/usr/src/app/data'));
}
