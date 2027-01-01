import { useLoadingRegion } from '../../lib/ui/useLoadingRegion.js';
import { ListShape } from '../../lib/ui/LoadingLayouts.jsx';
import { isPublicDisplay } from '../Station/isPublicDisplay.js';
import { BootSurface } from '../../lib/ui/BootSurface.jsx';
import { Button } from '@mantine/core';
import { createContext, Fragment, useCallback, useContext, useMemo, useState } from 'react';
import { getUser } from '../../lib/auth.js';
import { LoadingWordmark } from '../../lib/ui/chrome/WordmarkHost.jsx';
import { ErrorState, LoadingState, StateMessage } from '../../lib/ui/states.jsx';
import AuthFrame from './AuthFrame.jsx';
import LoginScreen from './LoginScreen.jsx';
import DetailedAccessOff from './DetailedAccessOff.jsx';
import AccountFactorInput from './methods/AccountFactorInput.jsx';
import DeviceUnlock, { canUnlockOnDevice } from './methods/DeviceUnlock.jsx';
import { PublicAuthContext } from './PublicAuthContext.jsx';
import { AccessSessionContext, scopedSessionKey, useAccessSession } from './useAccessSession.js';
import { useRetryFocus } from './useRetryFocus.js';

function LegacyGate({ children }) {
  const [, setRefresh] = useState(0);
  const handleLogin = useCallback(() => setRefresh(n => n + 1), []);
  const local = ['localhost', '127.0.0.1'].includes(window.location.hostname);
  return local || getUser() ? children : <LoginScreen page onLogin={handleLogin} />;
}

function AccessDenied({ app }) {
  return <AuthFrame page><StateMessage role="alert" state="error" title="Access denied" titleAs="h1" detail="This account does not have access to this application.">
    {app && <a href="/">Available apps</a>}
  </StateMessage></AuthFrame>;
}

function VerifiedSignInGate({ session, methods }) {
  const [enrolling, setEnrolling] = useState(false);
  const [onDevice, setOnDevice] = useState(canUnlockOnDevice);
  const leave = () => window.location.assign('/');
  if (onDevice) return <AuthFrame page>
    <DeviceUnlock householdId={session.householdId} onVerified={session.refresh} onCancel={leave}
      onOther={methods?.length ? () => setOnDevice(false) : null} />
  </AuthFrame>;
  if (!methods?.length) return <AuthFrame page><StateMessage role="alert" state="error" title="Verification unavailable" titleAs="h1">
    <a href="/">Available apps</a>
  </StateMessage></AuthFrame>;
  return <AuthFrame page>
    <AccountFactorInput key={enrolling ? 'enroll' : 'step-up'} householdId={session.householdId}
      purpose={enrolling ? 'enroll' : 'step-up'} methods={methods} claimRequired={!session.factorEnrollmentAvailable}
      onVerified={enrolling ? () => setEnrolling(false) : session.refresh}
      onCancel={enrolling ? () => setEnrolling(false) : leave} />
    {!enrolling && <Button variant="subtle" fullWidth mt="xs" onClick={() => setEnrolling(true)}>Set up an authenticator</Button>}
  </AuthFrame>;
}

function ScopedGate({ app, householdId, children, renderOffline, methods, asked }) {
  const session = useAccessSession(householdId);
  const { state, refresh } = session;
  const [region, retry] = useRetryFocus({ loading: 'waiting', unavailable: 'failed' }[state] ?? 'open', refresh, asked);
  const timing = useLoadingRegion('ScopedGate', 'list', {
    loading: 'loading', unavailable: 'failed', denied: 'failed', 'signed-out': 'empty',
  }[state] ?? 'loaded');
  if (state === 'loading') return <><LoadingWordmark /><LoadingState timing={timing}
    placeholder={ScopedGateListShape} label="session" /></>;
  if (state === 'unavailable') {
    return (session.networkUnavailable && renderOffline?.({ householdId, retry: refresh }))
      || <AuthFrame page ref={region}><ErrorState error={session.error} onRetry={retry} label="Session check" /></AuthFrame>;
  }
  if (state === 'signed-out') return <LoginScreen page onLogin={refresh} preferFactors={['admin', 'finance', 'instruct'].includes(app)} />;
  if (app && session.stepUpApps?.includes(app)) return <VerifiedSignInGate key={session.sessionId} session={session} methods={methods} />;
  if (state === 'denied' || (app && !session.apps.includes(app))) return <AccessDenied app={app} />;
  return <AccessSessionContext.Provider key={scopedSessionKey(session)} value={session}>{children}</AccessSessionContext.Provider>;
}

/** Whether this gate may keep its view while the next address is checked: its own sign-in form, or an app
 * that holds its last confirmed page (heldRoute.jsx): an admitted Admin, or Instruct (`holdsPage`). Another
 * app would mount the next page at once. Never scoped mode, whose gate rereads the session by remounting. */
function useHeldView({ data, pending } = {}, app, legacyApp, holdsPage) {
  const access = legacyApp && !data?.station && data?.sessionMode !== 'scoped' ? data?.browserAccess : null;
  const view = holdsPage ? app + ':' + holdsPage : !access ? null : !access.signedIn ? app + ':sign-in' : app === 'admin' && access.apps?.includes(app) ? app : null;
  const [shown, setShown] = useState(null);
  const next = pending && view !== shown ? null : view;
  if (next !== shown) setShown(next);
  return next !== null;
}

export default function AuthGate(props) {
  return isPublicDisplay() ? <BootSurface /> : <BrowserAuthGate {...props} />;
}

/** Pages the browser composition supplies for an app that needs scoped sign-in, on a station without it,
 * by app id. Such a page must hold no protected data of that app: nothing here has checked an account. */
export const WithoutScopedSignIn = createContext({});

/** The session for an app the server also opens to the household's administrator sign-in.
 * The server names the app only for an administrator, and checks each request again. */
function useAdministratorSession({ data, owner } = {}, app) {
  const { signedIn, apps } = (data?.sessionMode !== 'scoped' && !data?.station && data?.browserAccess) || {};
  const names = app && signedIn && Array.isArray(apps) && apps.includes(app) ? apps.join(' ') : '';
  return useMemo(() => {
    if (!names) return null;
    const [householdId, personId] = JSON.parse(owner);
    return personId ? { administrator: true, householdId, accountId: personId, personId, sessionId: owner, apps: names.split(' '), stepUpApps: [] } : null;
  }, [names, owner]);
}

function BrowserAuthGate({ app, children, renderOffline, scopedOnly = false, LegacyBoundary = LegacyGate }) {
  const context = useContext(PublicAuthContext);
  const admitted = useContext(AccessSessionContext);
  const Substitute = useContext(WithoutScopedSignIn)[app];
  const administrator = useAdministratorSession(context ?? undefined, scopedOnly ? app : null);
  const legacyApp = app === 'auto' ? 'admin' : app;
  // Instruct and the School tools that stand in for it draw through HeldPage, as Admin does.
  const open = context?.data && !context.data.station && context.data.sessionMode !== 'scoped';
  const holdsPage = app === 'instruct' && open && (administrator ? 'administrator' : Substitute ? 'substitute' : null);
  const held = useHeldView(context ?? undefined, app, !scopedOnly && ['admin', 'finance'].includes(legacyApp) && legacyApp, holdsPage);
  const waiting = !context?.data || (context.pending && !held);
  // In scoped mode a second check follows this one, and ScopedGate says how it ends.
  const more = context?.data?.sessionMode === 'scoped' && admitted?.householdId !== context.data.householdId;
  const [region, retry, asked] = useRetryFocus(context?.error ? 'failed' : waiting || more ? 'waiting' : 'open', context?.reload);
  const outcome = context?.error ? 'failed' : waiting ? 'loading' : 'loaded';
  const timing = useLoadingRegion('BrowserAuthGate', 'list', outcome, 'api', false, context?.visit);
  useLoadingRegion('BrowserAuthGate', 'list', held && context?.pending ? 'loading'
    : waiting && !context?.error ? 'cancelled' : outcome, 'refresh', false, context?.visit);
  if (context?.error) return <AuthFrame page ref={region}><ErrorState error={context.error} onRetry={retry} label="Session check" /></AuthFrame>;
  if (waiting) return <><LoadingWordmark /><LoadingState timing={timing}
    placeholder={BrowserAuthGateListShape} label="session" /></>;
  if (context.data.station) {
    return <AuthFrame page><StateMessage role="status" title="Unavailable on this screen" titleAs="h1" /></AuthFrame>;
  }
  if (context.data.sessionMode === 'scoped') {
    const { householdId } = context.data;
    const methods = context.data.factorMethods;
    if (admitted?.householdId === householdId) {
      if (app && admitted.stepUpApps?.includes(app)) return <VerifiedSignInGate key={admitted.sessionId} session={admitted} methods={methods} />;
      return !app || admitted.apps.includes(app) ? children : <AccessDenied app={app} />;
    }
    return <ScopedGate key={householdId} app={app} householdId={householdId} renderOffline={renderOffline} methods={methods} asked={asked}>{children}</ScopedGate>;
  }
  if (administrator) return <AccessSessionContext.Provider key={context.owner} value={administrator}>{children}</AccessSessionContext.Provider>;
  if (scopedOnly && Substitute) return <Substitute />;
  if (scopedOnly) return <AuthFrame page><DetailedAccessOff detail={app === 'instruct'
    ? 'Instruct requires scoped sign-in. Ask your administrator to enable it.'
    : 'Your own list of sign-ins opens here once scoped sign-in is turned on for the server. Until then, an administrator can see and end sign-ins in Admin, under Sessions.'}>
    <a href="/">Available apps</a>
  </DetailedAccessOff></AuthFrame>;
  const access = context.data.browserAccess;
  if (access && ['admin', 'finance'].includes(legacyApp)) {
    if (!access.signedIn) return <LoginScreen page onLogin={context.reload} />;
    if (!access.apps?.includes(legacyApp)) return <AccessDenied app={app} />;
    return <Fragment key={context.owner}>{children}</Fragment>;
  }
  return <LegacyBoundary>{children}</LegacyBoundary>;
}

function ScopedGateListShape() {
  return <ListShape count={1} icon="avatar" detail />;
}

function BrowserAuthGateListShape() {
  return <ListShape count={1} icon="avatar" detail />;
}
