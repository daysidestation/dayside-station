import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { mountId, useDeviceActivity } from '../../../../__capabilities/screen-host/browser/activity.mjs';
import { staysHere } from '../../../../shared/contracts/device-activity/moving.mjs';

// A Learn drill runs inside an open score and updates that same activity.
export const ScoreRunContext = createContext(null);
// What the open score is on: a drill gives its bars in the whole score, the coach names its step.
export const ScorePlaceContext = createContext(null);
export const LiveMatch = createContext(null);
export const PianoContext = createContext({});
export const PianoGameContext = createContext(null);
// How the place that opened a game leaves it.
export const PianoGameLeave = createContext(null);

export function PianoActivity({ mode, profile, voice, children }) {
  const [id] = useState(mountId);
  const { id: userId, name } = profile ?? {};
  const audience = useMemo(() => (userId && userId !== 'guest'
    ? { people: [{ id: String(userId), role: 'player', ...(name && { name }) }] } : null), [userId, name]);
  useDeviceActivity(useMemo(() => ({
    schema: 'app.running', id, foreground: true, label: 'Piano', payload: { appId: 'piano', mode }, ...(audience && { audience }),
  }), [id, mode, audience]));
  const value = useMemo(() => ({ parentId: id, voice, ...(audience && { audience }) }), [id, audience, voice]);
  return <PianoContext.Provider value={value}>{children}</PianoContext.Provider>;
}

/** @param {{stays?: boolean, progress?: object[], controls?: object[]}} [options] `stays`: it would be lost on another screen, so nothing moves it */
export function usePianoActivity(schema, payload, label, sharedSession, { stays = false, progress = null, controls = null } = {}) {
  const [id] = useState(mountId);
  const { parentId, audience } = useContext(PianoContext);
  useDeviceActivity(useMemo(() => payload && ({
    id, schema, focused: true, payload, label, ...(progress && { progress }), ...(controls && { controls }),
    ...((sharedSession || stays) && {contexts:[
      ...(sharedSession ? [{schema:'sharedSession',version:1,payload:{activityId:id,sessionId:sharedSession,role:'host'}}] : []),
      ...(stays ? [staysHere(id)] : []),
    ]}),
    ...(parentId && { parentId }), ...(audience && { audience }),
  }), [id, schema, payload, label, parentId, audience, sharedSession, stays, progress, controls]));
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
 * @param {string|null} exercise its title as the learner reads it: every viewer of this screen prints it
 * @param {boolean} performing
 * @param {{contentId, from, to, count?, playing?, label?, next?}|null} [at] the bars of the exercise's document on screen, as
 *   measure indices from 0; they are reported counted from 1. With the whole document on screen they say nothing of the
 *   place in it, so the bar being played (`playing`) is reported instead, when there is one
 * @param {string|null} [cover] the piece's picture
 */
export function usePianoPractice(exercise, performing, at = null, cover = null) {
  const { voice } = useContext(PianoContext);
  const { contentId, count, label, next } = at ?? {};
  const inPlay = at && count > 1 && at.from <= 0 && at.to >= count - 1 && Number.isInteger(at.playing) && at.playing >= 0 && at.playing < count;
  const from = inPlay ? at.playing : at?.from;
  const to = inPlay ? at.playing : at?.to;
  const progress = useMemo(() => (contentId && Number.isInteger(from) && Number.isInteger(to) && from >= 0 && to >= from
    ? [{ key: 'bars', kind: 'sequence', unit: 'items', noun: 'measure', direction: 'up', current: from + 1, to: to + 1,
      ...(count > to && { total: count }), rate: 0, advancing: false, contentId, ...(label && { label }), ...(next && { next }) }]
    : null), [contentId, from, to, count, label, next]);
  usePianoActivity('piano.practice', useMemo(() => exercise ? {
    instrument: 'Piano', ...(voice && { voice }), exercise, performing, ...(cover && { cover }),
  } : null, [exercise, voice, performing, cover]), 'Piano practice', undefined, { stays: true, progress });
}
