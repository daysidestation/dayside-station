import React, { useContext, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { decide } from '../../portable/runtime/admission.mjs';
import { createScope } from '../../portable/runtime/scope.mjs';
import { ScreenDataContext } from '../data/ScreenDataProvider.jsx';
import { Presentation } from './Presentation.jsx';

const unavailable = <span role="status">Unavailable</span>;
const noSources = [];
const allowed = {valid:true, enabled:true, access:true, supervised:true, room:true};

export function WidgetPlacement({name, meta, host = {}, sole, dismiss, children}) {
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
    needs={needs} bindings={bindings} sources={sources} configured={configured} dismiss={dismiss}>
    {children}
  </Placement>;
  return host.RoomPlacement && meta.launchKey
    ? <host.RoomPlacement app={meta.launchKey}>{placement}</host.RoomPlacement>
    : placement;
}

export function Placement({identity, decision, ...props}) {
  if (decision !== 'ready') return unavailable;
  return <LivePlacement key={JSON.stringify([identity, props.sources])} {...props} />;
}

function LivePlacement({needs, bindings, sources = noSources, configured = sources, dismiss, children}) {
  const [scope, setScope] = useState(null);
  const exit = useRef(dismiss);
  useLayoutEffect(() => { exit.current = dismiss; }, [dismiss]);
  useLayoutEffect(() => {
    const lifetime = createScope(result => exit.current?.(result));
    setScope(lifetime);
    return lifetime.revoke;
  }, []);

  if (!scope) return null;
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
