import { useContext, useState } from 'react';
import { Alert, Button, Code, PasswordInput, Stack, Text, TextInput } from '@mantine/core';
import useDocumentTitle from '../../hooks/useDocumentTitle.js';
import { DaysideAPI } from '../../lib/api.mjs';
import { PublicAuthContext } from './PublicAuthContext.jsx';
import SetupHelp from './SetupHelp.jsx';
import AuthFrame, { AuthLead, AuthTitle } from './AuthFrame.jsx';

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const COMMAND = 'node tools/cli/setup-code.cli.mjs --username NAME';

/** Wait for the station to restart with its new household. */
async function untilStarted() {
  for (let attempt = 0; attempt < 120; attempt++) {
    await pause(1000);
    try {
      if ((await DaysideAPI('/api/v1/auth/setup-status')).needsSetup === false) return true;
    } catch { /* The station is between its setup page and its normal start. */ }
  }
  return false;
}

export default function SetupPage() {
  useDocumentTitle('Setup');
  const { data } = useContext(PublicAuthContext);
  if (!data?.newHousehold) return <SetupHelp onRetry={() => { window.location.href = '/'; }} />;
  return <NewHousehold />;
}

function NewHousehold() {
  const [form, setForm] = useState(() => ({
    code: '', username: '', displayName: '', birthyear: '', householdName: '',
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || '', password: '', confirm: '',
  }));
  const [error, setError] = useState(null);
  const [phase, setPhase] = useState('form');
  const field = name => ({
    value: form[name], required: true,
    error: error?.field === name ? error.message : null,
    onChange: event => {
      const { value } = event.currentTarget;
      setForm(current => ({ ...current, [name]: value }));
    },
  });
  const mismatch = form.confirm && form.password !== form.confirm;

  const submit = async event => {
    event.preventDefault();
    if (form.password !== form.confirm) return;
    setError(null);
    setPhase('saving');
    try {
      const { confirm: _confirm, ...values } = form;
      await DaysideAPI('/api/v1/auth/setup', {
        ...values, code: form.code.trim(), username: form.username.trim().toLowerCase(), birthyear: Number(form.birthyear),
      }, 'POST');
    } catch (failure) {
      setError({ message: failure.body?.error ?? 'Setup did not finish. Try again.', field: failure.body?.field });
      setPhase('form');
      return;
    }
    setPhase('starting');
    if (await untilStarted()) window.location.href = '/admin/household/setup';
    else setPhase('slow');
  };

  if (phase === 'starting' || phase === 'slow') return (
    <AuthFrame page><Stack gap="md">
      <AuthTitle>{form.householdName} is saved</AuthTitle>
      <AuthLead role="status">{phase === 'starting' ? 'Starting the station. This can take a minute or two.'
        : 'The station is taking longer than expected to start. Check its log on the machine that runs it.'}</AuthLead>
      {phase === 'slow' && <Button onClick={() => { window.location.href = '/admin/household/setup'; }}>Set up apps</Button>}
    </Stack></AuthFrame>
  );

  return (
    <AuthFrame page wide>
      <form onSubmit={submit}><Stack gap="md">
        <AuthTitle>Set up your station</AuthTitle>
        <Text>Start with one adult owner. You can add people, connect services and choose optional starter content later in Admin.</Text>
        <Text component="div">
          To get a setup code, run this on the machine that runs the station:<Code block>{COMMAND}</Code>
          In Docker, run:<Code block>docker compose exec -u node dayside-station {COMMAND}</Code>
        </Text>
        <TextInput label="Setup code" autoComplete="one-time-code" autoCapitalize="none" spellCheck={false} {...field('code')} />
        <TextInput label="Username" description="The same name you gave the command" autoComplete="username" autoCapitalize="none" spellCheck={false} {...field('username')} />
        <TextInput label="Your name" autoComplete="name" {...field('displayName')} />
        <TextInput label="Birth year" description="The first administrator must be an adult" inputMode="numeric" pattern="[0-9]{4}" {...field('birthyear')} />
        <TextInput label="Household name" {...field('householdName')} />
        <TextInput label="Time zone" {...field('timezone')} />
        <PasswordInput label="Password" description="At least 8 characters" autoComplete="new-password" minLength={8} {...field('password')} />
        <PasswordInput label="Confirm password" autoComplete="new-password" {...field('confirm')} error={mismatch ? 'Passwords do not match' : null} />
        {error && !error.field && <Alert color="red">{error.message}</Alert>}
        <Button type="submit" fullWidth loading={phase === 'saving'} disabled={Boolean(mismatch)}>Create household</Button>
      </Stack></form>
    </AuthFrame>
  );
}
