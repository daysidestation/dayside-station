import { Button, Paper } from '@mantine/core';
import { useCallback, useContext, useState } from 'react';
import { getUser } from '../../lib/auth.js';
import { ErrorState, LoadingState, StateMessage } from '../../lib/ui/states.jsx';
import LoginScreen from './LoginScreen.jsx';
import DetailedAccessOff from './DetailedAccessOff.jsx';
import AccountFactorInput from './methods/AccountFactorInput.jsx';
import DeviceUnlock, { canUnlockOnDevice } from './methods/DeviceUnlock.jsx';
import { PublicAuthContext } from './PublicAuthContext.jsx';
import { AccessSessionContext, scopedSessionKey, useAccessSession } from './useAccessSession.js';

function LegacyGate({ children }) {
  const [, setRefresh] = useState(0);
  const handleLogin = useCallback(() => setRefresh(n => n + 1), []);
  const local = ['localhost', '127.0.0.1'].includes(window.location.hostname);
  return local || getUser() ? children : <LoginScreen onLogin={handleLogin} />;
}

function AccessDenied({ app }) {
  return <StateMessage role="alert" state="error" title="Access denied" detail="This account does not have access to this application.">
    {app && <a href="/">Available apps</a>}
  </StateMessage>;
}

function VerifiedSignInGate({ session, methods }) {
  const [enrolling, setEnrolling] = useState(false);
  const [onDevice, setOnDevice] = useState(canUnlockOnDevice);
  const leave = () => window.location.assign('/');
  if (onDevice) return <div className="auth-container">
    <Paper component="section" className="auth-card" p="xl" radius="md">
      <DeviceUnlock householdId={session.householdId} onVerified={session.refresh} onCancel={leave}
        onOther={methods?.length ? () => setOnDevice(false) : null} />
    </Paper>
  </div>;
  if (!methods?.length) return <StateMessage role="alert" state="error" title="Verification unavailable">
    <a href="/">Available apps</a>
  </StateMessage>;
  return <div className="auth-container">
    <Paper component="section" className="auth-card" p="xl" radius="md">
      <AccountFactorInput key={enrolling ? 'enroll' : 'step-up'} householdId={session.householdId}
        purpose={enrolling ? 'enroll' : 'step-up'} methods={methods} claimRequired={!session.factorEnrollmentAvailable}
        onVerified={enrolling ? () => setEnrolling(false) : session.refresh}
        onCancel={enrolling ? () => setEnrolling(false) : leave} />
      {!enrolling && <Button variant="subtle" mt="md" onClick={() => setEnrolling(true)}>Set up an authenticator</Button>}
    </Paper>
  </div>;
}

function ScopedGate({ app, householdId, children, renderOffline, methods }) {
  const session = useAccessSession(householdId);
  const { state, refresh } = session;
  if (state === 'loading') return <LoadingState label="session" rows={2} />;
  if (state === 'unavailable') {
    return (session.networkUnavailable && renderOffline?.({ householdId, retry: refresh }))
      || <ErrorState error={session.error} onRetry={refresh} label="Session check" />;
  }
  if (state === 'signed-out') return <LoginScreen onLogin={refresh} preferFactors={['admin', 'finance'].includes(app)} />;
  if (app && session.stepUpApps?.includes(app)) return <VerifiedSignInGate key={session.sessionId} session={session} methods={methods} />;
  if (state === 'denied' || (app && !session.apps.includes(app))) return <AccessDenied app={app} />;
  return <AccessSessionContext.Provider key={scopedSessionKey(session)} value={session}>{children}</AccessSessionContext.Provider>;
}

export default function AuthGate({ app, children, renderOffline, scopedOnly = false, LegacyBoundary = LegacyGate }) {
  const context = useContext(PublicAuthContext);
  const admitted = useContext(AccessSessionContext);
  if (context?.data?.station) {
    return <StateMessage role="status" title="Unavailable on this screen" />;
  }
  if (context?.data?.sessionMode === 'scoped') {
    const { householdId } = context.data;
    const methods = context.data.factorMethods;
    if (admitted?.householdId === householdId) {
      if (app && admitted.stepUpApps?.includes(app)) return <VerifiedSignInGate key={admitted.sessionId} session={admitted} methods={methods} />;
      return !app || admitted.apps.includes(app) ? children : <AccessDenied app={app} />;
    }
    return <ScopedGate key={householdId} app={app} householdId={householdId} renderOffline={renderOffline} methods={methods}>{children}</ScopedGate>;
  }
  if (context?.error) return <ErrorState error={context.error} onRetry={context.reload} label="Session check" />;
  if (!context?.data) return <LoadingState label="session" rows={2} />;
  if (scopedOnly) return <DetailedAccessOff detail="Your own list of sign-ins opens here once scoped sign-in is turned on for the server. Until then, an administrator can see and end sign-ins in Admin, under Sessions.">
    <a href="/">Available apps</a>
  </DetailedAccessOff>;
  const access = context.data.browserAccess;
  const legacyApp = app === 'auto' ? 'admin' : app;
  if (access && ['admin', 'finance'].includes(legacyApp)) {
    if (!access.signedIn) return <LoginScreen onLogin={context.reload} />;
    if (!access.apps?.includes(legacyApp)) return <AccessDenied app={app} />;
    return children;
  }
  return <LegacyBoundary>{children}</LegacyBoundary>;
}
