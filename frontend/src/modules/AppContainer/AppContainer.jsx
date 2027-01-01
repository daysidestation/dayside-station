import { useLoadingRegion } from '../../lib/ui/useLoadingRegion.js';
import { capabilities } from '../../../../shared/registration/generated/catalog.mjs';
import { getActionBus } from '../../../../__capabilities/screen-host/browser/input.mjs';
import { Presentation, bindInput, offerBack } from '../../../../__capabilities/screen-host/browser/runtime.mjs';
import { decide } from '../../../../__capabilities/screen-host/portable/runtime/admission.mjs';
import { createStack } from '../../../../__capabilities/screen-host/portable/runtime/stack.mjs';
import { createSlot } from '../../../../__capabilities/screen-host/portable/runtime/transition.mjs';
import { useRoomApp } from '../../composition/screens/RoomContext.js';
import {SupervisedActivity, useActivityScope} from '../../../../__app_modules/household/supervision/browser/index.js';
import { useEffect, useLayoutEffect, useState, useMemo, useRef, lazy, Suspense } from "react";
import { RouteActivity } from "../../../../__capabilities/screen-host/browser/publishers.mjs";
import "./AppContainer.scss";
import { FeatureOff, useFeatureOff } from '../Features/FeatureOff.jsx';
import { getApp } from "../../lib/appRegistry.js";
import { getChildLogger } from "../../lib/logging/singleton.js";
import { DataSlot } from "../../lib/ui/DataSlot.jsx";
import { PreviewContext } from "./PreviewContext.js";
import { itemExperienceProps } from "../../composition/participants/ItemExperience.js";

export function standaloneDestination(history) {
  return history.length > 1 ? -1 : '/';
}

export function parseAppInput(open) {
  const raw = open?.app || open?.open || open;
  if (typeof raw !== 'string') return {app: raw, param: open?.param || null};
  const slash = raw.indexOf('/');
  return {app: slash < 0 ? raw : raw.slice(0, slash), param: (slash < 0 ? null : raw.slice(slash + 1)) || open?.param || null};
}

/**
 * The one prop an app registered for a launch's item type receives: the
 * ItemExperience mount props `{payload, runtimeRef, onComplete, onExit}`.
 */
export function itemLaunchPropsForApp(entry, result, {onExit} = {}) {
  const registration = entry?.participantLaunch;
  if (!registration || registration.consumer?.id !== result?.consumer?.id || registration.consumer?.version !== result?.consumer?.version || registration.outputSchema !== result?.output?.schema) return {};
  try { return {itemLaunch: itemExperienceProps(result, {onExit})}; }
  catch { return {}; }
}

// True when `value` can be handed to an app as its `params` prop.
export function isAppParams(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

// Props an app receives from what opened it: the path param under the app's
// registered name, and the list item's own `params` object as `params`.
export function appPropsFromOpen(entry, open) {
  const { param } = parseAppInput(open);
  const props = {};
  if (entry?.param?.name && param) props[entry.param.name] = param;
  if (isAppParams(open) && isAppParams(open.params)) props.params = open.params;
  return props;
}

const declarations = new Map(Object.values(capabilities).filter(a => a.launch).map(a => [a.launch.key, a.launch]));
const empty = {};

function requestFor(open, mode) {
  const {app, param} = parseAppInput(open);
  return {id: app, param, params: open?.params ?? {}, mode, open};
}

// Screen overlays own this handle. Each attach (including effect replay) gets
// a new stack. Keep candidates mounted only as policy probes until admitted.
export function createAppHost() {
  let session;
  return {
    back: () => { if (!offerBack()) void session?.close(); },
    close: () => session?.close(),
    leave: () => session?.leave() ?? Promise.resolve('stale'),
    replace: (open, mode) => session?.start(requestFor(open, mode), true),
    attach(root, render, exit) {
      let rootResult;
      const stack = createStack(() => exit(rootResult));
      const frames = [root];
      function reportRoot(outcome) {
        const report = root.report;
        root.report = undefined;
        report?.(outcome);
      }
      let pending;
      let disposed = false;
      let serial = 0;
      const update = () => { if (!disposed) render([...frames]); };
      const active = () => frames.find(f => f.outer && f.outer === stack.active());
      const remove = frame => {
        const index = frames.indexOf(frame);
        if (index >= 0) frames.splice(index, 1);
        update();
      };
      function start(request, replace = false, onExit) {
        const caller = active();
        if (pending && replace) return Promise.resolve('busy');
        // A rejected root never acquired a slot. Replace the policy probe
        // itself, allowing the next request to create a fresh root.
        if (replace && !root.scope && !root.starting && !disposed) {
          reportRoot('unavailable');
          return new Promise(report => {
            root = {request, key: ++serial, report};
            frames[0] = root;
            update();
          });
        }
        if (!caller || pending || disposed || closing) return Promise.resolve('pending');
        if (!request || typeof request.id !== 'string' || !isAppParams(request.params)) return Promise.resolve('invalid');
        return new Promise(resolve => {
          caller.focus = document.activeElement;
          pending = {request, caller, replace, resolve, onExit, key: ++serial};
          frames.push(pending);
          update();
        });
      }
      function slotFor(outer, isRoot) {
        return createSlot({
          check: frame => frame.decision,
          mount(frame, scope) {
            frame.outer = outer;
            frame.slot.currentFrame = frame;
            frame.scope = {
              ...scope,
              close: result => scope.signal.aborted || active() === frame
                ? scope.close(result) : Promise.resolve('blocked'),
            };
            frame.bindInput = (subscribe, handle) => bindInput(scope,
              () => active() === frame ? scope : null, subscribe, handle);
            frame.navigation = {launch: (request, onExit) => active() === frame && !scope.signal.aborted
              ? start({id:request?.id, mode:request?.mode, params:request?.params}, false, onExit)
              : Promise.resolve('unavailable')};
            update();
            return () => remove(frame);
          },
          onExit: value => {
            if (isRoot) rootResult = value;
            void outer.close(value);
          },
        });
      }
      async function admit(frame) {
        if (disposed || frame.starting) return;
        if (frame.scope) {
          await stack.recheck();
          update();
          return;
        }
        if (frame.decision === 'pending' || (frame !== root && pending !== frame)) return;
        if (frame === root && frame.decision !== 'ready') {
          reportRoot(frame.decision);
          return;
        }
        frame.starting = true;
        let outcome = frame.decision;
        if (frame.caller && frame.caller !== active()) outcome = 'unavailable';
        if (outcome === 'ready' && frame.replace) {
          frame.slot = frame.caller.slot;
          outcome = await frame.slot.replace(frame);
        } else if (outcome === 'ready') {
          let mounting;
          const host = {
            check: () => frame.slot?.currentFrame?.decision ?? frame.decision,
            mount(_, outer) {
              frame.slot = slotFor(outer, frame === root);
              mounting = frame.slot.replace(frame);
              return frame.slot.revoke;
            },
            onExit: result => {
              if (frame.caller && !frame.caller.scope.signal.aborted && typeof frame.onExit === 'function') {
                frame.onExit(result);
              }
            },
          };
          outcome = await stack.push(host, frame.request, () => {
            if (frame.slot?.currentFrame) frame.slot.currentFrame.restoreFocus = true;
            update();
          });
          if (mounting) outcome = await mounting;
        }
        if (disposed) return;
        frame.starting = false;
        if (frame === root) reportRoot(outcome);
        if (pending === frame) {
          pending = undefined;
          frame.resolve(outcome);
          if (outcome !== 'ready') remove(frame);
        }
      }
      let closing;
      session = {
        start, admit, token:root.token,
        leave() {
          if (pending || frames.length > 1) return Promise.resolve('blocked');
          return session.close();
        },
        close() {
          const frame = active();
          if (closing) return closing;
          if (frame) {
            closing = frame.scope.close().finally(() => { closing = undefined; });
            return closing;
          }
          if (pending) return Promise.resolve('blocked');
          if (!root.scope && !root.starting) {
            reportRoot('unavailable');
            exit();
            return Promise.resolve('closed');
          }
          return Promise.resolve('blocked');
        },
      };

      update();
      return () => {
        disposed = true;
        pending?.resolve('unavailable');
        stack.dispose();
        session = undefined;
        // A Strict Mode replay reattaches the same request synchronously.
        queueMicrotask(() => {
          if (!root.token || session?.token !== root.token) reportRoot('unavailable');
        });
      };
    },
    admit: frame => session?.admit(frame),
  };
}

function CodeFallback({ entry, timing }) {
  useLayoutEffect(() => { timing.begin(!entry.placeholder); }, [entry, timing]);
  return <DataSlot timing={timing} style={{ height: '100%' }} name={entry.label} outcome="loading" placeholder={entry.placeholder} />;
}

function CodeReady({ timing }) {
  useLayoutEffect(() => { timing.finish('loaded'); }, [timing]);
  return null;
}

function AppFrame({frame, host, visible, clear, standalone, preview, participantLaunch, bindings}) {
  const {id:app, mode, params, param, open} = frame.request;
  const entry = getApp(app);
  const codeTiming = useLoadingRegion(app, 'launch', null, 'code');
  const needs = declarations.get(app);
  const allowed = useRoomApp(app);
  const featureOff = useFeatureOff(feature => feature.screenApps.includes(app));
  const activityId = app === 'school' ? 'school:workspace' : `app:${app}`;
  const supervision = useActivityScope();
  const input = useMemo(() => {
    if (!frame.bindInput) return undefined;
    const stream = bindings.input;
    if (stream) return Object.freeze({
      subscribe: handle => frame.bindInput(receive => stream.subscribe(receive), handle),
      ...(stream.dispose && {dispose: () => stream.dispose()}),
    });
    const keys = ['navigate', 'select', 'escape'];
    const capture = (actions, handle) => frame.bindInput(
      receive => getActionBus().capture(keys.filter(key => actions.includes(key)), receive), handle);
    return Object.freeze({capture, subscribe: handle => capture(keys, handle)});
  }, [bindings.input, frame.bindInput]);
  const services = useMemo(() => ({...bindings, navigation: frame.navigation, input}), [bindings, frame.navigation, input]);
  // Navigation is provided by the slot as soon as it admits the frame.
  const available = Object.keys(bindings).filter(key => bindings[key] != null);
  available.push('navigation', 'input');
  const decision = !needs ? 'invalid' : decide(needs, {
    valid: Boolean(entry && isAppParams(params) && (!param || typeof param === 'string')),
    access: needs.modes.includes(mode), room: allowed, enabled: !featureOff,
    supervised: !supervision?.restricted || supervision.activityId === activityId,
  }, available);
  useLayoutEffect(() => { frame.decision = decision; }, [decision, frame]);
  useEffect(() => { void host.admit(frame); }, [decision, host, frame]);
  useLayoutEffect(() => {
    if (visible && frame.restoreFocus && decision === 'ready') {
      frame.restoreFocus = false;
      frame.focus?.focus();
    }
  });
  const Component = useMemo(() => entry ? lazy(entry.component) : null, [entry]);
  const close = frame.scope?.close;
  const launchProps = useMemo(() => itemLaunchPropsForApp(entry, participantLaunch, {onExit:close}), [entry, participantLaunch, close]);
  if (allowed === null || (!frame.scope && frame.caller)) return null;
  if (!allowed) return <div role="alert">This app is unavailable on this screen.</div>;
  if (featureOff) return <FeatureOff feature={featureOff} />;
  if (!entry) {
    const name = typeof app === 'string' && app ? `“${app}”` : 'that name';
    return (
      <div className="app-container-missing" role="status">
        <h2>There is no app here</h2>
        <p>No app is called {name}. The address may be mistyped, or the app may open somewhere else.</p>
        <button type="button" onClick={() => clear?.()}>Go back</button>
        {standalone && <a href="/">Open the home page</a>}
      </div>
    );
  }
  const appProps = {clear:close, ...launchProps, ...(open ? appPropsFromOpen(entry, open) : {params})};
  if (app === 'school') appProps.standalone = standalone && !preview;
  const mounted = decision === 'ready' && frame.scope && !frame.scope.signal.aborted && (
    <Presentation scope={frame.scope} needs={needs} bindings={services} mode={mode}>
      <Suspense fallback={<CodeFallback timing={codeTiming} entry={entry} />}>
        <CodeReady timing={codeTiming} />
        {visible && !preview && <RouteActivity key={app} appId={app} label={entry.label} embedded={!standalone || app === 'school'} />}
        <Component {...appProps} />
      </Suspense>
    </Presentation>
  );
  const navigable = needs?.requires.includes('navigation') || needs?.optional.includes('navigation');
  return (
    <SupervisedActivity activityId={activityId}>
      {decision === 'unavailable' ? <div role="alert">Missing services: {needs.requires.filter(k => !available.includes(k)).join(', ')}</div>
        : decision !== 'ready' ? <div role="alert">This launch is unavailable.</div>
        : standalone || navigable ? <div hidden={!visible} className={standalone ? 'app-container-page' : undefined}>{mounted}</div> : mounted}
    </SupervisedActivity>
  );
}

function AppSession({open, mode, clear, appHost, registerHost, onDecision, participantLaunch, standalone, preview, bindings = empty}) {
  const [host] = useState(() => appHost ?? createAppHost());
  const [initial] = useState(() => ({open, onDecision}));
  const [frames, setFrames] = useState([]);
  const exit = useRef(clear);
  exit.current = clear;
  useLayoutEffect(() => {
    const root = {key:0, request:requestFor(initial.open,mode), report: initial.onDecision, token:initial};
    getChildLogger({app:'app-container'}).info('app-container-open', {app:root.request.id, param:root.request.param});
    const release = registerHost?.(host);
    const detach = host.attach(root, setFrames, result => {
      release?.();
      exit.current?.(result);
    });
    return () => { release?.(); detach(); };
  }, [host, mode, initial, registerHost]);
  useEffect(() => {
    const escape = event => {
      if (event.key !== 'Escape') return;
      // Screen and menu hosts already received the bus action. A standalone
      // page receives device Back only through deliverPress's window fallback.
      if (event.__gamepadSynthetic && !standalone && (appHost || registerHost)) return;
      queueMicrotask(() => {
        if (event.defaultPrevented) return;
        if (event.__gamepadSynthetic) host.back();
        else host.close();
      });
    };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [appHost, registerHost, host, standalone]);
  const top = frames.findLast(frame => frame.scope && !frame.scope.signal.aborted);
  return <PreviewContext.Provider value={Boolean(preview)}>
    {frames.map(frame => <AppFrame key={frame.key} frame={frame} host={host} visible={frame===top}
      clear={clear} standalone={standalone} preview={preview} bindings={bindings}
      participantLaunch={frame.key===0 ? participantLaunch : undefined}/>)}
  </PreviewContext.Provider>;
}

export default function AppContainer({mode, ...props}) {
  const launchMode = mode ?? (props.standalone ? 'standalone' : 'agenda');
  const {app, param} = parseAppInput(props.open);
  return <AppSession key={JSON.stringify([app,param,props.open?.params,launchMode,props.preview])} {...props} mode={launchMode}/>;
}

export function StandaloneApp({navigate, open}) {
  const [host] = useState(createAppHost);
  const [destination] = useState(() => {
    const {history, location} = window;
    const saved = history.state;
    if (saved?.appBack === location.href && (saved.destination === '/' || saved.destination === -1)) {
      return saved.destination;
    }
    return standaloneDestination(history);
  });
  const leaving = useRef(false);
  useLayoutEffect(() => {
    // Keep Back on this route until its active frame permits departure. Keep
    // BrowserRouter's key and index intact, including during effect replay.
    const {history} = window;
    const url = window.location.href;
    const state = {...history.state, appBack: url, destination};
    if (history.state?.appBack !== url) history.pushState(state, '', url);
    const back = event => {
      if (leaving.current) return;
      event.stopImmediatePropagation();
      history.pushState(state, '', url);
      host.back();
    };
    window.addEventListener('popstate', back, true);
    return () => window.removeEventListener('popstate', back, true);
  }, [host, destination]);
  return <AppContainer standalone mode="standalone" appHost={host} open={open}
    clear={() => {
      leaving.current = true;
      navigate(destination === -1 ? -2 : destination);
    }} />;
}
