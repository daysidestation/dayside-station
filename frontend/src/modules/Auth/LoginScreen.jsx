import { useLoadingRegion } from '../../lib/ui/useLoadingRegion.js';
import { Skeleton, SkeletonText } from '../../lib/ui/Skeleton.jsx';
import { FormShape } from '../../lib/ui/LoadingLayouts.jsx';
import { isPublicDisplay } from '../Station/isPublicDisplay.js';
import { BootSurface } from '../../lib/ui/BootSurface.jsx';
// frontend/src/modules/Auth/LoginScreen.jsx
import { useContext, useLayoutEffect, useRef, useState } from 'react';
import { Stack, TextInput, Button, Text, Alert, Code } from '@mantine/core';
import { DaysideAPI } from '../../lib/api.mjs';
import { setToken } from '../../lib/auth.js';
import { ErrorState, LoadingState, useRetryRegion } from '../../lib/ui/index.js';
import { submitBrowserSession } from './browserEnrollment.js';
import { PublicAuthContext } from './PublicAuthContext.jsx';
import PasswordInput from './methods/PasswordInput.jsx';
import AccountFactorInput from './methods/AccountFactorInput.jsx';
import AuthFrame, { AuthLead, AuthTitle } from './AuthFrame.jsx';

/** `page`: nothing else is on the screen. Leave it out inside an app's own page or dialog. */
export default function LoginScreen(props) {
  return isPublicDisplay() ? <BootSurface /> : <BrowserLoginScreen {...props} />;
}

function BrowserLoginScreen({ onLogin, onCancel, onSubmittingChange, preferFactors = false, page = false }) {
  const { data, owner, error, pending, reload, visit } = useContext(PublicAuthContext);
  // Keep the accepted mode and its owner together across pending and failed checks.
  const [accepted, setAccepted] = useState({ data, owner });
  if (data && !pending && (data !== accepted.data || owner !== accepted.owner)) {
    setAccepted({ data, owner });
  }
  const formContext = accepted.data;
  const { regionProps, retry } = useRetryRegion(reload, !formContext && pending);

  const timing = useLoadingRegion('BrowserLoginScreen', 'form', formContext ? 'loaded' : error ? 'failed' : 'loading', 'api', false, visit);
  useLoadingRegion('BrowserLoginScreen', 'form', formContext && pending ? 'loading' : error ? 'failed' : 'loaded', 'refresh', false, visit);

  return <AuthFrame className="auth-login" page={page} {...regionProps} aria-label="Sign-in setup">
    {formContext ? <LoginForm key={accepted.owner} context={formContext} onLogin={onLogin} onCancel={onCancel} onSubmittingChange={onSubmittingChange} preferFactors={preferFactors} page={page} />
      : error ? <ErrorState error={error} onRetry={retry} label="Sign-in setup" />
      : <LoadingState timing={timing} placeholder={BrowserLoginScreenFormShape} label="Sign-in setup" />}
  </AuthFrame>;
}

function stepFor(setupAdmin) {
  if (setupAdmin === null) return 'login';
  return setupAdmin ? 'setup-password' : 'setup-username';
}

function LoginForm({ context, onLogin, onCancel, onSubmittingChange, preferFactors, page }) {
  const nextSetupAdmin = context.needsSetup ? context.setupAdmin ?? '' : null;
  const [setupAdmin, setSetupAdmin] = useState(nextSetupAdmin);
  const [username, setUsername] = useState(setupAdmin ?? '');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);
  const [step, setStep] = useState(() => stepFor(setupAdmin));
  const factorMethods = context.sessionMode === 'scoped' && Array.isArray(context.factorMethods) ? context.factorMethods : [];
  const [enrolling, setEnrolling] = useState(false);
  const [chooseFactor, setChooseFactor] = useState(preferFactors);

  if (!loading && setupAdmin !== nextSetupAdmin) {
    setSetupAdmin(nextSetupAdmin);
    // An accepted claim with a storage failure already moved into sign-in.
    if (nextSetupAdmin !== null || step !== 'login') {
      setStep(stepFor(nextSetupAdmin));
      setUsername(nextSetupAdmin ?? '');
      setPassword('');
      setError(null);
    }
  }

  const submission = useRef(null);
  useLayoutEffect(() => () => {
    const active = submission.current;
    active?.controller.abort();
    active?.notify?.(false);
  }, []);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submission.current) return;
    setError(null);
    if (step === 'setup-username') {
      setStep('setup-password');
      return;
    }

    const claiming = step === 'setup-password';
    const controller = new AbortController();
    const { signal } = controller;
    submission.current = { controller, notify: onSubmittingChange };
    setLoading(true);
    onSubmittingChange?.(true);
    let result;
    try {
      if (context.sessionMode === 'scoped') {
        await submitBrowserSession('/api/v1/auth/session', { username, password }, context.householdId, { signal });
        if (!signal.aborted) onLogin?.();
        return;
      }
      result = await DaysideAPI(claiming ? '/api/v1/auth/claim' : '/api/v1/auth/token', claiming ? { username, password, code: code.trim() } : { username, password }, 'POST', { signal });
      if (signal.aborted) return;
    } catch (failure) {
      if (signal.aborted) return;
      const ownerRecovery = failure.status === 401 ? failure.body?.ownerRecovery : undefined;
      if (failure.code === 'cookie_missing' || failure.code === 'session_unavailable') {
        setError(failure.message);
      } else if (typeof ownerRecovery === 'string' && ownerRecovery.trim()) {
        setError(`Invalid username or password. ${ownerRecovery}`);
      } else if (claiming) {
        const refusal = failure.body?.code;
        setError(failure.body?.error ?? 'The password could not be set. Try again.');
        if (refusal === 'setup_complete') {
          setStep('login');
          setPassword('');
        } else if (!setupAdmin && ['invalid_code', 'administrator_required'].includes(refusal)) {
          setStep('setup-username');
        }
      } else {
        setError('Invalid username or password');
      }
      return;
    } finally {
      submission.current = null;
      if (!signal.aborted) {
        setLoading(false);
        onSubmittingChange?.(false);
      }
    }

    try {
      setToken(result.token);
    } catch {
      setStep('login');
      setPassword('');
      const accepted = claiming ? 'Your password was set.' : 'Your sign-in was accepted.';
      setError(accepted + ' This browser could not save your session. Allow site storage or free up space, then sign in again.');
      return;
    }
    onLogin?.();
  };

  const isSetup = step === 'setup-username' || step === 'setup-password';
  if (!isSetup && chooseFactor && factorMethods.length) {
    if (enrolling) return <AccountFactorInput key="enroll" householdId={context.householdId}
      purpose="enroll" methods={factorMethods} onVerified={() => setEnrolling(false)} onCancel={() => setEnrolling(false)} />;
    return <>
      <AccountFactorInput key="sign-in" householdId={context.householdId} purpose="sign-in" methods={factorMethods}
        onVerified={onLogin} onCancel={() => setChooseFactor(false)} />
      <Button variant="subtle" fullWidth mt="xs" onClick={() => setEnrolling(true)}>Set up an authenticator</Button>
    </>;
  }

  return (
    <form onSubmit={handleSubmit}>
      <Stack gap="md">
        <div>
          <AuthTitle>{isSetup ? 'First-time setup' : 'Sign in'}</AuthTitle>
          {isSetup ? <AuthLead>Set up this station&apos;s administrator.</AuthLead>
            : page && <AuthLead>A private station for one household.</AuthLead>}
        </div>

        {step === 'setup-password' ? (
          <Text size="sm">
            Setting password for <strong>{username}</strong>
          </Text>
        ) : (
          <TextInput
            label="Username"
            value={username}
            onChange={(e) => setUsername(e.currentTarget.value)}
          />
        )}

        {step === 'setup-password' && (
          <TextInput
            label="Setup code"
            descriptionProps={{ component: 'div' }}
            description={<>On the machine that runs the station, run:<Code block>node tools/cli/setup-code.cli.mjs</Code>
              In Docker, run:<Code block>docker compose exec -u node dayside-station node tools/cli/setup-code.cli.mjs</Code></>}
            value={code}
            onChange={(e) => setCode(e.currentTarget.value)}
            autoComplete="one-time-code"
            autoCapitalize="none"
            spellCheck={false}
          />
        )}

        {step !== 'setup-username' && (
          <PasswordInput
            value={password}
            onChange={setPassword}
            label={step === 'setup-password' ? 'Choose a password' : undefined}
          />
        )}

        {error && <Alert color="red">{error}</Alert>}

        <Button
          type="submit"
          loading={loading}
          fullWidth
          disabled={
            step === 'setup-username' ? !username :
            step === 'setup-password' ? !password || !code.trim() :
            !username || !password
          }
        >
          {step === 'setup-username' ? 'Continue' :
           step === 'setup-password' ? 'Set password and sign in' :
           'Sign in'}
        </Button>
        {!isSetup && factorMethods.length > 0 && <Button type="button" disabled={loading} variant="default" fullWidth onClick={() => {
          setPassword('');
          setChooseFactor(true);
        }}>Use a passkey or authenticator</Button>}
        {onCancel && <Button type="button" variant="subtle" disabled={loading} onClick={onCancel}>Cancel</Button>}
      </Stack>
    </form>
  );
}

function BrowserLoginScreenFormShape() {
  return <Stack gap="md" aria-hidden="true">
    <AuthTitle><SkeletonText width="40%" /></AuthTitle>
    <FormShape count={2} />
    <Skeleton height="var(--auth-control-height)" />
  </Stack>;
}
