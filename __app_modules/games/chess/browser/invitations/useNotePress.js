import { useEffect, useRef } from 'react';

/**
 * `onPress(note)` for each key struck while no other key is held: a chord being played is not a press. `activeNotes` is
 * the Map of held notes both piano hosts keep. Nothing is read while `enabled` is false.
 */
export function useNotePress(activeNotes, onPress, { enabled = true } = {}) {
  const before = useRef(new Set());
  const pressRef = useRef(onPress);
  pressRef.current = onPress;
  useEffect(() => {
    const now = new Set(activeNotes ? activeNotes.keys() : []);
    const struck = [...now].filter((note) => !before.current.has(note));
    before.current = now;
    if (enabled && struck.length === 1 && now.size === 1) pressRef.current?.(struck[0]);
  }, [activeNotes, enabled]);
}
