import { describePortContract } from '../../../../../../tests/_lib/portContract.mjs';
import { receiptContract } from './tests/IResultReceipts.contract.mjs';
import { resultReceipts } from './IResultReceipts.mjs';

const snapshot = { providerRevision: 3 };
const actors = { participantId: 'sam' };
class NativeReceipts {
  constructor(saved) { this.saved = saved; }
  async reconcile(key, source, user, current) {
    if (source === snapshot && user === actors && current() && key === 'run:save') return this.saved;
  }
}
class InMemoryReceipts {
  constructor(saved) { this.records = new Map([['run:save', saved]]); }
  lookup(key) { return this.records.get(key); }
}
const receipts = Adapter => ({ adapter: Adapter, make: saved => resultReceipts(new Adapter(saved), snapshot, actors, () => true) });

describePortContract('IResultReceipts', receiptContract, {
  'native reconciliation': receipts(NativeReceipts),
  'in memory': receipts(InMemoryReceipts),
});
