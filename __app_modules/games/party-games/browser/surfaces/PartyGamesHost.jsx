import { usePartyActivity } from '../experiences/usePartyActivity.js';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useWebSocketStatus, useWebSocketSubscription } from '@/hooks/useWebSocket.js';
import { fetchSession, sendRuleCommand } from "../../../../../__capabilities/gaming/browser/platform/api/sessionClient.js";
import { printHostPacket, restartSession } from "../app/sessionClient.js";
import { HostButton } from "./hostPresenterRegistry.jsx";
import { PARTY_GAMES_HOST_REGISTRY } from "./hostPresenterRegistry.js";
import "./PartyGamesHost.scss";
import "../../../../../__capabilities/gaming/browser/platform/ui/fonts.js";

import { getLogger } from '@/lib/logging/Logger.js';

const LOAD_FAILED = 'This game could not be opened. It may have ended. Check the TV, then retry.';
const COMMAND_FAILED = 'That did not reach the game. Retry to see where the game is now, then try again.';
const RESTART_FAILED = 'The game could not be restarted. Retry to see where the game is now, then try again.';

/** The way back for a phone that came here from the show it is running: at the top of every state of the page. */
export default function PartyGamesHost() {
  const [search] = useSearchParams();
  const fromShow = search.get('back') === 'show';
  const fromHub = search.get('back') === 'showtime';
  return <>
    <nav className="gp-host-back">
      {fromShow ? <Link to="/showrunner">Back to the show</Link> : <Link to="/showtime">Dayside Showtime</Link>}
    </nav>
    <HostPage suffix={fromShow ? '?back=show' : fromHub ? '?back=showtime' : ''} />
  </>;
}

function HostPage({ suffix }) {
  const { sessionId } = useParams();
  const navigate = useNavigate();
  const inFlight = useRef(false);
  const logger = getLogger();
  const identity = useRef({ id: sessionId, generation: 0, request: 0, revision: -1 });
  if (identity.current.id !== sessionId) identity.current = { id: sessionId, generation: identity.current.generation + 1, request: 0, revision: -1 };
  const { connected } = useWebSocketStatus();
  const wasConnected = useRef(connected);
  const [confirmRestart, setConfirmRestart] = useState(false);
  const [session, setSession] = useState(null);
  const [error, setError] = useState(null);
  const [pending, setPending] = useState(false);
  const [wagerDraft, setWagerDraft] = useState(100);
  const [printStatus, setPrintStatus] = useState(null);

  const follows = useCallback((sourceId, replacementId) => {
    if (!replacementId || replacementId === sourceId || identity.current.id !== sourceId) return;
    // Invalidate work before navigation renders the same unkeyed route component.
    identity.current = { id: replacementId, generation: identity.current.generation + 1, request: 0, revision: -1 };
    inFlight.current = false;
    setSession(null); setError(null); setPending(false); setConfirmRestart(false); setWagerDraft(100); setPrintStatus(null);
    navigate(`/party-games/host/${encodeURIComponent(replacementId)}${suffix}`, { replace: true });
  }, [navigate, suffix]);
  const accept = useCallback((token, value) => {
    if (identity.current !== token || value.header?.session_id !== token.id) return;
    if (value.replacementSessionId) { follows(token.id, value.replacementSessionId); return; }
    const revision = value.header?.revision ?? 0;
    if (revision < token.revision) return;
    token.revision = revision;
    setSession((current) => ({ ...current, ...value })); setError(null);
  }, [follows]);
  const refresh = useCallback(async () => {
    const token = identity.current;
    if (token.id !== sessionId) return;
    const request = ++token.request;
    const revision = token.revision;
    try {
      const value = await fetchSession(sessionId);
      accept(token, value);
    } catch (cause) {
      if (identity.current !== token || request !== token.request || token.revision > revision) return;
      logger.warn('party-games.host.load-failed', { sessionId, message: cause.message }); setError(LOAD_FAILED);
    }
  }, [sessionId, logger, accept]);
  useEffect(() => {
    inFlight.current = false; setSession(null); setError(null); setPending(false);
    setConfirmRestart(false); setWagerDraft(100); setPrintStatus(null);
    refresh();
  }, [refresh]);
  useEffect(() => {
    const resume = () => { if (document.visibilityState === 'visible') refresh(); };
    window.addEventListener('online', resume);
    document.addEventListener('visibilitychange', resume);
    return () => {
      window.removeEventListener('online', resume);
      document.removeEventListener('visibilitychange', resume);
    };
  }, [refresh]);
  // Initial connection and reconnect both reconcile recoverable server metadata.
  useEffect(() => { if (connected && !wasConnected.current) refresh(); wasConnected.current = connected; }, [connected, refresh]);
  useWebSocketSubscription('gaming', (message) => {
    if (message?.sessionId !== sessionId) return;
    if (message.kind === 'session-restarted') follows(sessionId, message.replacementSessionId);
    else if (message.kind === 'session-updated') refresh();
  }, [refresh, sessionId, follows]);

  const rulesetId = session?.header?.ruleset?.id;
  // What the controller does differently per experience comes from its registry entry.
  const entry = PARTY_GAMES_HOST_REGISTRY[session?.header?.experience?.id] || null;
  const send = useCallback(async (command) => {
    if (inFlight.current) return;
    const token = identity.current;
    inFlight.current = true;
    setPending(true);
    try {
      const result = entry?.sendCommand ? await entry.sendCommand(sessionId, command, session) : await sendRuleCommand(sessionId, command);
      accept(token, result);
      logger.info('party-games.host.command-completed', { sessionId, type: command.type });
    } catch (cause) { if (identity.current !== token) return; if (cause.code === 'stale_command_context' && cause.session) { accept(token, cause.session); logger.info('party-games.host.command-superseded', { sessionId, type: command.type }); return; } logger.warn('party-games.host.command-failed', { sessionId, type: command.type, message: cause.message }); setError(COMMAND_FAILED); }
    finally { if (identity.current === token) { inFlight.current = false; setPending(false); } }
  }, [entry, sessionId, session, logger, accept]);
  const restart = useCallback(async () => {
    if (inFlight.current) return;
    const token = identity.current;
    inFlight.current = true; setPending(true);
    try {
      const replacement = await restartSession(sessionId);
      if (identity.current !== token) return;
      logger.info('party-games.host.restarted', { sessionId, replacementSessionId: replacement.header.session_id });
      follows(sessionId, replacement.header.session_id);
    } catch (cause) { if (identity.current !== token) return; logger.warn('party-games.host.restart-failed', { sessionId, message: cause.message }); setError(RESTART_FAILED); }
    finally { if (identity.current === token) { inFlight.current = false; setPending(false); } }
  }, [sessionId, follows, logger]);
  const print = useCallback(async () => { const token = identity.current; setPrintStatus('printing'); try { const result = await printHostPacket(sessionId); if (identity.current === token) setPrintStatus(result.status); } catch { if (identity.current === token) setPrintStatus('failed'); } }, [sessionId]);

  usePartyActivity(session?.header?.experience?.id,sessionId,
    !error && entry && session?.header?.session_id === sessionId && session.state,
    session?.header?.seats,'controller');
  if (error) return <main className="gp-host gp-host--error"><h1>Controller unavailable</h1><p>{error}</p><div className="gp-host__row"><HostButton label="Retry" tone="primary" onClick={refresh} /><HostButton label="Go back" onClick={() => window.history.back()} /></div></main>;
  if (!session) return <main className="gp-host gp-host--loading" role="status">Connecting to the game…</main>;

  const experienceId = session.header.experience?.id;
  const Presenter = entry?.Presenter;
  if (!Presenter) return <main className="gp-host gp-host--error"><h1>Controller not available</h1><p>{experienceId || rulesetId} does not provide a Party Games phone controller.</p><HostButton label="Go back" onClick={() => window.history.back()} /></main>;

  return <main className="gp-host" data-phase={session.state?.phase}>{entry?.restartable && <div className="gp-host__utility">{confirmRestart ? <div><p>Restart game? Scores, questions, and wagers will reset.</p><HostButton label="Confirm restart" tone="danger" pending={pending} onClick={restart} /><HostButton label="Cancel" disabled={pending} onClick={() => setConfirmRestart(false)} /></div> : <HostButton label="Restart game" disabled={pending} onClick={() => setConfirmRestart(true)} />}</div>}<Presenter session={session} definition={session.definition} state={session.state} set={session.state?.set || null} teams={session.header.seats || []} scores={session.state?.scores || {}} send={send} pending={pending} wagerDraft={wagerDraft} setWagerDraft={setWagerDraft} print={print} printStatus={printStatus} /></main>;
}
