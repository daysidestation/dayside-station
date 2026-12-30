import { accessDenied } from '../lib/accessDenied.js';
import { useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { DaysideAPI } from '@/lib/api.mjs';
import { getUser, subscribeToken } from '@/lib/auth.js';
import { useRefreshableRead } from '@/lib/hooks/useRefreshableRead.js';
import { PublicAuthContext } from '@/modules/Auth/PublicAuthContext.jsx';
import { useLifeUsername } from './useLifeUser.js';

const signedIn = () => getUser()?.sub ?? null;
const get = (path, signal) => DaysideAPI(path, {}, 'GET', { signal });
const emptyExercise = { value: null, minutes: null, date: null };
const emptyList = { items: [] };

async function exerciseToday({ username, today }, signal) {
  // Health resolves its own account. The timeline has no owner field and
  // contains daily totals that Health has already deduplicated.
  const context = await get('api/v1/health/context', signal);
  if (signal.aborted || signedIn() !== username || context?.userId !== username) return null;
  const timeline = await get('api/v1/health/workouts?view=timeline', signal);
  if (!Array.isArray(timeline?.recent) || (timeline.metric && timeline.metric !== 'minutes')) return null;
  const day = timeline.recent.find(row => row?.date === today);
  return Number.isFinite(day?.minutes) && day.minutes >= 0
    ? { value: day.minutes, minutes: day.minutes, date: today } : emptyExercise;
}

async function entropyReport({ username }, signal) {
  const report = await get('api/v1/entropy', signal);
  if (report?.username !== username || !Array.isArray(report.items)) return null;
  const items = [];
  const seen = new Set();
  for (const item of report.items) {
    const id = item?.id;
    if (typeof id !== 'string' || !id.trim() || seen.has(id)) continue;
    seen.add(id);
    const name = typeof item.name === 'string' && item.name.trim() || id;
    // Count and days-since items share this API. Keep its label and threshold
    // direction. The source can mark a failed read (-1) green.
    const value = typeof item.value === 'string' && item.value.trim() ? Number(item.value) : item.value;
    const known = Number.isFinite(value) && value >= 0 && value !== 999 && item.label !== 'No data';
    const status = known && ['green', 'yellow', 'red'].includes(item.status) ? item.status : 'unknown';
    const label = typeof item.label === 'string' && item.label.trim() || String(value);
    items.push({ id, name, label: known ? label : 'No data', status, value: known ? value : null, met: status === 'green' });
  }
  return { items };
}

async function schoolMaterials({ username }, signal) {
  // Match School's learner view. The active period identifies the report,
  // while each material keeps its own id and progress between terms.
  const periods = await get('api/v1/school/periods', signal);
  if (signal.aborted || signedIn() !== username || !Array.isArray(periods)) return null;
  const now = Date.now();
  const period = periods.find(p => Date.parse(p?.startsAt) <= now && now < Date.parse(p?.endsAt));
  if (!period) return emptyList;
  if (typeof period.periodId !== 'string' || !period.periodId.trim()) return null;
  const query = new URLSearchParams({ learnerId: username, periodId: period.periodId });
  const card = await get('api/v1/school/report-card?' + query, signal);
  if (card?.learnerId !== username || card.period?.periodId !== period.periodId || !Array.isArray(card.materials)) return null;
  const items = [];
  const seen = new Set();
  for (const material of card.materials) {
    const id = material?.materialId;
    if (typeof id !== 'string' || !id.trim() || seen.has(id)) continue;
    seen.add(id);
    const { unitsDone, unitTotal } = material;
    const known = Number.isSafeInteger(unitsDone) && unitsDone >= 0 && Number.isSafeInteger(unitTotal) && unitTotal > 0;
    items.push({
      id, name: typeof material.label === 'string' && material.label.trim() || id,
      label: known ? `${unitsDone} of ${unitTotal} units` : 'No data',
      progress: known ? Math.min(1, unitsDone / unitTotal) : null,
      met: known && unitsDone >= unitTotal,
    });
  }
  return { items };
}

// Some URLs are identical for every member. Keep only the projected result
// for this visit, and cancel each source independently on a scope change.
function useReading({ available, requested, owner, load, empty, unavailable }) {
  const scope = available && requested ? owner : null;
  const [result, setResult] = useState(null);
  const fail = useCallback(error => {
    const retain = scope && signedIn() === scope.username && !accessDenied(error) && error?.status !== 404;
    setResult(previous => ({
      scope, data: retain && previous?.scope === scope ? previous.data : null, failed: true,
    }));
  }, [scope]);
  const read = useCallback(async (isCurrent, signal) => {
    setResult(previous => previous?.scope === scope && (previous.failed || !previous.data) ? { scope, data: previous.data, pending: true } : previous);
    try {
      const data = await load(scope, signal);
      if (isCurrent()) setResult({ scope, data: signedIn() === scope.username ? data : null });
    } catch (error) {
      if (isCurrent()) fail(error);
    }
  }, [scope, load, fail]);
  const { reload } = useRefreshableRead(read, { timeoutMs: 10000, onTimeout: fail });
  useEffect(() => {
    setResult(null);
    if (!scope) return;
    const refresh = () => { void reload(); };
    refresh();
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [scope, reload]);
  if (!scope) return { ...empty, available, loading: false, error: requested ? unavailable : null };
  if (result?.scope !== scope || (result.pending && !result.data)) return { ...empty, available, loading: true, error: null };
  const recovery = result.failed || !result.data ? { retry: reload, refreshFailed: !!result.data } : {};
  return { ...(result.data ?? empty), available, loading: false, error: result.data ? null : unavailable, ...recovery };
}

export function useTrackingSources({ exercise = false, entropy = false, school = false, today }) {
  const username = useLifeUsername();
  const account = useSyncExternalStore(subscribeToken, signedIn);
  const auth = useContext(PublicAuthContext);
  const own = !!username && username === account;
  const available = id => own && !auth?.featuresOff?.some(feature => feature.id === id);
  const owner = useMemo(() => own ? { username, today } : null, [own, username, today, auth?.owner]);
  const activity = useReading({
    available: available('health'), requested: exercise, owner: today ? owner : null,
    load: exerciseToday, empty: emptyExercise, unavailable: 'Exercise unavailable',
  });
  const habits = useReading({
    available: available('entropy'), requested: entropy, owner,
    load: entropyReport, empty: emptyList, unavailable: 'Reminders unavailable',
  });
  const materials = useReading({
    available: available('school'), requested: school, owner,
    load: schoolMaterials, empty: emptyList, unavailable: 'School materials unavailable',
  });
  return { exercise: activity, entropy: habits, school: materials, own };
}
