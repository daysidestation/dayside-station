import { useLoadingRegion } from '#frontend/lib/ui/useLoadingRegion.js';
import React, { createContext, useContext, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { decide } from '../../portable/runtime/admission.mjs';
import { createScope } from '../../portable/runtime/scope.mjs';
import { ScreenDataActionsContext, ScreenDataContext, ScreenDataFailuresContext } from '../data/ScreenDataProvider.jsx';
import { DataSlot } from '../../../../frontend/src/lib/ui/DataSlot.jsx';
import { offerBack } from './input.js';
import { Presentation } from './Presentation.jsx';

const unavailable = <span role="status">Unavailable</span>;
const noSources = [];
const allowed = {valid:true, enabled:true, access:true, supervised:true, room:true};

// A dismissible overlay can protect its own dismissal without giving
// layout widgets a navigation or app lifecycle API.
const DismissGuard = createContext(null);
export function useDismissGuard() { return useContext(DismissGuard); }

export function WidgetPlacement({name, meta, host = {}, sole, dismiss, owner, children}) {
  if (!Array.isArray(meta?.requires) || !Array.isArray(meta?.optional)) return unavailable;
  const disabled = host.featureOff?.(meta.feature, name);
  if (disabled) return sole && host.recovery ? host.recovery(disabled) : unavailable;
  const sources = meta.dataSources ?? noSources;
  const needs = {
    requires: meta.requires,
    optional: [...meta.optional, ...(sources.length ? ['data'] : [])],
  };
  // Never pass through an unfiltered host data service.
  const {data: _data, ...bindings} = host.bindings ?? {};
  const available = Object.keys(bindings).filter(key => bindings[key] != null);
  const configured = sources.filter(key => !host.sources || Object.hasOwn(host.sources, key));
  if (configured.length) available.push('data');
  const checks = host.checks ? host.checks(name, meta) : allowed;
  const placement = <Placement identity={name} decision={decide(needs, checks, available)}
    needs={needs} bindings={bindings} sources={sources} configured={configured} dismiss={dismiss} owner={owner}>
    <Hydration widgetId={name} name={meta.label ?? name} placeholder={meta.placeholder} waitsFor={configured.filter(key => (meta.waitsFor ?? sources).includes(key))}>
      {children}
    </Hydration>
  </Placement>;
  return host.RoomPlacement && meta.launchKey
    ? <host.RoomPlacement app={meta.launchKey}>{placement}</host.RoomPlacement>
    : placement;
}

/**
 * Holds a widget's place with the shape it declares until every source it waits for
 * has answered. A widget is not mounted before that, so it never draws a guess.
 * No element is added around loaded content: panels style their direct children.
 */
function Hydration({widgetId, name, placeholder: Placeholder, waitsFor, children}) {
  const store = useContext(ScreenDataContext);
  const failures = useContext(ScreenDataFailuresContext);
  const { refetch } = useContext(ScreenDataActionsContext);
  const missing = waitsFor.filter(key => store[key] == null);
  // An answer of null is an answer: the space stays, with nothing in it.
  const waiting = missing.some(key => !Object.hasOwn(store, key));
  const outcome = !missing.length ? 'loaded' : missing.some(key => failures[key]) ? 'failed' : waiting ? 'loading' : 'empty';
  const timing = useLoadingRegion(widgetId, 'sources', outcome, 'host', !Placeholder);
  useLayoutEffect(() => {
    if (outcome === 'loading' && Placeholder) timing.show();
  }, [timing, outcome, Placeholder]);
  if (!missing.length) return children;
  if (outcome === 'loading' && Placeholder) return <Placeholder />;
  return <DataSlot timing={timing} name={name} outcome={outcome} placeholder={Placeholder} empty="reserve"
    onRetry={() => missing.forEach(key => refetch(key))} />;
}

export function Placement({identity, decision, ...props}) {
  if (decision !== 'ready') return unavailable;
  return <LivePlacement key={JSON.stringify([identity, props.sources])} {...props} />;
}

function LivePlacement({needs, bindings, sources = noSources, configured = sources, dismiss, owner, children}) {
  const [scope, setScope] = useState(null);
  const exit = useRef(dismiss);
  useLayoutEffect(() => { exit.current = dismiss; }, [dismiss]);
  useLayoutEffect(() => {
    const lifetime = createScope(result => exit.current?.(result));
    if (owner) owner.placement = {
      close: lifetime.close,
      leave: lifetime.close,
      back: () => { if (!offerBack()) void lifetime.close(); },
    };
    setScope(lifetime);
    return () => {
      if (owner) delete owner.placement;
      lifetime.revoke();
    };
  }, [owner]);

  if (!scope || scope.signal.aborted) return null;
  if (owner) children = <DismissGuard.Provider value={scope.guard}>{children}</DismissGuard.Provider>;
  if (!sources.length) {
    return <Presentation mode="layout" scope={scope} needs={needs} bindings={bindings}
      dismissible={typeof dismiss === 'function'}>{children}</Presentation>;
  }
  return <BoundPlacement scope={scope} needs={needs} bindings={bindings}
    sources={sources} configured={configured} dismissible={typeof dismiss === 'function'}>
    {children}
  </BoundPlacement>;
}

function BoundPlacement({scope, sources, configured, bindings, ...props}) {
  const store = useContext(ScreenDataContext);
  const values = Object.fromEntries(configured.filter(name => Object.hasOwn(store, name))
    .map(name => [name, store[name]]));
  // A synchronous read in the child render sees this snapshot. Notify
  // subscribers only once React has committed the provider update.
  const current = useRef(values);
  current.current = values;
  const committed = useRef(values);
  const listeners = useRef(new Set());
  useLayoutEffect(() => {
    const previous = committed.current;
    committed.current = values;
    for (const {name, listener} of [...listeners.current]) {
      if (!Object.is(previous[name], values[name])) listener(values[name]);
    }
  }, [values]);

  const data = useMemo(() => Object.freeze({
    read(name) {
      if (!scope.signal.aborted && sources.includes(name) && Object.hasOwn(current.current, name)) {
        return current.current[name];
      }
    },
    subscribe(name, listener) {
      if (!sources.includes(name) || scope.signal.aborted) return () => {};
      const entry = {name, listener};
      listeners.current.add(entry);
      return scope.own(() => listeners.current.delete(entry));
    },
  }), [scope, sources]);
  const services = useMemo(() => ({...bindings, data}), [bindings, data]);
  return <Presentation {...props} mode="layout" scope={scope} bindings={services} />;
}
