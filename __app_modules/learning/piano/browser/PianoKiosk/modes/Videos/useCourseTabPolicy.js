// useCourseTabPolicy.js — resolve the effective course policy for a lecture by
// folding the owning TAB's flags (videos.collections) into the per-USER flags
// (videos.user_policies).
//
// Cost control: a tab that lists its members as `shows` answers from config
// alone, so the common case costs nothing. Only a tab defined by a Plex
// `collection` needs its item list fetched, and only when the id in hand hasn't
// already been decided — Plex requests serialize, so an unconditional fetch here
// would put a round trip in front of every lecture open for no reason.
import { useEffect, useMemo, useState } from 'react';
import { DaysideAPI } from '../../../../../../../frontend/src/lib/api.mjs';
import {
  resolveTabPolicies,
  tabsCarryingPolicy,
  tabOwnsCourse,
  resolveEffectivePolicy,
} from './courseTabPolicy.js';
import { listPath } from '../../contentPaths.js';

export function useCourseTabPolicy(videos, courseId, userPolicy) {
  const tabs = useMemo(() => resolveTabPolicies(videos), [videos]);
  const policyTabs = useMemo(() => tabsCarryingPolicy(tabs), [tabs]);
  const [items, setItems] = useState({});
  const [failed, setFailed] = useState(false);

  // Which collections must be fetched before this course's membership is known?
  // Empty when config alone already settles it (every policy tab returned a
  // definite true/false), which is the case for shows-defined tabs.
  const pending = useMemo(() => {
    if (!courseId) return [];
    const undecided = policyTabs.filter((t) => tabOwnsCourse(t, courseId, items) === null);
    return [...new Set(undecided.flatMap((t) => t.collections.filter(c => !items[c])))];
  }, [policyTabs, courseId, items]);

  const pendingKey = pending.join(',');
  useEffect(() => {
    if (!pendingKey || failed) return undefined;
    let cancelled = false;
    Promise.all(
      pendingKey.split(',').map((c) =>
        DaysideAPI(listPath(c))
          .then((r) => [c, (r?.items ?? []).map((it) => it?.id).filter(Boolean)])
          .catch(() => [c, null]),
      ),
    ).then((pairs) => {
      if (cancelled) return;
      const resolved = pairs.filter(([, ids]) => ids !== null);
      setItems(m => ({ ...m, ...Object.fromEntries(resolved) }));
      setFailed(resolved.length !== pairs.length);
    });
    return () => { cancelled = true; };
  }, [pendingKey, failed]);

  const policy = resolveEffectivePolicy(userPolicy, tabs, courseId, items);
  // Until membership is confirmed, keep the conservative permission. Only
  // viewers who could receive the control need space for its late arrival.
  const canChangeSpeed = userPolicy.allowSpeed && policyTabs.some(t =>
    t.allowSpeed && (t.collections.length || tabOwnsCourse(t, courseId, items)));
  return {
    ...policy,
    speedLookup: canChangeSpeed ? {
      loading: !!pendingKey && !failed, failed, retry: () => setFailed(false),
    } : null,
  };
}

export default useCourseTabPolicy;
