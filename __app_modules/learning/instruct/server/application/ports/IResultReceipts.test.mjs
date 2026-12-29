import { describePortContract } from '../../../../../../tests/_lib/portContract.mjs';
import { receiptContract } from './tests/IResultReceipts.contract.mjs';
import { resultReceipts } from './IResultReceipts.mjs';

const snapshot = { providerRevision: 3 };
const actors = { participantId: 'sam' };
describePortContract('IResultReceipts', receiptContract, {
  'native reconciliation': saved => resultReceipts({
    async reconcile(key, source, user, current) {
      if (source === snapshot && user === actors && current() && key === 'run:save') return saved;
    },
  }, snapshot, actors, () => true),
  'in memory': saved => {
    const records = new Map([['run:save', saved]]);
    return resultReceipts({ lookup: key => records.get(key) }, snapshot, actors, () => true);
  },
});
