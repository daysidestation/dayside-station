// frontend/src/modules/Auth/LoginScreen.jsx
import { useContext, useState } from 'react';
import { Stack, TextInput, Button, Text, Title, Paper, Alert, Code } from '@mantine/core';
import { DaysideAPI } from '../../lib/api.mjs';
import { setToken } from '../../lib/auth.js';
import { ErrorState, LoadingState, useRetryRegion } from '../../lib/ui/index.js';
import { submitBrowserSession } from './browserEnrollment.js';
import { PublicAuthContext } from './PublicAuthContext.jsx';
import PasswordInput from './methods/PasswordInput.jsx';
import AccountFactorInput from './methods/AccountFactorInput.jsx';
import './Auth.scss';

export default function LoginScreen({ onLogin, preferFactors = false }) {
  const { data, error, pending, reload } = useContext(PublicAuthContext);
  const [formContext, setFormContext] = useState(data);
  // Keep the last accepted mode available while the next route check runs.
  if (data && data !== formContext) setFormContext(data);
  const { regionProps, retry } = useRetryRegion(reload, !formContext && pending);

  return <div className="auth-container">
    <Paper component="section" {...regionProps} aria-label="Sign-in setup" className="auth-card" p="xl" radius="md">
      {formContext ? <LoginForm context={formContext} onLogin={onLogin} preferFactors={preferFactors} />
        : error ? <ErrorState error={error} onRetry={retry} label="Sign-in setup" />
        : <LoadingState label="Sign-in setup" rows={2} />}
    </Paper>
  </div>;
}

function stepFor(setupAdmin) {
  if (setupAdmin === null) return 'login';
  return setupAdmin ? 'setup-password' : 'setup-username';
}

function LoginForm({ context, onLogin, preferFactors }) {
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

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError(null);
    if (step === 'setup-username') {
      setStep('setup-password');
      return;
    }

    const claiming = step === 'setup-password';
    setLoading(true);
    let result;
    try {
      if (context.sessionMode === 'scoped') {
        await submitBrowserSession('/api/v1/auth/session', { username, password }, context.householdId);
        onLogin?.();
        return;
      }
      result = await DaysideAPI(claiming ? '/api/v1/auth/claim' : '/api/v1/auth/token', claiming ? { username, password, code: code.trim() } : { username, password }, 'POST');
    } catch (failure) {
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
      setLoading(false);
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
  const subtitle = isSetup ? 'First-Time Setup' : 'DaysideStation';
  if (!isSetup && chooseFactor && factorMethods.length) {
    if (enrolling) return <AccountFactorInput key="enroll" householdId={context.householdId}
      purpose="enroll" methods={factorMethods} onVerified={() => setEnrolling(false)} onCancel={() => setEnrolling(false)} />;
    return <>
      <AccountFactorInput key="sign-in" householdId={context.householdId} purpose="sign-in" methods={factorMethods}
        onVerified={onLogin} onCancel={() => setChooseFactor(false)} />
      <Button variant="subtle" mt="md" onClick={() => setEnrolling(true)}>Set up an authenticator</Button>
    </>;
  }

  return (
    <form onSubmit={handleSubmit}>
      <Stack gap="md" align="center">
        <Title order={3}>{context.householdName || 'DaysideStation'}</Title>
        <Text c="dimmed" size="sm">{subtitle}</Text>

        {step === 'setup-password' ? (
          <Text size="sm" w="100%">
            Setting password for <strong>{username}</strong>
          </Text>
        ) : (
          <TextInput
            label="Username"
            value={username}
            onChange={(e) => setUsername(e.currentTarget.value)}
            w="100%"
          />
        )}

        {step === 'setup-password' && (
          <TextInput
            label="Setup Code"
            description={<>On the machine that runs the station, run <Code>node tools/cli/setup-code.cli.mjs</Code>. In Docker, run <Code>docker compose exec -u node dayside-station node tools/cli/setup-code.cli.mjs</Code>.</>}
            value={code}
            onChange={(e) => setCode(e.currentTarget.value)}
            autoComplete="one-time-code"
            autoCapitalize="none"
            spellCheck={false}
            w="100%"
          />
        )}

        {step !== 'setup-username' && (
          <div style={{ width: '100%' }}>
            <PasswordInput
              value={password}
              onChange={setPassword}
              label={step === 'setup-password' ? 'Choose a Password' : undefined}
            />
          </div>
        )}

        {error && <Alert color="red" w="100%">{error}</Alert>}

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
           step === 'setup-password' ? 'Set Password & Sign In' :
           'Sign In'}
        </Button>
        {!isSetup && factorMethods.length > 0 && <Button type="button" variant="default" onClick={() => {
          setPassword('');
          setChooseFactor(true);
        }}>Use a passkey or authenticator</Button>}
      </Stack>
    </form>
  );
}
