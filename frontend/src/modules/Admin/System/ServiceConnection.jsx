import { FormShape } from '../../../lib/ui/LoadingLayouts.jsx';
import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Alert, Anchor, Badge, Button, Group, Paper, PasswordInput, Stack, Text, TextInput, Title } from '@mantine/core';
import { IconArrowBack } from '@tabler/icons-react';
import { DaysideAPI } from '../../../lib/api.mjs';
import { LoadingState } from '../../../lib/ui/index.js';

export const CONNECTABLE = Object.freeze({
  plex: {
    name: 'Plex', credential: 'Plex token', placeholder: 'http://plex:32400',
    help: 'In Plex Web, open any item, choose Get Info, then View XML. The token is the X-Plex-Token value at the end of the address.',
  },
  immich: {
    name: 'Immich', credential: 'API key', placeholder: 'http://immich_server:2283',
    help: 'In Immich, open Account Settings, then API Keys. The key needs permission to read your user.',
  },
});

const STATUS = {
  unconfigured: ['gray', 'Not connected'],
  verified: ['green', 'Connected'],
  unavailable: ['yellow', 'Not reachable'],
  action_required: ['red', 'Needs attention'],
};
const LIBRARIES = { movies: 'Movies', tv: 'TV', music: 'Music' };
const COVERAGE = { available: 'found', empty: 'empty', unknown: 'could not be read' };

const describeLibraries = libraries => {
  const found = Object.keys(LIBRARIES).filter(kind => libraries[kind]);
  return found.length
    ? found.map(kind => `${LIBRARIES[kind]}: ${COVERAGE[libraries[kind]]}`).join(' · ')
    : 'No movie, TV or music library found.';
};

const describeError = error => (error?.status === 401 || error?.status === 403
  ? 'Sign in as an administrator to change this connection.'
  : (error?.body?.code === 'invalid_input' && error.body.field === 'url')
    ? 'Enter an address such as http://plex:32400. A public address needs https.'
    : error?.body?.error || 'The request could not be completed. Try again.');

export default function ServiceConnection({ provider }) {
  const { name, credential: credentialLabel, placeholder, help } = CONNECTABLE[provider];
  const path = `/api/v1/admin/integrations/${provider}/connection`;
  const [saved, setSaved] = useState(null);
  const [url, setUrl] = useState('');
  const [credential, setCredential] = useState('');
  const [busy, setBusy] = useState('load');
  const [message, setMessage] = useState(null);
  const [error, setError] = useState(null);
  const [confirming, setConfirming] = useState(false);
  const mounted = useRef(true);

  const run = async (kind, request, done) => {
    setBusy(kind); setError(null); setMessage(null);
    try {
      const result = await request();
      if (mounted.current) done(result);
    } catch (problem) {
      if (mounted.current) setError(describeError(problem));
    } finally {
      if (mounted.current) setBusy(null);
    }
  };
  const load = () => run('load', () => DaysideAPI(path), result => { setSaved(result); setUrl(result.url ?? ''); });
  useEffect(() => {
    mounted.current = true;
    load();
    return () => { mounted.current = false; };
  }, []);

  const input = { url: url.trim(), credential: credential.trim() };
  const ready = input.url && input.credential && !busy;
  const test = () => run('test', () => DaysideAPI(`${path}/test`, input, 'POST'), ({ libraries }) => setMessage(
    `${name} accepted this connection. It is not saved yet.${libraries ? ` ${describeLibraries(libraries)}` : ''}`,
  ));
  const connect = () => run('connect', () => DaysideAPI(path, input, 'PUT'), result => {
    setSaved(result); setUrl(result.url); setCredential(''); setMessage(`${name} is connected.`);
  });
  const disconnect = () => run('disconnect', () => DaysideAPI(path, { confirm: true }, 'DELETE'), result => {
    setSaved(result); setUrl(''); setCredential(''); setConfirming(false); setMessage(`${name} is disconnected.`);
  });

  const [color, label] = STATUS[saved?.status] ?? [];
  return (
    <Stack component="section" gap="md" maw={640} aria-label={`${name} connection`} aria-busy={Boolean(busy)}>
      <Anchor component={Link} to="/admin/system/integrations" size="sm" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
        <IconArrowBack size={14} aria-hidden="true" /> Back to Integrations
      </Anchor>
      <Group gap="sm">
        <Title order={2}>{name}</Title>
        {label && <Badge color={color} variant="light">{label}</Badge>}
      </Group>
      {!saved && busy === 'load' && <LoadingState componentId="ServiceConnection" regionId="form"
        placeholder={ServiceConnectionFormShape} label={`${name} connection`} />}
      {error && <Alert color="red">{error}</Alert>}
      {message && <Alert color="green">{message}</Alert>}
      {!saved && !busy && <Group><Button variant="light" onClick={load}>Try again</Button></Group>}
      {saved && (
        <>
          {saved.restartRequired && (
            <Alert color="yellow">
              Restart Dayside Station to {saved.status === 'unconfigured' ? `stop using ${name}` : 'use this connection'}.
            </Alert>
          )}
          {saved.status === 'unavailable' && <Text>The saved address did not answer. Check that {name} is running, then check again.</Text>}
          {saved.status === 'action_required' && <Text>{name} did not accept the saved connection. Enter the details again.</Text>}
          {saved.libraries && <Text size="sm" c="dimmed">{describeLibraries(saved.libraries)}</Text>}
          {saved.editable ? (
            <Paper withBorder p="md">
              <Stack gap="sm">
                <TextInput
                  label="Address" value={url} placeholder={placeholder} autoComplete="off" spellCheck={false}
                  description="An address this station can reach. A service in the same Docker network uses its container name."
                  onChange={event => { setUrl(event.currentTarget.value); setMessage(null); }}
                />
                <PasswordInput
                  label={credentialLabel} value={credential} autoComplete="new-password" description={help}
                  placeholder={saved.status === 'unconfigured' ? undefined : 'Saved. Enter it again to change the connection.'}
                  onChange={event => { setCredential(event.currentTarget.value); setMessage(null); }}
                />
                <Group>
                  <Button disabled={!ready && busy !== 'connect'} loading={busy === 'connect'} onClick={connect}>Connect</Button>
                  <Button variant="light" disabled={!ready && busy !== 'test'} loading={busy === 'test'} onClick={test}>Test only</Button>
                </Group>
              </Stack>
            </Paper>
          ) : (
            <Text>
              {saved.url && <>Address: {saved.url}. </>}
              {saved.reason === 'managed_elsewhere'
                ? 'This connection was set up by hand. Change it in the settings files.'
                : 'This station keeps its credentials in a secret store that cannot be changed here.'}
            </Text>
          )}
          {saved.status !== 'unconfigured' && (
            <Group>
              <Button variant="subtle" disabled={Boolean(busy)} loading={busy === 'load'} onClick={load}>Check again</Button>
              {saved.editable && !confirming && (
                <Button color="red" variant="subtle" disabled={Boolean(busy)} onClick={() => setConfirming(true)}>Disconnect</Button>
              )}
              {confirming && (
                <>
                  <Button color="red" loading={busy === 'disconnect'} onClick={disconnect}>Disconnect {name}</Button>
                  <Button variant="subtle" disabled={Boolean(busy)} onClick={() => setConfirming(false)}>Keep it</Button>
                </>
              )}
            </Group>
          )}
        </>
      )}
    </Stack>
  );
}

function ServiceConnectionFormShape() {
  return <FormShape count={3} />;
}
