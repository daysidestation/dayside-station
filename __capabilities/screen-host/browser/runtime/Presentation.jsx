import { createContext, useContext, useLayoutEffect, useMemo, useRef } from 'react';
import { select } from '../../portable/runtime/admission.mjs';

const Context = createContext(null);
export function usePresentation() {
  return useContext(Context);
}

export function Presentation({scope, needs, bindings, mode, dismissible = false, children}) {
  const services = useMemo(() => select(needs, bindings), [needs, bindings]);
  const lifecycle = useMemo(() => {
    const {signal, own, guard, close} = scope;
    return Object.freeze(mode === 'layout' ? {signal, own, ...(dismissible ? {close} : {})} : {signal, own, guard, close});
  }, [scope, mode, dismissible]);
  // The scope owns cleanup across effect replay. Release a replaced binding
  // immediately, while retaining unchanged services through rerenders.
  const owned = useRef(new Map());
  useLayoutEffect(() => {
    const current = new Set(Object.values(services));
    for (const [service, registration] of owned.current) {
      if (registration.scope === scope && current.has(service)) continue;
      registration.stop();
      owned.current.delete(service);
    }
    for (const service of current) {
      if (typeof service?.dispose !== 'function' || owned.current.has(service)) continue;
      owned.current.set(service, {scope, stop:scope.own(() => service.dispose())});
    }
  }, [services, scope]);
  const value = useMemo(() => Object.freeze({...services, lifecycle}), [services, lifecycle]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
