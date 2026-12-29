import { describePortContract } from '../../../../../tests/_lib/portContract.mjs';
import { activityContract } from '../application/ports/tests/IActivityProvider.contract.mjs';
import { activityProvider } from '../application/ports/IActivityProvider.mjs';
import { manualActivity } from './ManualActivity.mjs';

const sample = provider => ({ provider: activityProvider(provider), config: { instructions: 'Clap twice' }, mode: 'independent' });
class InMemoryActivity {
  validate = () => true;
  open = () => new Map();
  dispatch = (handle, { idempotencyKey }) => {
    if (!handle.has(idempotencyKey)) handle.set(idempotencyKey, { revision: handle.size + 1 });
    return handle.get(idempotencyKey);
  };
  observe = () => () => {};
  close = handle => handle.clear();
}

describePortContract('IActivityProvider', activityContract, {
  manual: { adapter: manualActivity, make: () => sample(manualActivity) },
  'in memory': { adapter: InMemoryActivity, make: () => sample(new InMemoryActivity()) },
});
