/** Two weeks of "start this there now" requests, in the log the household keeps of them. */
import path from 'node:path';
import { YamlDoNowDatastore } from '../../../../__app_modules/household/donow/server/adapters/persistence/YamlDoNowDatastore.mjs';
import { readContent } from '../content.mjs';
import { makeRandom, shiftDate } from '../random.mjs';
import { localStamp, localToIso } from '../localTime.mjs';
import { dayName, minutesOf, noLogger } from './files.mjs';
import { openWindow } from './progress.mjs';
import { isPresent } from './people.mjs';

const DAYS = 14;
const { chance, requests: REQUESTS } = readContent('household/do-now');

export async function seedDispatches({ dataDir, today, now, seed, timeZone, users, dryRun = false }) {
  const store = new YamlDoNowDatastore({ configService: { getHouseholdPath: (relative) => path.join(dataDir, 'household', relative) }, logger: noLogger });
  const window = openWindow('donow', { dataDir, today, now, timeZone, days: DAYS });
  let dispatches = 0;
  for (let day = window.startDay; day <= window.today; day = shiftDate(day, 1)) {
    if (['saturday', 'sunday'].includes(dayName(day))) continue;
    const random = makeRandom(`${seed}:donow:${day}`);
    for (const { person: learnerId, surface, time, approved_by_a_parent: approved } of REQUESTS) {
      const minute = minutesOf(time);
      const asked = random() <= chance;
      if (!asked || !isPresent(learnerId, users) || !window.includes(day, minute)) continue;
      dispatches += 1;
      if (dryRun) continue;
      const at = localToIso(localStamp(day, minute), timeZone);
      const ref = `demo-${surface}-${day}`;
      const logged = await store.listDispatches({ dayStamp: at.slice(0, 10) });
      if (logged.some((row) => row.ref === ref)) continue;
      await store.appendDispatch({ at, surface, decision: 'dispatch', learnerId, requestedBy: learnerId, ref, ...(approved ? { approvalId: `demo-approval-${day}` } : {}) });
    }
  }
  if (!dryRun) window.close();
  return { dispatches };
}
