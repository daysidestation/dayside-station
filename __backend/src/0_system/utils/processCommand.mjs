import { spawnSync } from 'node:child_process';
import { fileExists, readFile } from './FileIO.mjs';

/** The command line of a running process. Empty when there is no such process. */
export function commandOf(pid) {
  if (!fileExists('/proc/self/cmdline')) return spawnSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8' }).stdout.trim();
  return (readFile(`/proc/${pid}/cmdline`) ?? '').replaceAll('\0', ' ').trim();
}
