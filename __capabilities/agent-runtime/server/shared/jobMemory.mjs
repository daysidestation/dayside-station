import { AsyncLocalStorage } from 'node:async_hooks';
import { sha256Text } from '#system/utils/sha256.mjs';

const delegated = new AsyncLocalStorage();

export function withJobMemory(receipt, effect) {
  const partition = sha256Text(JSON.stringify(receipt));
  return delegated.run({ partition, personId: receipt.personId }, effect);
}

export function delegatedMemory(userId, thread) {
  const job = delegated.getStore();
  if (!job) return { resource: userId, thread };
  if (job.personId !== userId) throw new Error('Job memory owner mismatch');
  return { resource: job.partition, thread: thread && job.partition + ':' + thread, partition: job.partition };
}

export function currentJobPersonId() {
  const job = delegated.getStore();
  if (!job) throw new Error('Missing job scope');
  return job.personId;
}
