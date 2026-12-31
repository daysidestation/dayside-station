import { createContext, useContext, useLayoutEffect, useRef } from 'react';

export const Stage = createContext(null);
export function useCallStage() { return useContext(Stage); }

/** A destination for this session's open activity. An inactive slot yields to the previous one. */
export function CallStage({ active = true, compact = false, className }) {
  const { register } = useCallStage();
  const slot = useRef(null);
  useLayoutEffect(() => {
    if (active) return register(slot.current, compact);
  }, [active, compact, register]);
  return active ? <div ref={slot} className={className} /> : null;
}
