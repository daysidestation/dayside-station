// frontend/src/modules/Auth/InviteAccept.jsx
import { FormShape } from '../../lib/ui/LoadingLayouts.jsx';
import { useState, useLayoutEffect, useRef } from 'react';
import useDocumentTitle from '../../hooks/useDocumentTitle.js';
import { useParams, useNavigate } from 'react-router-dom';
import { Stack, TextInput, Button, Alert, PasswordInput } from '@mantine/core';
import { daysideApiResponse } from '../../lib/api.mjs';
import { setToken } from '../../lib/auth.js';
import { DataSlot } from '../../lib/ui/DataSlot.jsx';
import { Skeleton, SkeletonText } from '../../lib/ui/Skeleton.jsx';
import AuthFrame, { AuthLead, AuthTitle } from './AuthFrame.jsx';

export default function InviteAccept() {
  useDocumentTitle('Invite');
  const { token } = useParams();
  return <AuthFrame page className="auth-invite"><Invitation key={token} token={token} /></AuthFrame>;
}

function Invitation({ token }) {
  const navigate = useNavigate();
  const path = '/api/v1/auth/invite/' + encodeURIComponent(token);
  const active = useRef(null);
  const [attempt, setAttempt] = useState(0);
  const [outcome, setOutcome] = useState('loading');
  const [refused, setRefused] = useState(false);
  const [invite, setInvite] = useState(null);
  const [displayName, setDisplayName] = useState('');
  const [recipientCode, setRecipientCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  // Retire both requests during the commit that removes this invitation.
  // The raw response also keeps the secret path out of API error reports.
  useLayoutEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    active.current = signal;
    async function lookup() {
      try {
        const response = await daysideApiResponse(path, { signal });
        if (signal.aborted) return;
        if (response.status === 404) return setOutcome('empty');
        if (response.status === 401 || response.status === 403) {
          setRefused(true);
          return setOutcome('failed');
        }
        if (!response.ok) return setOutcome('failed');
        const data = await response.json();
        if (signal.aborted) return;
        if (typeof data?.username !== 'string' || !data.username.trim()
            || (data.displayName != null && typeof data.displayName !== 'string')
            || (data.requiresCode !== undefined && typeof data.requiresCode !== 'boolean')) {
          return setOutcome('failed');
        }
        setInvite(data);
        setDisplayName(data.displayName || '');
        setOutcome('loaded');
      } catch {
        if (!signal.aborted) setOutcome('failed');
      }
    }
    void lookup();
    return () => controller.abort();
  }, [path, attempt]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    const signal = active.current;
    if (signal.aborted || submitting || !invite || (invite.requiresCode && !recipientCode)
        || password.length < 8 || password !== confirmPassword) return;
    setSubmitting(true);
    setError(null);
    try {
      const response = await daysideApiResponse(path + '/accept', {
        signal, method: 'POST', data: {
          password,
          ...(invite.requiresCode ? { recipientCode } : {}),
          ...(invite.requiresCode === false ? { existingPassword: password } : {}),
          displayName
        },
      });
      if (!response.ok) throw new Error();
      const result = response.status === 204 ? null : await response.json();
      if (signal.aborted) return;
      if (result?.token) setToken(result.token);
      navigate('/');
    } catch {
      if (!signal.aborted) setError('Check your credentials or ask for a fresh invitation.');
    } finally {
      if (!signal.aborted) setSubmitting(false);
    }
  };

  return (
    <DataSlot componentId="InviteAccept" regionId="form" name="invite" outcome={outcome}
      refused={refused ? <span>This invitation is unavailable to this account.</span> : null}
      placeholder={InviteAcceptFormShape} onRetry={() => { setOutcome('loading'); setAttempt(n => n + 1); }}
      empty={<div role="alert">
        <AuthTitle>Invalid invite</AuthTitle>
        <AuthLead>This invite link is invalid or has already been used.</AuthLead>
      </div>}>
      {invite && <form onSubmit={handleSubmit}>
        <Stack gap="md">
          <div>
            <AuthTitle>Welcome, {invite.username}</AuthTitle>
            <AuthLead>Set up your account to get started.</AuthLead>
          </div>

          <TextInput
            label="Display name"
            value={displayName}
            onChange={(e) => setDisplayName(e.currentTarget.value)}
          />
          {invite.requiresCode && (
            <PasswordInput
              label="Recipient code"
              description="Ask the person who invited you for the separate code."
              autoComplete="one-time-code"
              value={recipientCode}
              onChange={(e) => setRecipientCode(e.currentTarget.value)}
              required
            />
          )}
          <PasswordInput
            label={invite.requiresCode === false ? 'Current password' : 'Password'}
            value={password}
            onChange={(e) => setPassword(e.currentTarget.value)}
            description="At least 8 characters"
          />
          <PasswordInput
            label="Confirm password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.currentTarget.value)}
            error={confirmPassword && password !== confirmPassword ? 'Passwords do not match' : null}
          />

          {error && <Alert color="red">{error}</Alert>}

          <Button
            type="submit"
            loading={submitting}
            disabled={(invite.requiresCode && !recipientCode) || password.length < 8 || password !== confirmPassword}
            fullWidth
          >
            Create account
          </Button>
        </Stack>
      </form>}
    </DataSlot>
  );
}

function InviteAcceptFormShape() {
  return <Stack gap="md" aria-hidden="true">
    <div><AuthTitle><SkeletonText width="75%" /></AuthTitle><SkeletonText width="90%" /></div>
    <FormShape count={4} />
    <Skeleton height="var(--auth-control-height)" />
  </Stack>;
}
