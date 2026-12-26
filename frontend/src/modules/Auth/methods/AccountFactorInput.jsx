import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Group, Stack, Text, TextInput } from '@mantine/core';
import { AuthLead, AuthTitle } from '../AuthFrame.jsx';
import { browserSupportsWebAuthn, startAuthentication, startRegistration, WebAuthnAbortService } from '@simplewebauthn/browser';
import PasswordInput from './PasswordInput.jsx';
import { submitBrowserSession } from '../browserEnrollment.js';

const enrollmentPath = '/api/v1/auth/factors/enroll';
const sessionPath = '/api/v1/auth/factors/session';
const labels = { passkey: 'Passkey', totp: 'Authenticator code' };
const headings = { enroll: 'Set up an authenticator', 'sign-in': 'Sign in', 'step-up': 'Verify your sign-in' };

async function post(path, body, signal) {
  const response = await fetch(path, { method: 'POST', credentials: 'same-origin', cache: 'no-store', signal,
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!response.ok) throw Object.assign(new Error('Factor request failed'), { status: response.status });
  return response.status === 204 ? null : response.json();
}

function errorCopy(error) {
  if (error.status === 429) return 'Too many attempts. Try again in a few minutes.';
  if (error.status >= 500) return 'Sign-in verification is unavailable. Try again.';
  if (['cookie_missing', 'session_unavailable'].includes(error.code)) return error.message;
  return 'The verification was not accepted. Try again.';
}

export default function AccountFactorInput({ householdId, purpose, methods: accepted = ['passkey', 'totp'], claimRequired = true, onVerified, onCancel }) {
  const enrolling = purpose === 'enroll';
  const signingIn = purpose === 'sign-in';
  // A browser without passkeys, such as an app's built-in one, is offered the code only.
  const [passkeys] = useState(browserSupportsWebAuthn);
  const methods = accepted.filter(value => labels[value] && (passkeys || value !== 'passkey'));
  const [method, setMethod] = useState(methods.includes('passkey') ? 'passkey' : 'totp');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [claim, setClaim] = useState('');
  const [pending, setPending] = useState(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const active = useRef(null);
  const root = enrolling ? enrollmentPath : sessionPath;

  function abort() {
    const operation = active.current;
    active.current = null;
    operation?.controller.abort();
    if (operation?.prompt) WebAuthnAbortService.cancelCeremony();
  }

  useEffect(() => () => abort(), []);

  const reset = () => {
    abort();
    setPending(null);
    setPassword('');
    setClaim('');
    setCode('');
    setBusy(false);
    setError(null);
  };

  function cancel() {
    reset();
    onCancel?.();
  }

  async function submit(event) {
    event.preventDefault();
    if (active.current) return;
    const operation = { controller: new AbortController(), prompt: false };
    active.current = operation;
    const { signal } = operation.controller;
    const current = () => active.current === operation && !signal.aborted;
    setBusy(true);
    setError(null);
    try {
      let challenge = pending;
      let response;
      if (!challenge) {
        const input = enrolling ? { method, ...(claim && { claim }) }
          : { purpose, method, ...(signingIn && { username }), ...(method === 'totp' && { password }) };
        challenge = await post(root + '/options', input, signal);
        if (!current()) return;
        if (typeof challenge?.ceremonyId !== 'string' || !challenge.options) throw new Error('Invalid factor options');
        setPassword('');
        setClaim('');
        if (method === 'totp') {
          setPending(challenge);
          return;
        }
        operation.prompt = true;
        const prompt = enrolling ? startRegistration : startAuthentication;
        response = await prompt({ optionsJSON: challenge.options });
        operation.prompt = false;
      } else {
        response = code;
        setCode('');
      }

      if (!current()) return;
      const body = { ceremonyId: challenge.ceremonyId, response, ...(!enrolling && { purpose }) };
      if (enrolling) await post(root + '/finish', body, signal);
      else await submitBrowserSession(root + '/finish', body, householdId, { signal });
      if (current()) onVerified?.();
    } catch (failure) {
      if (current()) {
        setPending(null);
        setPassword('');
        setCode('');
        if (!['AbortError', 'NotAllowedError'].includes(failure.name) && failure.code !== 'ERROR_CEREMONY_ABORTED') {
          setError(errorCopy(failure));
        }
      }
    } finally {
      if (active.current === operation) {
        active.current = null;
        setBusy(false);
      }
    }
  }

  if (!methods.length) return (
    <Stack gap="md">
      <AuthTitle>{headings[purpose]}</AuthTitle>
      <AuthLead>This needs a passkey, and passkeys do not work here. Open this page in a browser that has yours.</AuthLead>
      <Button type="button" variant="default" fullWidth onClick={cancel}>Cancel</Button>
    </Stack>
  );
  return (
    <form onSubmit={submit}>
      <Stack gap="md">
        <AuthTitle>{headings[purpose]}</AuthTitle>
        {!pending && methods.length > 1 && (
          <Group gap="xs" grow role="group" aria-label="Verification method">
            {methods.map(value => (
              <Button key={value} aria-pressed={method === value} variant={method === value ? 'filled' : 'default'} disabled={busy}
                onClick={() => { reset(); setMethod(value); }}>
                {labels[value]}
              </Button>
            ))}
          </Group>
        )}
        {signingIn && !pending && <TextInput label="Username" autoComplete="username" value={username}
          onChange={event => setUsername(event.currentTarget.value)} />}
        {!enrolling && method === 'totp' && !pending && <PasswordInput value={password} onChange={setPassword} />}
        {enrolling && claimRequired && !pending && <TextInput label="Enrollment claim" value={claim} autoComplete="off"
          onChange={event => setClaim(event.currentTarget.value)} />}
        {enrolling && pending?.options.secret && <>
          <Text size="sm">Add this key to your authenticator app.</Text>
          <TextInput label="Authenticator setup key" value={pending.options.secret} readOnly autoComplete="off" />
        </>}
        {pending && <TextInput label="Six-digit code" inputMode="numeric" autoComplete="one-time-code" maxLength={6}
          value={code} onChange={event => setCode(event.currentTarget.value.replace(/[^\d]/g, ''))} />}
        {error && <Alert color="red" role="alert">{error}</Alert>}
        <Button type="submit" fullWidth loading={busy} disabled={pending ? !/^\d{6}$/.test(code)
          : (signingIn && !username.trim()) || (!enrolling && method === 'totp' && !password)}>
          {pending ? 'Verify code' : method === 'passkey' ? 'Continue with passkey' : 'Continue'}
        </Button>
        <Button type="button" variant="default" fullWidth onClick={cancel}>Cancel</Button>
      </Stack>
    </form>
  );
}
