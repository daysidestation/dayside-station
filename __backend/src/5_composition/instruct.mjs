import { createInstructRouter as compose } from '../../../__app_modules/learning/instruct/server/composition.mjs';
import { studyDayForInstant } from '../../../__app_modules/learning/school/server/domain-study-day.mjs';

export function createInstructRouter({ timezone, clock = Date.now, ...deps }) {
  return compose({ ...deps, clock, studyDay: now => studyDayForInstant(now, { timezone }) });
}
