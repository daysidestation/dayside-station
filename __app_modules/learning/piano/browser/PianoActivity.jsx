import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { mountId, useDeviceActivity } from '../../../../__capabilities/screen-host/browser/activity.mjs';

// A Learn drill runs inside an open score and updates that same activity.
export const ScoreRunContext = createContext(null);
// What the open score is on: a drill gives its bars in the whole score, the coach names its step.
export const ScorePlaceContext = createContext(null);
export const LiveMatch = createContext(null);
export const PianoContext = createContext({});
export const PianoGameContext = createContext(null);

export function PianoActivity({ mode, profile, voice, children }) {
  const [id] = useState(mountId);
  useDeviceActivity(useMemo(() => ({
    schema: 'app.running', id, foreground: true, label: 'Piano', payload: { appId: 'piano', mode },
  }), [id, mode]));
  const { id: userId, name } = profile ?? {};
  const value = useMemo(() => {
    const person = userId && userId !== 'guest'
      ? { id: String(userId), role: 'player', ...(name && { name }) } : null;
    return { parentId: id, voice, ...(person && { audience: { people: [person] } }) };
  }, [id, userId, name, voice]);
  return <PianoContext.Provider value={value}>{children}</PianoContext.Provider>;
}

export function usePianoActivity(schema, payload, label, sharedSession) {
  const [id] = useState(mountId);
  const { parentId, audience } = useContext(PianoContext);
  useDeviceActivity(useMemo(() => payload && ({
    id, schema, focused: true, payload, label,
    ...(sharedSession && {contexts:[{schema:'sharedSession',version:1,payload:{activityId:id,sessionId:sharedSession,role:'host'}}]}),
    ...(parentId && { parentId }), ...(audience && { audience }),
  }), [id, schema, payload, label, parentId, audience, sharedSession]));
}

/** While mounted, tell the open score the part of its place this screen knows (`{ from, to }` or `{ label, next }`). */
export function useScorePlace(kind, value) {
  const report = useContext(ScorePlaceContext);
  const key = value ? JSON.stringify(value) : null;
  useEffect(() => {
    if (!report || !key) return undefined;
    report(kind, JSON.parse(key));
    return () => report(kind, null);
  }, [report, kind, key]);
}

/**
 * @param {{contentId, from, to, count?, label?, next?}|null} [at] the bars of the exercise's document on screen, as
 *   measure indices from 0; they are reported counted from 1
 */
export function usePianoPractice(exercise, performing, at = null) {
  const { voice } = useContext(PianoContext);
  const { contentId, from, to, count, label, next } = at ?? {};
  const steps = useMemo(() => (contentId && Number.isInteger(from) && Number.isInteger(to) && from >= 0 && to >= from
    ? { contentId, unit: 'measure', from: from + 1, to: to + 1, ...(count > to && { count }), ...(label && { label }), ...(next && { next }) }
    : null), [contentId, from, to, count, label, next]);
  usePianoActivity('piano.practice', useMemo(() => exercise ? {
    instrument: 'Piano', ...(voice && { voice }), exercise, performing, ...(steps && { steps }),
  } : null, [exercise, voice, performing, steps]), 'Piano practice');
}
