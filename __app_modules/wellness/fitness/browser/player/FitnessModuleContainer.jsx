import {SupervisedActivity} from '../../../../household/supervision/browser/index.js';
import React, { useState, useRef, useCallback, useLayoutEffect, useMemo } from 'react';
import { createScope } from '../../../../../__capabilities/screen-host/portable/runtime/scope.mjs';
import { Presentation } from '../../../../../__capabilities/screen-host/browser/runtime.mjs';
import { adaptFitnessGuard, fitnessBindings, fitnessDecision, fitnessLaunch } from '../fitnessRuntime.js';
import { useOptionalFitnessContext } from "../context/FitnessContext.jsx";
import { getModule, getModuleManifest } from "../index.js";
import FitnessModuleErrorBoundary from "./FitnessModuleErrorBoundary.jsx";
import FitnessSidebar from "./FitnessSidebar.jsx";
import { HardwareAlert } from '../hardware/HardwareManager.jsx';
import "./FitnessModuleContainer.scss";

function StandaloneModule({ onClose, ...props }) {
  const exit = useRef(onClose);
  exit.current = onClose;
  const [scope, setScope] = useState(null);
  useLayoutEffect(() => {
    const lifetime = createScope(() => exit.current?.());
    setScope(lifetime);
    return lifetime.revoke;
  }, []);
  return scope && <AuthorizedFitnessModule {...props} scope={scope} />;
}

const AuthorizedFitnessModule = ({ moduleId, mode = 'standalone', deviceId = null, scope, bindings: hostBindings, config = {} }) => {
  const fitnessCtx = useOptionalFitnessContext();
  const supported = Boolean(fitnessCtx);
  const active = Boolean(fitnessCtx?.isSessionActive);
  const workout = useMemo(() => supported && Object.freeze({ active }), [supported, active]);
  const bindings = { ...hostBindings, ...fitnessBindings({ workout }) };
  const [, setLoading] = useState(true);
  const unregister = useRef(null);
  const registerCloseGuard = useCallback(guard => {
    unregister.current?.();
    unregister.current = guard ? scope.guard(adaptFitnessGuard(guard)) : null;
  }, [scope]);
  useLayoutEffect(() => () => unregister.current?.(), [scope]);
  const requestClose = useCallback(() => scope.close(), [scope]);

  // Only these legacy Fitness adapters consume roster and controller state.
  const legacy = useMemo(() => {
    const key = fitnessLaunch(moduleId)?.key;
    if (key === 'fitness:bank') return { userCollections: fitnessCtx?.userCollections };
    if (key === 'fitness:emulator') return {
      userCollections: fitnessCtx?.userCollections,
      getActivePlayerId: fitnessCtx?.getActivePlayerId ??
        (() => fitnessCtx?.fitnessSessionInstance?.roster?.[0]?.userId ?? null),
      btInventory: fitnessCtx?.btInventory,
    };
  }, [moduleId, fitnessCtx]);

  const decision = fitnessDecision(moduleId, bindings);
  if (decision !== 'ready') return <div role="status">Module unavailable</div>;
  const ModuleComponent = getModule(moduleId);
  const manifest = getModuleManifest(moduleId);
  if (!ModuleComponent) {
    return <div className="fitness-module-not-found">Module not found: {moduleId}</div>;
  }

  const content = (
    <Presentation mode="fitness" scope={scope} needs={fitnessLaunch(moduleId)} bindings={bindings}>
      <FitnessModuleErrorBoundary
        moduleId={moduleId}
        manifest={manifest}
        sessionInstance={fitnessCtx?.fitnessSessionInstance}
        onClose={requestClose}
      >
        <ModuleComponent
          mode={mode}
          registerCloseGuard={registerCloseGuard}
          onClose={requestClose}
          fitnessContext={legacy}
          deviceId={deviceId}
          config={config}
          onMount={() => setLoading(false)}
        />
      </FitnessModuleErrorBoundary>
    </Presentation>
  );

  if (manifest?.sidebar && mode !== 'minimal') {
    return (
      <div className={`fitness-module-container mode-${mode} has-sidebar`}>
        <div className="fitness-module-sidebar-layout">
          <div className="module-main-content">
            {content}
            <HardwareAlert />
          </div>
          <div className="module-sidebar">
            <FitnessSidebar mode="module" />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={`fitness-module-container mode-${mode}${manifest?.fullBleed ? ' is-full-bleed' : ''}`}>
      {content}
    </div>
  );
};

export default function FitnessModuleContainer(props) {
  const Module = props.scope ? AuthorizedFitnessModule : StandaloneModule;
  return (
    <SupervisedActivity activityId={`fitness:module:${props.moduleId}`}>
      <Module key={props.moduleId} {...props} />
    </SupervisedActivity>
  );
}
