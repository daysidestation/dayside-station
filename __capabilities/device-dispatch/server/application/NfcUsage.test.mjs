import { it, expect, vi } from 'vitest';
import { NfcUsage } from './NfcUsage.mjs';

it('isolates a failed history write from the action', async () => {
  const usage = new NfcUsage({ store: {recordUse: vi.fn().mockRejectedValue(new Error())}, tags: {describeNfcTag: () => ({kind:'action'})}, logger: {warn:vi.fn()} });
  await expect(usage.recordUse({uid:'04aa',eventId:'1',reader:'phone',outcome:'dispatched'})).resolves.toBeUndefined();
});
