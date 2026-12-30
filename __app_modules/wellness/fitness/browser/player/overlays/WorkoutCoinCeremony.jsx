import React, { createContext, useEffect, useState } from 'react';
import getLogger from '@/lib/logging/Logger.js';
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
      } catch (error) {
        if (!signal.aborted && error?.name !== 'AbortError') getLogger().warn('fitness.workout.receipt-unavailable');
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

// `peers`: the roster this reader may also see, so a contest keeps its real leader and names.
function usePersonalFitnessRewards(learnerId, peers = null) {
  const read = useRewards({ context: 'fitness', audience: 'personal', learnerId });
  const { view } = read;
  if (!learnerId || view?.learnerId !== learnerId || !view.actions?.includes('earnings.history')
      || view.actions.includes('room.view') || view.mode === 'off') return { ...read, view: null };
  const own = row => peers || row.learnerId === learnerId;
  const selected = id => peers || id === learnerId;
  const contests = view.contests.filter(fitness).map(row => ({
    ...row, standings: row.standings.filter(own), holderIds: row.holderIds.filter(selected),
    leaderIds: row.leaderIds.filter(selected), contenderIds: row.contenderIds.filter(selected),
  }));
  return { ...read, view: { ...view, learners: peers ?? view.learners.filter(own), goals: view.goals.filter(fitness), contests } };
}

export default function WorkoutCoinCeremony({ sessionId, roster, paused, children }) {
  const participants = React.useMemo(() => sessionId ? [...new Set((roster ?? [])
    .filter(p => p && !p.isGuest && p.isActive !== false)
    .map(p => p.profileId || p.id).filter(Boolean).map(String))].sort() : [], [sessionId, roster]);
  const options = { context: 'fitness', audience: 'participants', participants };
  // Between workouts the home screen shows the whole household's week.
  const idle = !sessionId;
  const rosterRead = useRewards(idle ? { context: 'fitness', audience: 'household' } : options);
  // A paired screen held to the rules answers for the room, never for one person.
  const room = isPublicDisplay() && (!rosterRead.view || rosterRead.view.actions?.includes('room.view'));
  const scope = JSON.stringify([sessionId, participants, room]);
  const [boardOpen, setBoardOpen] = useState(false);
  const [selection, setSelection] = useState(null);
  // Keep the selected rider's verified feed alive when the dialog closes.
  // A change of workout or membership invalidates it in the same render.
  const selected = selection?.scope === scope ? selection.learnerId : null;
  useEffect(() => {
    if (selection && selection.scope !== scope) setSelection(null);
  }, [scope, selection]);
  const single = !room && participants.length === 1;
  const candidate = single ? participants[0] : selected;
  const people = idle ? (rosterRead.view?.learners ?? []).map(row => row.learnerId) : participants;
  const learnerId = !room && people.includes(candidate) ? candidate : null;
  const personal = usePersonalFitnessRewards(learnerId, idle ? rosterRead.view?.learners : null);
  const self = personal.view;
  const { view, error, loading } = single && self ? personal : rosterRead;
  // Keep the identity and focus of the entry button stable during verification.
  const visible = view?.learners.length && view.mode !== 'off' ? {
    ...view, contests: view.contests.filter(fitness), goals: single && self ? self.goals : [],
  } : null;
  const selectable = !room && people.length > (idle ? 0 : 1) && (visible || error?.status === 403) ? people : [];
  // Opening a personal detail must not replace the workout's queued receipts.
  // Only a refused roster requires switching to the verified rider's stream.
  const personalFeed = !rosterRead.view && rosterRead.error?.status === 403 && Boolean(self);
  const { view: feedView, refresh } = personalFeed ? personal : rosterRead;
  const feed = personalFeed ? { context: 'fitness', audience: 'personal', learnerId } : options;
  const selectRider = id => setSelection(id ? { scope, learnerId: id } : null);
  return <FitnessRewardsContext.Provider value={{ view: visible, error, loading, scope, paused, selectable,
    personal, selectRider, setBoardOpen }}>
    {children}
    {!idle && feedView?.mode !== 'off' && feedView?.learners.length > 0 && <WorkoutPayments key={JSON.stringify([scope, feed.learnerId])} sessionId={String(sessionId)}
      paused={paused || boardOpen} refresh={refresh}
      options={{ ...feed, mode: feedView.mode, learners: feedView.learners, rules: [...feedView.contests, ...feedView.goals].filter(fitness) }} />}
  </FitnessRewardsContext.Provider>;
}
