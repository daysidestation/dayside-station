import { daysideApiResponse } from '@/lib/api.mjs';
import { localDateISO } from '../../health/portable/contracts/health/isoDate.mjs';
import { bucketForHour } from '../../health/portable/contracts/health/mealBuckets.mjs';

/** Logs one meal to the day and meal it was written in, `at`. The same id is one meal. Answers why it was refused, or null. */
export async function deliverFood({ text, at }, id) {
  // The food route logs to the household's default person when a sign-in has
  // ended, so confirm there is one before sending.
  const session = await daysideApiResponse('/api/v1/auth/sessions');
  if (!session.ok) throw Object.assign(new Error('Sign-in not confirmed'), { status: session.status });
  const written = at && new Date(at);
  const response = await daysideApiResponse('/api/v1/health/nutrition/input', { method: 'POST',
    data: { type: 'text', content: text, operationId: id, ...(written && { date: localDateISO(written), bucket: bucketForHour(written.getHours()) }) } });
  if (!response.ok) throw Object.assign(new Error('Food not logged'), { status: response.status });
  const { committed, noFood } = await response.json();
  if (noFood || committed === false) return 'No food or drink found in that. Try describing it differently.';
  if (committed !== true) throw new Error('Food log answer not understood');
  return null;
}
