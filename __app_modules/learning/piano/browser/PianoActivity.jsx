import { createContext, useContext, useMemo, useState } from 'react';
import { mountId, useDeviceActivity } from '../../../../__capabilities/screen-host/browser/activity.mjs';

// A Learn drill runs inside an open score and updates that same activity.
export const ScoreRunContext = createContext(null);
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

export function usePianoPractice(exercise, performing) {
  const { voice } = useContext(PianoContext);
  usePianoActivity('piano.practice', useMemo(() => exercise ? {
    instrument: 'Piano', ...(voice && { voice }), exercise, performing,
  } : null, [exercise, voice, performing]), 'Piano practice');
}
