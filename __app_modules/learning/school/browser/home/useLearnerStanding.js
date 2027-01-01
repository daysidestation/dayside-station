import { useSchoolApi } from '../runtime/useSchoolApi.js';
import { useSchoolResource } from '../runtime/useSchoolResource.js';
import { useSchoolSurface } from '../portal/SchoolSurface.jsx';

import { labelize } from "../teacher/labelize.js";
import { schoolLog } from "../schoolLog.js";

/**
 * useLearnerStanding — kid-visible standing (Task 9, adequacy SHOULD 9): "a
 * child sees where they stand, not only what to fix". Resolves the CURRENT
 * academic period client-side from `GET /periods` (the period whose
 * `startsAt <= now < endsAt`), then reads that period's live report card for
 * every course with a graded session.
 *
 * Three independent zero-states, all silent (no error chrome for something
 * that just hasn't happened yet):
 *   - no current period configured -> `courses: []`, `status: 'empty'`
 *   - a current period exists but nothing is graded in it -> same
 *   - `getReportCard` isn't wired server-side (a literal `null` body,
 *     `ok:true`) -> same, logged at info ('not-wired'), never as an error
 *
 * A genuine fetch failure (`ok:false`) offers Retry for the complete period and card read.
 */

/** Pure: which configured period (if any) contains `nowIso`. */
export function currentPeriodFor(periods, nowIso = new Date().toISOString()) {
  return (periods ?? []).find((p) => p?.startsAt <= nowIso && nowIso < p?.endsAt) ?? null;
}

/**
 * Pure: the report card's courses, reduced to what a child can read at a
 * glance — only courses with a graded session ('CourseId: N%'), a course's
 * own `label` when the payload carries one (it does not, today) else the
 * bare courseId.
 */
export function deriveStanding(report) {
  if (!report || !Array.isArray(report.courses)) return [];
  return report.courses
    .filter((c) => typeof c?.coursePercent === 'number' && Number.isFinite(c.coursePercent))
    .map((c) => ({
      courseId: c.courseId,
      label: c.label ?? labelize(c.courseId),
      percent: Math.round(c.coursePercent),
    }));
}

/**
 * @param {string|null} learnerId
 * @returns {{courses: Array<{courseId: string, label: string, percent: number}>,
 *   status: 'loading'|'ready'|'empty'|'error', periodId: string|null, retry: Function}}
 */
export function useLearnerStanding(learnerId) {
  const schoolApi = useSchoolApi();
  const { surfaceId, deviceId } = useSchoolSurface();
  const enabled = Boolean(learnerId && schoolApi.periods && schoolApi.reportCard);
  const read = useSchoolResource({
    key: [surfaceId, deviceId, learnerId, 'standing'],
    enabled,
    load: async ({ signal }) => {
      const periods = await schoolApi.periods();
      if (!periods.ok || signal.aborted) return { ok: false };
      const current = currentPeriodFor(periods.data);
      if (!current) return { ok: true, data: null };
      const { periodId } = current;
      const response = await schoolApi.reportCard({ learnerId, periodId });
      if (!response.ok) {
        schoolLog.standingError('fetch-failed', {});
        return response;
      }
      const courses = deriveStanding(response.data);
      if (response.data === null) schoolLog.standing('not-wired', {});
      else schoolLog.standing('loaded', { courses: courses.length });
      return { ok: true, data: { courses, periodId } };
    },
  });
  const { courses = [], periodId = null } = read.data ?? {};
  const status = !enabled || (read.state === 'ready' && !courses.length) ? 'empty' : read.state;
  return { courses, status, periodId, retry: read.retry };
}

export default useLearnerStanding;
