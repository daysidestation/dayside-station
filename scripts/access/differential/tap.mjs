// Loaded into the disposable server only. Writes down each verdict the warning judge
// records, so a run can match it to the request that caused it. Changes no verdict.
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { AccessWarnings } from '#apps/auth/AccessWarnings.mjs';

const file = process.env.DAYSIDE_DIFFERENTIAL_VERDICTS;
if (process.env.NODE_ENV !== 'test' || process.env.DAYSIDE_DATA_PATH !== join(process.env.HOME, 'base/data') || !file?.startsWith(process.env.HOME + '/')) {
  throw new Error('Expected disposable server');
}
const record = AccessWarnings.prototype.record;
AccessWarnings.prototype.record = function (outcome) {
  const { app = null, effect, reason = null, route = null, permission = null, caller = null, device = null, screenArea = null } = outcome;
  appendFileSync(file, JSON.stringify({ app, effect, reason, route, permission, caller, device, screenArea }) + '\n');
  return record.call(this, outcome);
};
