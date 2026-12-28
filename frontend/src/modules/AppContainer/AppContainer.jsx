import { useRoomApp } from '../../composition/screens/RoomContext.js';
import {SupervisedActivity} from '../../../../__app_modules/household/supervision/browser/index.js';
import { useEffect, useMemo, lazy, Suspense } from "react";
import { RouteActivity } from "../../../../__capabilities/screen-host/browser/publishers.mjs";
import "./AppContainer.scss";
import { FeatureOff, useFeatureOff } from '../Features/FeatureOff.jsx';
import { getApp } from "../../lib/appRegistry.js";
import { getChildLogger } from "../../lib/logging/singleton.js";
import { PreviewContext } from "./PreviewContext.js";
import { itemExperienceProps } from "../../composition/participants/ItemExperience.js";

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

// `preview`: the app is shown in an admin preview; recorders and uploads inside it stay off.
export default function AppContainer({ open, clear, participantLaunch, standalone = false, preview = false }) {
  // Parse app string - may contain param after slash (e.g., "art/nativity")
  const {app, param} = parseAppInput(open);
  const hasParams = isAppParams(open) && isAppParams(open.params);
  const logger = useMemo(() => getChildLogger({ app: 'app-container' }), []);

  useEffect(() => {
    logger.info('app-container-open', { app, param, hasParams });
  }, [app, param, hasParams, logger]);

  useEffect(() => {
    const handleKeyDown = event => {
      if (event.key === "Escape") {
        clear();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [clear]);

  const allowed = useRoomApp(app);
  const featureOff = useFeatureOff(feature => feature.screenApps.includes(app));
  const entry = getApp(app);

  const Component = useMemo(() => entry ? lazy(entry.component) : null, [entry]);
  const launchProps = useMemo(() => itemLaunchPropsForApp(entry, participantLaunch, {onExit: clear}), [entry, participantLaunch, clear]);

  if (allowed === null) return null;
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

  const appProps = { clear, ...launchProps, ...appPropsFromOpen(entry, open) };

  if (app === 'school') appProps.standalone = standalone && !preview;
  const activityId = app === 'school' ? 'school:workspace' : `app:${app}`;
  const mounted = <Component {...appProps} />;
  return (
    <PreviewContext.Provider value={Boolean(preview)}>
      <SupervisedActivity activityId={activityId}>
        <Suspense fallback={null}>
          {!preview && <RouteActivity key={app} appId={app} label={entry?.label} embedded={!standalone || app === 'school'} />}
          {/* These apps fill the screen that holds them. On a page of its own, the window is that screen. */}
          {standalone ? <div className="app-container-page">{mounted}</div> : mounted}
        </Suspense>
      </SupervisedActivity>
    </PreviewContext.Provider>
  );
}
