import { useCallback, useEffect, useRef, useState } from 'react';
import { marketApi } from '../market/marketApi.js';
import { useBankRead } from './useBankRead.js';

export function useBank(person) {
  const read = useCallback(() => marketApi.bank(person), [person]);
  const { data: bank, reload: refresh, ...status } = useBankRead(person ? read : null);
  return { bank, refresh, ...status };
}

/**
 * Call `onIdle` after `ms` with no touch while `armed`. `bump` restarts the clock.
 * Private balances must not stay on a shared screen, but the bank never closes
 * on a child without warning: for the last `warnMs` it counts down (`left`,
 * whole seconds) and any touch cancels it.
 */
export function useIdle({ armed, ms, onIdle, warnMs = 10000 }) {
  const [tick, setTick] = useState(0);
  const [left, setLeft] = useState(null);
  const cb = useRef(onIdle);
  cb.current = onIdle;
  useEffect(() => {
    setLeft(null);
    if (!armed) return undefined;
    const warn = Math.max(0, ms - warnMs);
    let iv = null;
    const end = Date.now() + ms;
    const w = setTimeout(() => {
      const show = () => setLeft(Math.max(1, Math.ceil((end - Date.now()) / 1000)));
      show(); iv = setInterval(show, 250);
    }, warn);
    const t = setTimeout(() => { clearInterval(iv); setLeft(null); cb.current?.(); }, ms);
    return () => { clearTimeout(w); clearTimeout(t); clearInterval(iv); };
  }, [armed, ms, warnMs, tick]);
  const bump = useCallback(() => setTick((n) => n + 1), []);
  return { bump, left };
}
