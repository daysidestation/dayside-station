import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { confirmedStorageOwner, onResourceSessionChange, resourceSession } from '@/lib/resourceSession.js';

export const useNoteSession = () => useSyncExternalStore(onResourceSessionChange, resourceSession);

// Targets may include entire pictures. Keep them out of React keys and logs.
export function useClipKey(...target) {
  const session = useNoteSession();
  const [current, setCurrent] = useState({ target, revision: 0, session, owner: confirmedStorageOwner() });
  if (target.some((value, index) => current.target[index] !== value)) {
    setCurrent({ target, revision: current.revision + 1, session, owner: confirmedStorageOwner() });
  } else if (current.session !== session) {
    // A shared capture cannot be re-submitted as a different person.
    if (current.owner || !confirmedStorageOwner()) return null;
    setCurrent({ ...current, session, owner: confirmedStorageOwner() });
  }
  return session + ':' + current.revision;
}

// Saves can finish after a replacement or after the host has closed.
export function useCurrentNote() {
  const session = useNoteSession();
  const active = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  return () => active.current && resourceSession() === session;
}
