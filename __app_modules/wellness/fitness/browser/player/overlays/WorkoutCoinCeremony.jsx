import React, { createContext, useEffect, useState } from 'react';
import { DaysideAPI } from '@/lib/api.mjs';
import { RewardCeremonies, useRewards } from '@/lib/economy/RewardCollection.jsx';
import { isPublicDisplay } from '@/modules/Station/isPublicDisplay.js';

export const FitnessRewardsContext = createContext({});
export const WORKOUT_FINISHED_EVENT = 'fitness-workout-finished';

export function isRunOnScreen({ moduleLive, queueLength, pathname }) {
  return Boolean(moduleLive || queueLength > 0 || /\/fitness\/(play|games|module)\//.test(pathname || ''));
}

// The landing save settles while the player unmounts. The host stays mounted,
// including during a pause. Economy owns the baseline, queue and transaction IDs.
function WorkoutPayments({ options, sessionId, paused, refresh }) {
  // This component is keyed by the workout and audience. A new heart-rate
  // sample can replace the roster array without changing that audience.
  const [participants] = useState(options.participants);
  const [workoutPaid, setPaid] = useState(null);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const finished = async event => {
      if (event.detail?.sessionId !== sessionId) return;
      refresh();
      // A self-only grant has its own committed event stream, without
      // permission to read a group workout receipt.
      if (!participants) return;
      try {
        const paid = await DaysideAPI('api/v1/earnings/workout/' + encodeURIComponent(sessionId) + '/paid', {}, 'GET', { signal });
        if (!signal.aborted && String(paid.sessionId) === sessionId && Array.isArray(paid.learners)) {
          setPaid({ ...paid, learners: paid.learners.filter(row => participants.includes(row.learnerId)) });
        }
      } catch {
        // The event feed also delivers committed payments, including late saves.
      }
    };
    window.addEventListener(WORKOUT_FINISHED_EVENT, finished);
    return () => {
      controller.abort();
      window.removeEventListener(WORKOUT_FINISHED_EVENT, finished);
    };
  }, [sessionId, refresh, participants]);
  return <RewardCeremonies surfaceId="fitness-player" presentation="spotlight"
    options={{ ...options, workoutPaid }} paused={paused} />;
}

const fitness = row => row.contexts?.includes('fitness');

export function usePersonalFitnessRewards(learnerId) {
  const read = useRewards({ context: 'fitness', audience: 'personal', learnerId });
  const { view } = read;
  if (!learnerId || view?.learnerId !== learnerId || !view.actions?.includes('earnings.history')
      || view.actions.includes('room.view') || view.mode === 'off') return { ...read, view: null };
  const own = row => row.learnerId === learnerId;
  const selected = id => id === learnerId;
  const contests = view.contests.filter(fitness).map(row => ({
    ...row, standings: row.standings.filter(own), holderIds: row.holderIds.filter(selected),
    leaderIds: row.leaderIds.filter(selected), contenderIds: row.contenderIds.filter(selected),
  }));
  return { ...read, view: { ...view, learners: view.learners.filter(own), goals: view.goals.filter(fitness), contests } };
}

export default function WorkoutCoinCeremony({ sessionId, roster, paused, children }) {
  const participants = React.useMemo(() => sessionId ? [...new Set((roster ?? [])
    .filter(p => p && !p.isGuest && p.isActive !== false)
    .map(p => p.profileId || p.id).filter(Boolean).map(String))].sort() : [], [sessionId, roster]);
  const options = { context: 'fitness', audience: 'participants', participants };
  const room = isPublicDisplay();
  const rosterRead = useRewards(options);
  // An account may have self access without permission to read a roster.
  const learnerId = !room && participants.length === 1 ? participants[0] : null;
  const personal = usePersonalFitnessRewards(learnerId);
  const self = Boolean(personal.view);
  const { view, error, loading, refresh } = self ? personal : rosterRead;
  const scope = JSON.stringify([sessionId, participants, room, self]);
  const approved = view?.learners.filter(row => participants.includes(row.learnerId)) ?? [];
  const visible = approved.length && view.mode !== 'off' ? {
    ...view, learners: approved, contests: view.contests.filter(fitness),
    goals: self ? view.goals : [],
  } : null;
  const selectable = !room && participants.length > 1 && (visible || error?.status === 403) ? participants : [];
  const feed = self && !rosterRead.view ? { context: 'fitness', audience: 'personal', learnerId } : options;
  return <FitnessRewardsContext.Provider value={{ view: visible, error, loading, scope, paused, selectable }}>
    {children}
    {visible && <WorkoutPayments key={scope + feed.audience} sessionId={String(sessionId)} paused={paused} refresh={refresh}
      options={{ ...feed, mode: view.mode, learners: approved, rules: [...visible.contests, ...visible.goals] }} />}
  </FitnessRewardsContext.Provider>;
}
