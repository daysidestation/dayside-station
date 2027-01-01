import { InheritedLaunch } from '../experiences/usePartyActivity.js';
// Shell root: outer flow (loading → set-picker → team-setup → buzzer-bind →
// playing → results). Mounts the selected game from the registry
// during 'playing'. Game-agnostic — knows nothing of any game's own content or rules.
import {contentReturnUrl} from '../../../../../__capabilities/screen-host/browser/return-navigation.mjs';
import {participantSessionAttachment} from '../participants/participantSessionAttachment.js';
import React, { useContext, useReducer, useEffect, useLayoutEffect, useState, useCallback, useMemo, useRef } from 'react';
import { useWebSocketStatus, useWebSocketSubscription } from '@/hooks/useWebSocket.js';
import { DataSlot } from '@/lib/ui/DataSlot.jsx';
import { SkeletonText } from '@/lib/ui/Skeleton.jsx';
import { flowReducer, initialFlowState } from "./flowReducer.js";
import { fetchSession } from "../../../../../__capabilities/gaming/browser/platform/api/sessionClient.js";
import { fetchBoot, createSession, canResumeSavedSession } from "./sessionClient.js";
import TeamSetup from "../setup/TeamSetup.jsx";
import { useBuzzers } from "../interaction/useBuzzers.js";
import TitleCard from "../../../../../__capabilities/gaming/browser/platform/ui/TitleCard.jsx";
import PartyGamesResults from "../ui/PartyGamesResults.jsx";
import { EXPERIENCE_REGISTRY } from "./experienceRegistry.js";
import { presentationFor, seatedParticipantIds, seededPresentationModes, validPresentationModes } from "./itemParams.js";
import { declaredAudioChannels, experienceFor, historyPolicyOf, shellFor } from "./experienceShell.js";
import "./PartyGamesApp.scss";
import { useScopedRemoteControls } from "../../../../../__capabilities/screen-host/browser/input.mjs";
import getLogger from '@/lib/logging/Logger.js';
import "../../../../../__capabilities/gaming/browser/platform/ui/fonts.js";
import { acquireGamepadInputHost, bindNextGamepadPress, cancelPendingGamepadBind, clearGamepadRoleBindings } from "../../../../../__capabilities/screen-host/browser/input.mjs";
import { saveBuzzerBindings, loadBuzzerBindings, forgetBuzzerBindings } from "./buzzerBindingStore.js";
import { getActionBus } from "../../../../../__capabilities/screen-host/browser/input.mjs";
import EffectOverlay from "../effects/EffectOverlay.jsx";
import PartyGamesExperience from "./PartyGamesExperience.jsx";
import { AudioCueEngine } from "../effects/AudioCueEngine.js";
import PartyStage from "../../../../../__capabilities/gaming/browser/platform/ui/PartyStage.jsx";
import GameButton from "../../../../../__capabilities/gaming/browser/platform/ui/GameButton.jsx";
import CompanionPanel from "../../../../../__capabilities/gaming/browser/platform/ui/CompanionPanel.jsx";

export function PartyGamesShape({ count = 4 }) {
  return (
    <div className="party-games__sets" aria-hidden="true">
      <TitleCard title="Party Games" subtitle={<SkeletonText width="10ch" center />} />
      {Array.from({ length: count }, (_, i) => (
        <div className="party-games__set-card" key={i}>
          <strong><SkeletonText width="9ch" /></strong>
          <SkeletonText width="85%" />
          <SkeletonText width="50%" />
        </div>
      ))}
    </div>
  );
}

// Corner QR the host scans to open the mobile companion for this session.
// Uses the existing /api/v1/qrcode SVG endpoint — no client QR library.
function HostQr({ sessionId }) {
  if (!sessionId) return null;
  const hostUrl = `${window.location.origin}/party-games/host/${sessionId}`;
  return <CompanionPanel title="Host controller" url={hostUrl} size={82} />;
}

function BuzzerBind({ seats, onDone, onBack }) {
  const [bound, setBound] = useState({});
  const { arbiter, startBind, bindingTeamId } = useBuzzers({ teams: seats, onLock: () => {} });
  useEffect(() => {
    const boundByGamepad = (event) => { if (event.detail?.phase === 'press' && event.detail.role_binding) setBound((value) => ({ ...value, [event.detail.role_binding]: true })); };
    window.addEventListener('gaming:interaction', boundByGamepad); return () => window.removeEventListener('gaming:interaction', boundByGamepad);
  }, []);
  // A pending gamepad bind swallows the next controller press. Drop it once the
  // team is bound by any source (key, WS, gamepad) and when this screen leaves.
  useEffect(() => { if (!bindingTeamId) cancelPendingGamepadBind(); }, [bindingTeamId]);
  useEffect(() => () => cancelPendingGamepadBind(), []);
  // Bindings live in THIS phase's arbiter; onDone hands them to the flow so
  // the game's own arbiter can restore them (they'd be lost otherwise).
  return (
    <div className="party-games__bind">
      <TitleCard title="Buzzer check" subtitle="Bind each team's buzzer, or skip" />
      <p>Choose a team, then press its buzzer. Test each one or continue without hardware.</p>
      <div className="party-games__bind-list">{seats.map((team) => (
        <button key={team.id} type="button"
          className={bindingTeamId === team.id ? 'is-binding' : ''}
          onClick={() => { startBind(team.id); bindNextGamepadPress(team.id); }}>
          {team.name}: {bindingTeamId === team.id ? 'Press your buzzer…' : (bound[team.id] ? 'Bound ✓' : `Buzzer ${team.slot?.replace('slot_', '') || '?'}`)}
        </button>
      ))}</div>
      <div className="party-games__bind-actions"><GameButton tone="quiet" onClick={() => { clearGamepadRoleBindings(); onBack(); }}>Back</GameButton><GameButton tone="primary" autoFocus onClick={() => onDone(arbiter.bindings())}>Start game</GameButton></div>
    </div>
  );
}

// The app's own canonical routes (the screen route `<screen>/party-games/<definition>`
// and `/app/party-games/...`). Any other route is the host's, which names the return.
const OWN_SCREEN_ROUTE = /^\/screens?\/[^/]+\/party-games(?:\/|$)/;
const OWN_APP_ROUTE = /^\/app\/party-games(?:\/|$)/;

/** The return route a host put in the URL (same origin, path only), or null. */
function hostReturnRoute() {
  const saved = new URLSearchParams(window.location.search).get('return_to');
  if (!saved?.startsWith('/')) return null;
  try {
    const target = new URL(saved, window.location.origin);
    if (target.origin === window.location.origin) return `${target.pathname}${target.search}${target.hash}`;
  } catch { /* An invalid return target falls back to the screen root. */ }
  return null;
}

// Also an ItemExperience: `itemLaunch` is {payload, runtimeRef, onComplete, onExit}.
export default function PartyGamesApp({ dismiss, clear, definitionId, param, appPath, itemLaunch, params }) {
  // Mounted as a screen widget (gets `dismiss`) or via /app/:appId (gets `clear`).
  const shellExit = dismiss || clear;
  const rootRef = useRef(null);
  const creation = useRef(null);
  const audioRef = useRef(null);
  const completedSession = useRef(null);
  const currentSession = useRef(null);
  const [sourceAttachment, setSourceAttachment] = useState(null);
  // List item params (see itemParams.js). A launch brings its own people and
  // settings, so item params never apply to it.
  const inheritedLaunch = useContext(InheritedLaunch);
  const itemParams = useRef(itemLaunch ? null : params || null);
  const [launch] = useState(() => {
    const raw = definitionId || param || appPath || '';
    const queryIndex = raw.indexOf('?');
    const query = new URLSearchParams(itemLaunch ? '' : (queryIndex < 0 ? window.location.search : raw.slice(queryIndex + 1)));
    return {
      definition: queryIndex < 0 ? raw : raw.slice(0, queryIndex),
      ...(query.get('history') === 'disabled' ? { historyPolicy: 'disabled' } : {}),
    };
  });
  const requested = launch.definition;
  const activeSessionKey = (id) => `party-games:${id}:${launch.historyPolicy === 'disabled' ? 'test:' : ''}active-session`;
  const requestedDefinition = requested.includes(':') ? requested : null;
  const requestedGame = requestedDefinition ? null : requested;
  // A direct-route mount has no originating menu stack beneath its overlay.
  // Capture that fact before the durable URL effect changes menu launches too.
  // A host route that opened this app (it supplies the return route) stays the
  // durable URL; the app's own route is rewritten to name the game.
  const [mountRoute] = useState(() => {
    const ownRoute = OWN_SCREEN_ROUTE.test(window.location.pathname);
    const hostRoute = !ownRoute && /^\/screens?\/[^/]+\/.+/.test(window.location.pathname) && Boolean(hostReturnRoute());
    return { ownRoute, hostRoute, friendlyPath: hostRoute ? window.location.pathname : null };
  });
  const { friendlyPath } = mountRoute;
  const needsDocumentReturn = mountRoute.ownRoute || mountRoute.hostRoute;
  // Without a host return route, return to where the app was opened (less its own route).
  const [returnTo] = useState(() => hostReturnRoute()
    || window.location.pathname.replace(/\/party-games(?:\/.*)?$/, '') || '/');
  const effectiveReturnTo = sourceAttachment?.returnTo ? contentReturnUrl(sourceAttachment.returnTo, window.location.pathname) : returnTo;
  const restoreLocation = useCallback(() => {
    window.history.replaceState({}, '', effectiveReturnTo);
  }, [effectiveReturnTo]);
  const exit = useCallback(() => {
    audioRef.current?.stopAll('app-exit');
    if (needsDocumentReturn || (sourceAttachment && OWN_APP_ROUTE.test(window.location.pathname))) {
      window.location.replace(effectiveReturnTo);
      return;
    }
    restoreLocation(); shellExit?.();
  }, [needsDocumentReturn, effectiveReturnTo, restoreLocation, shellExit, sourceAttachment]);
  const [attachment, setAttachment] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    // Embedded previews must not inherit a previous game's ambient URL attachment.
    const directRoute = mountRoute.ownRoute || mountRoute.hostRoute || OWN_APP_ROUTE.test(window.location.pathname);
    const diagnosticSessionId = !itemLaunch && directRoute ? params.get('diagnostic_session') : null;
    const explicitSessionId = itemLaunch?.runtimeRef.id || (directRoute ? params.get('session') : null);
    let savedSessionId = null;
    if (!diagnosticSessionId && !explicitSessionId && requestedDefinition) {
      try { savedSessionId = window.localStorage.getItem(activeSessionKey(requestedDefinition)); }
      catch { savedSessionId = null; }
    }
    return { diagnosticSessionId, sessionId: explicitSessionId || savedSessionId, savedSession: Boolean(savedSessionId) };
  });
  const [flow, dispatchFlow] = useReducer(flowReducer, initialFlowState);
  currentSession.current = flow.sessionId;
  // The channels experiences declare; the game host stops them when a game unmounts.
  const audioChannels = useMemo(() => declaredAudioChannels(EXPERIENCE_REGISTRY), []);
  const audio = useMemo(() => new AudioCueEngine({ pack: flow.config?.sounds?.pack, mute: flow.config?.defaults?.mute }), [flow.config?.sounds?.pack, flow.config?.defaults?.mute]);
  audioRef.current = audio;
  useEffect(() => () => audio.stopAll('owner-unmount'), [audio]);
  const [bootAttempt, setBootAttempt] = useState(0);
  const [confirmExit, setConfirmExit] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [reconciledSession, setReconciledSession] = useState(null);
  const logger = useMemo(() => getLogger().child({ component: 'party-games' }), []);
  const paramsLogged = useRef(false);
  useEffect(() => {
    const applied = itemParams.current;
    if (!applied || paramsLogged.current) return;
    paramsLogged.current = true;
    // Item presentation modes seed the lobby's picks; people are picked in the lobby.
    logger.info('party-games.item-params-applied', {
      definitionId: launch.definition,
      presentationModeCount: Object.keys(validPresentationModes(applied, shellFor(EXPERIENCE_REGISTRY, { definitionId: launch.definition }).perParticipantPresentation)).length,
    });
  }, [launch, logger]);
  const backActionRef = useRef(null);
  const forwardActionRef = useRef(null);
  const registerBackAction = useCallback((handler) => {
    backActionRef.current = handler;
    return () => { if (backActionRef.current === handler) backActionRef.current = null; };
  }, []);
  const registerForwardAction = useCallback((handler) => {
    forwardActionRef.current = handler;
    return () => { if (forwardActionRef.current === handler) forwardActionRef.current = null; };
  }, []);
  // Experiences can claim remote actions before shell focus/back handling.
  const remoteActionRef = useRef(null);
  const registerRemoteAction = useCallback((handler) => {
    remoteActionRef.current = handler;
    return () => { if (remoteActionRef.current === handler) remoteActionRef.current = null; };
  }, []);
  const requestExit = useCallback(() => {
    if (confirmReset) { setConfirmReset(false); return; }
    if (confirmExit) { logger.info('party-games.exit-cancelled', { sessionId: flow.sessionId }); setConfirmExit(false); return; }
    if (backActionRef.current?.()) return;
    if (flow.phase === 'playing' && flow.sessionId) {
      logger.info('party-games.exit-confirmation-opened', { sessionId: flow.sessionId });
      setConfirmExit(true); return;
    }
    exit();
  }, [confirmReset, confirmExit, exit, flow.phase, flow.sessionId, logger]);
  const requestDirectionalBack = useCallback(() => {
    if (flow.phase !== 'playing' || confirmExit || confirmReset) return false;
    return backActionRef.current?.() === true;
  }, [flow.phase, confirmExit, confirmReset]);
  const requestAdvance = useCallback(() => {
    if (flow.phase !== 'playing' || confirmExit || confirmReset) return false;
    return forwardActionRef.current?.() ?? false;
  }, [confirmExit, confirmReset, flow.phase]);
  const offerRemoteAction = useCallback((remote) => {
    if (flow.phase !== 'playing' || confirmExit || confirmReset) return false;
    return remoteActionRef.current?.(remote) === true;
  }, [confirmExit, confirmReset, flow.phase]);
  useScopedRemoteControls(rootRef, { onEscape: requestExit, onLeft: requestDirectionalBack, onRight: requestAdvance, onAction: offerRemoteAction, focusSelector: 'button:not(:disabled):not([tabindex="-1"]), a[href], input:not(:disabled)' });
  // Keep disconnect guidance specific to the mounted controller model.
  const { connected } = useWebSocketStatus();

  useEffect(() => {
    const lease = acquireGamepadInputHost(getActionBus());
    return () => lease.release();
  }, []);

  const restarting = useRef(null);
  const followReplacement = useCallback((sourceId, replacement, source = null) => {
    const activeId = flow.sessionId || attachment.diagnosticSessionId || attachment.sessionId;
    if (!replacement || sourceId !== activeId || restarting.current === sourceId) return;
    restarting.current = sourceId;
    audioRef.current?.stopAll('session-restart');
    logger.info('party-games.session-restarting', {sessionId: flow.sessionId, replacementSessionId: replacement});
    // Team IDs survive restart; carry hardware roles into the newly keyed arbiter.
    const bindings = flow.buzzerBindings ?? loadBuzzerBindings(sourceId);
    const teamIds = new Set((source?.header?.seats || flow.seats).map(team => team.id));
    if (bindings) saveBuzzerBindings(replacement, Object.fromEntries(Object.entries(bindings).filter(([, teamId]) => teamIds.has(teamId))));
    forgetBuzzerBindings(sourceId);
    creation.current = null;
    backActionRef.current = null; forwardActionRef.current = null; remoteActionRef.current = null;
    setConfirmExit(false);
    setReconciledSession(null);
    dispatchFlow({type: 'SESSION_RESTARTING'});
    setAttachment({diagnosticSessionId: replacement.startsWith('diagnostic:') ? replacement : null, sessionId: replacement.startsWith('diagnostic:') ? null : replacement, savedSession: false});
  }, [flow.sessionId, flow.buzzerBindings, flow.seats, attachment, logger]);
  useWebSocketSubscription('gaming', (message) => {
    if (message?.kind === 'session-restarted') followReplacement(message.sessionId, message.replacementSessionId);
  }, [followReplacement]);
  const wasConnected = useRef(connected);
  useEffect(() => {
    const reconnected = connected && !wasConnected.current;
    wasConnected.current = connected;
    if (!reconnected || !flow.sessionId) return;
    let cancelled = false;
    fetchSession(flow.sessionId).then(session => {
      if (!cancelled) {
        if (session.replacementSessionId) followReplacement(flow.sessionId, session.replacementSessionId, session);
        else setReconciledSession(session);
      }
    }).catch(error => {
      if (cancelled) return;
      logger.warn('party-games.restart-reconcile-failed', { sessionId: flow.sessionId, message: error.message });
      dispatchFlow({ type: 'BOOT_FAILED', error: error.message });
    });
    return () => { cancelled = true; };
  }, [connected, flow.sessionId, followReplacement, logger]);

  useEffect(() => {
    let cancelled = false;
    fetchBoot({ diagnosticSessionId: attachment.diagnosticSessionId, sessionId: attachment.sessionId })
      .then(({ config, sets, catalogUnavailable, attachedSession }) => {
        if (!cancelled) {
          if (catalogUnavailable && attachment.savedSession) throw new Error('Current game catalog unavailable');
          const attachedDefinition = attachedSession?.diagnostic?.definition_id || attachedSession?.header?.artifacts?.rules_definition?.id;
          if (requestedDefinition && attachedDefinition && attachedDefinition !== requestedDefinition) throw new Error('Attached session belongs to a different game definition');
          if (itemLaunch || attachedSession?.header?.launch?.participant_launch) {
            const ambientSession = OWN_SCREEN_ROUTE.test(window.location.pathname) || OWN_APP_ROUTE.test(window.location.pathname) ? new URLSearchParams(window.location.search).get('session') : null;
            if (itemLaunch && ambientSession && ambientSession !== attachment.sessionId) throw new Error('Attached session identity does not match');
            const resolved = participantSessionAttachment({itemLaunch, explicitSession:attachment.sessionId, sessionHeader:attachedSession?.header});
            if (resolved.returnTo && !contentReturnUrl(resolved.returnTo, window.location.pathname)) throw new Error('Invalid saved return target');
            setSourceAttachment(resolved);
          }
          if (attachedSession?.replacementSessionId) {
            followReplacement(attachedSession.header.session_id, attachedSession.replacementSessionId, attachedSession);
            return;
          }
          const configuredSet = sets.find(set => set.definitionId === requestedDefinition);
          if (attachedSession && attachment.savedSession && !canResumeSavedSession(attachedSession, configuredSet)) {
            throw new Error('Saved session uses an older team setup');
          }
          if (attachedSession && !itemLaunch && !attachedSession.header?.launch?.participant_launch) {
            const expectedPolicy = launch.historyPolicy === 'disabled' ? 'disabled' : 'recorded';
            const actualPolicy = historyPolicyOf(EXPERIENCE_REGISTRY, attachedSession.state);
            const mismatch = expectedPolicy === 'disabled' ? actualPolicy !== 'disabled' : actualPolicy === 'disabled';
            if (mismatch) {
              throw new Error(`Attached session history policy does not match the ${expectedPolicy} route`);
            }
          }
          if (attachedSession) logger.info('party-games.session-attached', {
            sessionId: attachedSession.header?.session_id,
            resumed: true,
            source: attachment.savedSession ? 'saved' : 'url',
          });
          dispatchFlow({ type: 'BOOT_LOADED', config, sets, attachedSession, requestedDefinition, requestedGame, resetSetup: attachment.resetSetup, experiences: EXPERIENCE_REGISTRY });
        }
      })
      .catch((err) => {
        if (cancelled) return;
        if (attachment.savedSession && requestedDefinition) {
          logger.warn('party-games.session-resume-missed', { sessionId: attachment.sessionId, definitionId: requestedDefinition, error: err.message });
          try { window.localStorage.removeItem(activeSessionKey(requestedDefinition)); } catch { /* retry without persistence */ }
          setAttachment((value) => ({ ...value, sessionId: null, savedSession: false }));
          return;
        }
        dispatchFlow({ type: 'BOOT_FAILED', error: err.message });
      });
    return () => { cancelled = true; };
  }, [attachment, bootAttempt, requestedDefinition, requestedGame, launch, logger]);

  useEffect(() => {
    if (!flow.definitionId || itemLaunch || sourceAttachment) return;
    const key = activeSessionKey(flow.definitionId);
    try {
      if (flow.phase === 'playing' && flow.sessionId) window.localStorage.setItem(key, flow.sessionId);
      else if (flow.phase === 'results') window.localStorage.removeItem(key);
    } catch { /* URL attachment still preserves refresh recovery when storage is unavailable. */ }
  }, [flow.definitionId, flow.phase, flow.sessionId, launch.historyPolicy]);

  useEffect(() => {
    if (flow.phase === 'playing' && flow.sessionId && flow.buzzerBindings) saveBuzzerBindings(flow.sessionId, flow.buzzerBindings);
    // Keep roles available for a host restart from completed results.
  }, [flow.phase, flow.sessionId, flow.buzzerBindings]);
  // A refreshed page has no flow bindings; the saved ones keep controllers bound.
  const buzzerBindings = useMemo(() => flow.buzzerBindings ?? loadBuzzerBindings(flow.sessionId), [flow.buzzerBindings, flow.sessionId]);

  // Reuse the pending creation during StrictMode effect replay; obsolete flows
  // cancel their attachment even if the HTTP response arrives later.
  useEffect(() => {
    if (itemLaunch || sourceAttachment || flow.phase !== 'playing' || flow.sessionId) return;
    // An experience that presents per person gets a presentation covering exactly
    // the seated ids (the server rejects a missed seat or an extra id): the modes
    // picked in the lobby, else the item's, else the household's, else the experience's default.
    const perPerson = shellFor(flow.experiences, { presenterId: flow.presenterId, game: flow.game }).perParticipantPresentation;
    const presentation = perPerson ? presentationFor({ ...seededPresentationModes(flow.config, itemParams.current, perPerson), ...flow.seatPresentation }, seatedParticipantIds(flow.seats), perPerson) : null;
    const key = JSON.stringify([flow.definitionId, flow.seats, flow.hostMode, flow.setupProfile, launch.historyPolicy, presentation]);
    if (!creation.current || creation.current.key !== key) {
      creation.current = { key, promise: createSession({ definitionId: flow.definitionId, seats: flow.seats, hostMode: flow.hostMode, setupProfile: flow.setupProfile, historyPolicy: launch.historyPolicy, presentation, presentationField: perPerson?.setupField ?? null }) };
    }
    let cancelled = false;
    creation.current.promise.then(session => {
      if (!cancelled) {
        logger.info('party-games.session-attached', { sessionId: session.header.session_id, resumed: false, source: 'created' });
        dispatchFlow({ type: 'SESSION_CREATED', sessionId: session.header.session_id });
      }
    }).catch(error => { if (!cancelled) { creation.current = null; dispatchFlow({ type:'BOOT_FAILED', error:error.message }); } });
    return () => { cancelled = true; };
  }, [flow.phase, flow.sessionId, flow.definitionId, flow.seats, flow.seatPresentation, flow.config, flow.experiences, flow.presenterId, flow.game, flow.hostMode, flow.setupProfile, launch.historyPolicy, logger]);

  useLayoutEffect(() => {
    if (!flow.definitionId || !['team-setup', 'buzzer-bind', 'playing', 'results'].includes(flow.phase)) return;
    const screenBase = window.location.pathname.match(/^(\/screens?\/[^/]+)/)?.[1];
    if (!screenBase && !OWN_APP_ROUTE.test(window.location.pathname)) return;
    const location = new URL(window.location.href);
    if (screenBase) location.pathname = friendlyPath || `${screenBase}/party-games/${flow.definitionId}`;
    location.searchParams.set('return_to', effectiveReturnTo);
    // Seating is picked in the lobby or comes with a launch; old roster links lose it.
    location.searchParams.delete('participants'); location.searchParams.delete('autostart');
    location.searchParams.delete('session'); location.searchParams.delete('diagnostic_session');
    if (flow.sessionId) location.searchParams.set(flow.sessionId.startsWith('diagnostic:') ? 'diagnostic_session' : 'session', flow.sessionId);
    window.history.replaceState({}, '', `${location.pathname}${location.search}`);
  }, [flow.definitionId, flow.phase, flow.sessionId, effectiveReturnTo, launch, friendlyPath, sourceAttachment]);
  const playAgain = () => {
    audio.stopAll('game-restart');
    creation.current = null;
    try { if (flow.definitionId) window.localStorage.removeItem(activeSessionKey(flow.definitionId)); } catch { /* continue */ }
    restoreLocation(); dispatchFlow({ type:'PLAY_AGAIN' });
  };

  const forceReset = () => {
    const sourceId = flow.sessionId || attachment.diagnosticSessionId || attachment.sessionId;
    logger.info('party-games.force-reset', { sessionId: sourceId, definitionId: flow.definitionId || requestedDefinition });
    audio.stopAll('force-reset');
    const definition = flow.definitionId || requestedDefinition;
    try { if (definition) window.localStorage.removeItem(activeSessionKey(definition)); } catch { /* A clean URL still prevents attachment recovery. */ }
    const location = new URL(window.location.href);
    location.searchParams.delete('session'); location.searchParams.delete('diagnostic_session');
    window.history.replaceState({}, '', `${location.pathname}${location.search}${location.hash}`);
    const resetSetup = flow.definitionId ? {
      definitionId: flow.definitionId, seats: flow.seats, seatPresentation: flow.seatPresentation, hostMode: flow.hostMode,
      buzzerBindings: flow.buzzerBindings ?? loadBuzzerBindings(sourceId),
    } : attachment.resetSetup;
    if (sourceId) forgetBuzzerBindings(sourceId);
    // Invalidate callbacks before the old experience unmounts.
    currentSession.current = null;
    completedSession.current = null;
    creation.current = null;
    backActionRef.current = null; forwardActionRef.current = null; remoteActionRef.current = null;
    setConfirmReset(false); setConfirmExit(false);
    dispatchFlow({ type: 'SESSION_RESTARTING' });
    setAttachment({ diagnosticSessionId: null, sessionId: null, savedSession: false, resetSetup });
  };

  const onComplete = useCallback((result) => {
    const sessionId = flow.sessionId;
    if (!sessionId || currentSession.current !== sessionId || completedSession.current === sessionId) return;
    completedSession.current = sessionId;
    dispatchFlow({ type: 'GAME_FINISHED', result });
    itemLaunch?.onComplete(result);
  }, [flow.sessionId, itemLaunch]);

  // What the shell does differently comes from the experience's manifest entry.
  const experienceLookup = { presenterId: flow.presenterId, game: flow.game || requestedGame, definitionId: flow.definitionId || requestedDefinition };
  const shell = shellFor(EXPERIENCE_REGISTRY, experienceLookup);
  const resetTitle = shell.forceReset?.label;
  const isBoard = shell.layout === 'board';
  const canForceReset = !itemLaunch && !sourceAttachment && Boolean(shell.forceReset) && Boolean(experienceFor(EXPERIENCE_REGISTRY, experienceLookup));
  const Game = EXPERIENCE_REGISTRY[flow.presenterId]?.component;

  return (
    <div ref={rootRef} className="party-games-container"><PartyStage className={`party-games${isBoard ? ' party-games--board' : ''}`} theme={flow.theme?.id} phase={flow.phase}>

      {flow.error && <div className="party-games__error" role="alert"><strong>Party Games needs attention</strong><span>{flow.error}</span><div><GameButton onClick={() => {
        // A session created after boot has no initial URL attachment. Recover the
        // current authority after a reconnect read fails, including its successor.
        if (flow.sessionId) setAttachment({ diagnosticSessionId: flow.sessionId.startsWith('diagnostic:') ? flow.sessionId : null, sessionId: flow.sessionId.startsWith('diagnostic:') ? null : flow.sessionId, savedSession: false });
        if (flow.phase === 'playing' && !flow.sessionId) {
          creation.current = null;
          dispatchFlow({ type: 'SESSION_RESTARTING' });
        }
        setBootAttempt((value) => value + 1);
      }}>Retry</GameButton><GameButton tone="quiet" onClick={exit}>Exit</GameButton></div></div>}
      {!connected && <div className="party-games__ws-warn" role="status"><strong>Controllers offline</strong><span>{isBoard ? 'Host controls are unavailable. Reconnecting…' : 'Keyboard and on-screen controls still work.'}</span></div>}

      {flow.phase === 'loading' && !flow.error && (
        <DataSlot name="Party Games" outcome="loading" placeholder={PartyGamesShape}
          role="status" aria-label="Loading Party Games" style={{ flex: 1 }} />
      )}

      {flow.phase === 'set-picker' && (
        <div className="party-games__sets">
          <TitleCard title="Party Games" subtitle="Pick a game" />
          {flow.sets.map((s) => (
            <button key={s.id} type="button" disabled={!s.valid} className="party-games__set-card"
              onClick={() => dispatchFlow({ type: 'PICK_SET', setId: s.setId, game: s.game, definitionId: s.definitionId, presenterId: s.presenter_id, setup: s.setup, setupProfile: s.setupProfile, launch: s.launch, competition: s.competition, theme: s.theme, input_profile: s.input_profile, lifecycle_capabilities: s.lifecycle_capabilities })}>
              <strong>{s.title}</strong><span>{s.description || (s.setup === 'none' ? 'Jump right in' : s.setup === 'teams' ? 'Team play' : 'Choose your players')}</span>{s.valid && s.roundCount ? <small>{s.roundCount} {s.roundCount === 1 ? 'round' : 'rounds'}</small> : null}{!s.valid && <small>{s.error}</small>}
            </button>
          ))}
          {flow.sets.length === 0 && <p>No party games are set up yet.</p>}
        </div>
      )}

      {flow.phase === 'team-setup' && (
        <div className="party-games__team-and-host">
          {(flow.setupProfile.host_modes || []).length > 0 && <fieldset className="party-games__host-mode"><legend>Host</legend>{flow.setupProfile.host_modes.map((mode) => <button key={mode} type="button" aria-pressed={flow.hostMode === mode} onClick={() => dispatchFlow({ type: 'SET_HOST_MODE', hostMode: mode })}>{mode.replace('-', ' ')}</button>)}</fieldset>}
          <TeamSetup selectAll={flow.competition === false} config={flow.config} anonymousTeams={flow.setupProfile.anonymous_teams} setupKind={flow.setupProfile.kind}
            presentation={shellFor(flow.experiences, { presenterId: flow.presenterId, game: flow.game }).perParticipantPresentation || null}
            initialPresentation={seededPresentationModes(flow.config, itemParams.current, shellFor(flow.experiences, { presenterId: flow.presenterId, game: flow.game }).perParticipantPresentation)}
            onConfirm={(seats, choices = {}) => { logger.info('party-games.teams-confirmed', { count: seats.length, anonymous: Boolean(flow.setupProfile.anonymous_teams), presentationCount: Object.keys(choices.presentation || {}).length }); dispatchFlow({ type: 'PLAYERS_CONFIRMED', seats, presentation: choices.presentation || null }); }} />
        </div>
      )}

      {flow.phase === 'buzzer-bind' && (
        <BuzzerBind seats={flow.seats} onBack={playAgain} onDone={(bindings) => { logger.info('party-games.buzzers.bound', { count: Object.keys(bindings).length }); dispatchFlow({ type: 'BIND_DONE', bindings }); }} />
      )}

      {flow.phase === 'playing' && Game && flow.sessionId && (
        <>
          <div className="party-games__play" aria-hidden={confirmExit || confirmReset || undefined}>
            <div className="party-games__play-stage"><InheritedLaunch.Provider value={Boolean(inheritedLaunch || sourceAttachment || itemLaunch)}><PartyGamesExperience
              key={flow.sessionId}
              component={Game}
              setId={flow.setId}
              seats={flow.seats}
              sessionId={flow.sessionId}
              reconciledSession={reconciledSession?.header?.session_id === flow.sessionId ? reconciledSession : null}
              buzzerBindings={buzzerBindings}
              config={flow.config}
              audio={audio}
              audioChannels={audioChannels}
              registerBackAction={registerBackAction}
              registerForwardAction={registerForwardAction}
              registerRemoteAction={registerRemoteAction}
              onComplete={onComplete}
            /></InheritedLaunch.Provider></div>
            {flow.competition !== false && !isBoard && <div className="party-games__companion-rail"><HostQr sessionId={flow.sessionId} /></div>}
          </div>
          {flow.competition !== false && <EffectOverlay sessionId={flow.sessionId} />}
        </>
      )}

      {flow.phase === 'playing' && !flow.sessionId && <TitleCard title="Party Games" subtitle="Creating session…" />}

      {flow.phase === 'playing' && flow.sessionId && !Game && (
        <div className="party-games__error" role="alert">Mounted presenter unavailable: {flow.presenterId || 'missing'}</div>
      )}

      {canForceReset && (['loading', 'playing', 'results'].includes(flow.phase) || flow.error) && !confirmReset && !confirmExit && (
        <div className="party-games__reset-utility"><GameButton tone="quiet" tabIndex={flow.phase === 'playing' && !flow.sessionId ? -1 : undefined} onClick={() => setConfirmReset(true)}>Force reset</GameButton></div>
      )}
      {confirmReset && (
        <div className="party-games__confirm-exit" role="dialog" aria-modal="true" aria-labelledby="party-games-reset-title">
          <h2 id="party-games-reset-title">{`Reset ${resetTitle}?`}</h2>
          <p>Discard this game's progress and start fresh with the same players?</p>
          <div>
            <GameButton tone="primary" autoFocus onClick={() => setConfirmReset(false)}>Keep playing</GameButton>
            <GameButton tone="danger" onClick={forceReset}>Confirm reset</GameButton>
          </div>
        </div>
      )}

      {confirmExit && (
        <div className="party-games__confirm-exit" role="dialog" aria-modal="true" aria-labelledby="party-games-leave-title">
          <h2 id="party-games-leave-title">Leave game?</h2>
          <div>
            <GameButton tone="primary" autoFocus onClick={() => setConfirmExit(false)}>Keep playing</GameButton>
            <GameButton tone="danger" onClick={() => { logger.info('party-games.exit-confirmed', { sessionId: flow.sessionId }); setConfirmExit(false); exit(); }}>Leave game</GameButton>
          </div>
        </div>
      )}

      {flow.phase === 'results' && (
        <PartyGamesResults allowPlayAgain={!isBoard && !itemLaunch && !sourceAttachment} competition={flow.competition} seats={flow.seats} result={flow.result}
          onPlayAgain={playAgain}
          onExit={exit} />
      )}
    </PartyStage></div>
  );
}
