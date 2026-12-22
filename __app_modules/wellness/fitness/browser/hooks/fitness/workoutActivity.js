import { useLayoutEffect, useRef } from 'react';
import { useDeviceActivity } from '../../../../../../__capabilities/screen-host/browser/publishers.mjs';
import { useDeviceAudience } from '../../../../../../__capabilities/playback/browser/sessions.mjs';
import { rosterAudience } from '../../fitnessAudience.js';

const count = n => Number.isSafeInteger(n) && n >= 0;
const active = session => session?.sessionId && session.isActive !== false && !session.endTime;

export function workoutActivity(session, roster, samples, now) {
  if (!active(session)) return null;
  const { sessionId, startTime, exerciseOrdinal, ringsTotal } = session;
  const payload = {sessionId};
  if (typeof session.exercise === 'string' && session.exercise.trim()) payload.exercise = session.exercise;
  const entry = {schema:'fitness.workout', focused:true, payload};
  const people = rosterAudience(roster)?.people;
  if (people) {
    entry.audience = {people:people.map(p => p.guest ? {id:'guest',role:'rider',guest:true} : p)};
    const participants = [];
    for (const person of people) {
      if (person.guest) continue;
      const member = roster.find(p => String(p.id || p.profileId) === person.id && p.isActive !== false);
      const since = Math.max(startTime ?? 0, member.entityStartTime ?? 0);
      const rider = {personId:person.id};
      const times = {};
      for (const sample of samples ?? []) {
        const t = sample.sampledAt;
        if (sample.personId !== person.id || !count(t) || !(t >= since && t <= now && now-t < 10000)) continue;
        for (const key of ['heartRateBpm','cadenceRpm','rings']) {
          if (Number.isFinite(sample[key]) && sample[key] >= 0 && (key !== 'rings' || count(sample[key]))
              && t >= (times[key] ?? 0)) {
            rider[key] = sample[key];
            times[key] = t;
          }
        }
      }
      // One timestamp per row. A newer reading cannot extend another metric's lifetime.
      if (Object.keys(times).length) participants.push({...rider,sampledAt:Math.min(...Object.values(times))});
    }
    if (participants.length) payload.participants = participants;
  }
  const progress = [];
  const add = (key,kind,unit,current,rate=0) => progress.push({
    key,kind,unit,current,direction:'up',rate,advancing:rate>0,preferred:!progress.length,
  });
  if (count(startTime) && startTime <= now) add('elapsed','elapsed','seconds',Math.floor((now-startTime)/1000),1);
  if (count(exerciseOrdinal) && exerciseOrdinal) add('exercise','sequence','items',exerciseOrdinal);
  if (count(ringsTotal)) {
    payload.ringsTotal = ringsTotal;
    add('rings','goals','rings',ringsTotal);
  }
  if (progress.length) entry.progress = progress;
  return entry;
}

export function WorkoutPublisher({session, roster}) {
  const audience = active(session) ? rosterAudience(roster) : null;
  useDeviceAudience(audience);
  // Base riders may have no assignment ledger timestamp. Keep the join
  // boundary even if they leave and return between two HTTP heartbeats.
  const membership = useRef(null);
  useLayoutEffect(() => {
    if (!active(session)) {
      membership.current = null;
      return;
    }
    const prior = membership.current;
    const continuing = prior?.sessionId === session.sessionId;
    const since = new Map();
    for (const {id} of audience?.people ?? []) {
      since.set(id,continuing ? prior.since.get(id) ?? Date.now() : session.startTime ?? 0);
    }
    membership.current = {sessionId:session.sessionId,since};
  });
  useDeviceActivity(active(session) ? {
    schema:'fitness.workout', payload:{sessionId:session.sessionId},
    sample(observedAt) {
      if (!active(session)) return null;
      const now = Date.now();
      const samples = session.metricsRecorder?.activitySamples(session.userManager) ?? [];
      session.treasureBox?.getPerUserTotals()?.forEach((rings,personId) =>
        samples.push({personId,rings,sampledAt:now}));
      const entry = workoutActivity({
        sessionId:session.sessionId,startTime:session.startTime,exercise:session.exercise,exerciseOrdinal:session.exerciseOrdinal,
        ringsTotal:session.treasureBox?.summary?.totalRings,
      },roster,samples.filter(s => s.sampledAt >= membership.current?.since.get(s.personId)),now);
      // Use the host's server clock while preserving actual sample age.
      for (const rider of entry.payload.participants ?? []) rider.sampledAt += observedAt-now;
      return entry;
    },
  } : null);
  return null;
}
