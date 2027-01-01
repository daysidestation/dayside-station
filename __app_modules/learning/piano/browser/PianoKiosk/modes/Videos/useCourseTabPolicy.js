// useCourseTabPolicy.js — resolve the effective course policy for a lecture by
// folding the owning TAB's flags (videos.collections) into the per-USER flags
// (videos.user_policies).
//
// Cost control: a tab that lists its members as `shows` answers from config
// alone, so the common case costs nothing. Only a tab defined by a Plex
// `collection` needs its item list fetched, and only when the id in hand hasn't
// already been decided — Plex requests serialize, so an unconditional fetch here
// would put a round trip in front of every lecture open for no reason.
import { useEffect, useMemo, useRef, useState } from 'react';
import { DaysideAPI } from '../../../../../../../frontend/src/lib/api.mjs';
import {
  resolveTabPolicies,
  tabsCarryingPolicy,
  tabOwnsCourse,
  resolveEffectivePolicy,
} from './courseTabPolicy.js';
import { listPath } from '../../contentPaths.js';

// The first matching tab wins. Walk backwards from the default (no speed)
// so a known owner replaces all later possibilities. Only an undecided tab
// that could change the answer needs to hold the speed control.
function speedDependencies(tabs, courseId, items) {
  const needed = new Set();
  let canAllow = false;
  let canDeny = true;
  for (let index = tabs.length - 1; index >= 0; index--) {
    const tab = tabs[index];
    const owns = tabOwnsCourse(tab, courseId, items);
    if (owns) {
      needed.clear();
      canAllow = tab.allowSpeed;
      canDeny = !tab.allowSpeed;
    } else if (owns === null && (tab.allowSpeed ? canDeny : canAllow)) {
      for (const id of tab.collections) if (items[id] == null) needed.add(id);
      if (tab.allowSpeed) canAllow = true;
      else canDeny = true;
    }
  }
  return [...needed];
}

export function useCourseTabPolicy(videos, courseId, userPolicy) {
  const tabs = useMemo(() => resolveTabPolicies(videos), [videos]);
  const policyTabs = useMemo(() => tabsCarryingPolicy(tabs), [tabs]);
  const collections = policyTabs.filter(tab => tabOwnsCourse(tab, courseId) === null)
    .flatMap(tab => tab.collections);
  const key = JSON.stringify([...new Set(collections)]);
  // undefined is pending, null is a failed read, and [] is a known empty list.
  const [items, setItems] = useState({});
  const request = useRef(null);
  useEffect(() => {
    let cancelled = false;
    request.current = async id => {
      let members;
      try {
        const response = await DaysideAPI(listPath(id));
        members = (response?.items ?? []).map(item => item?.id).filter(Boolean);
      } catch {
        members = null;
      }
      if (!cancelled) setItems(previous => ({ ...previous, [id]: members }));
    };
    setItems(previous => Object.keys(previous).length ? {} : previous);
    JSON.parse(key).forEach(request.current);
    return () => { cancelled = true; };
  }, [key]);

  const policy = resolveEffectivePolicy(userPolicy, tabs, courseId, items);
  // Keep the slot mounted through a negative result, but skip it entirely if
  // the config alone rules out speed (including explicit exclusions).
  const reserve = userPolicy.allowSpeed && speedDependencies(tabs, courseId, {}).some(id => collections.includes(id));
  if (!reserve) return { ...policy, speedLookup: null };

  const needed = speedDependencies(tabs, courseId, items).filter(id => collections.includes(id));
  const failed = needed.filter(id => items[id] === null);
  const loading = needed.some(id => items[id] === undefined);
  const retry = () => {
    setItems(previous => {
      const next = { ...previous };
      for (const id of failed) delete next[id];
      return next;
    });
    failed.forEach(request.current);
  };
  return {
    ...policy,
    allowSpeed: !needed.length && policy.allowSpeed,
    speedLookup: { loading, failed: !loading && failed.length > 0, retry },
  };
}

export default useCourseTabPolicy;
