import { ListShape } from '../../../lib/ui/LoadingLayouts.jsx';
import { useCallback, useEffect, useState } from 'react';
import { Alert, Badge, Button, Checkbox, Group, Modal, Stack, Table, Text, TextInput, Title, UnstyledButton } from '@mantine/core';
import { daysideApiResponse } from '../../../lib/api.mjs';
import { useRefreshableRead } from '../../../lib/hooks/useRefreshableRead.js';
import { ConfirmModal } from '../../../lib/ui/ConfirmModal.jsx';
import { EmptyState, ErrorState, LoadingState, SectionCard, StateMessage, createAppLogger } from '@/lib/ui';

const path = 'api/v1/admin/access/workloads/';
const logger = createAppLogger('admin').child('screens');
export const AREAS = {
  home: { label: 'Home', look: 'Weather, events, chores and the family list', act: 'Run scripts and the keypad' },
  media: { label: 'Media', look: 'Videos, music, artwork and lyrics', act: 'Save what was played' },
  piano: { label: 'Piano', look: 'Lessons, songs, games and each player\'s progress', act: 'Pick a name, practise and save progress' },
  school: { label: 'School', look: 'Lessons, books and each learner\'s work', act: 'Pick a name, do school work and print' },
  fitness: { label: 'Fitness', look: 'Workouts, sessions and standings', act: 'Run a workout, the fan and the lights' },
  emulator: { label: 'Games', look: 'The list of console games, and playing one', act: 'Load and save progress with a fingerprint' },
  'party-games': { label: 'Party games', look: 'Which games there are', act: 'Pick teams and host a game, secret words included' },
};
const post = (name, data) => daysideApiResponse(path + name, { method: 'POST', data });
const failure = (status, ahead) => (ahead && status === 403 ? 'Only a signed-in administrator can do this. Sign in again, then retry.' : {
  403: 'Only the installation owner can do this, with a sign-in from the last five minutes. Sign in again, then retry.',
  404: 'No screen is showing that code. Codes last ten minutes. Check the screen and try again.',
  409: 'This screen changed since the page loaded. Its current settings are shown now.',
}[status]) ?? 'The change was not saved. Try again.';
const areaText = areas => areas.map(({ id, act }) => `${AREAS[id]?.label ?? id}${act ? '' : ' (look only)'}`).join(', ');

const HOW = {
  code: 'An administrator typed the code shown on the screen.',
  installer: 'From a computer that can reach the screen, with no code.',
  claim: 'With a one-time claim sent to the screen.',
};
const KEEPER = {
  android: 'In Android\'s own key store on the screen. No app can copy it out, ours included.',
  browser: 'In the screen\'s browser, marked so it cannot be copied out. Clearing the site data deletes it.',
  terminal: 'In a file on the screen\'s computer that only its display account can read.',
};
const when = at => new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** How a screen is paired and where its key is, with the way to end it. */
function PairingDetails({ screen, onClose, onRemove }) {
  const { pairing, signedIn, keyFingerprint } = screen ?? {};
  const rows = screen ? [
    ['How it was paired', HOW[pairing?.how] ?? 'Not recorded. It was paired before the station kept this.'],
    ...(pairing ? [['Paired', when(pairing.at)]] : []),
    ['What proves it', 'A private key the screen made for itself. It never leaves the screen. The screen signs in with it every minute or two.'],
    ['Where the private key is', KEEPER[signedIn?.keeper] ?? 'On the screen. The station learns where once the screen signs in.'],
    ['What the station keeps', 'Only the matching public key, which is no secret. It cannot be used to sign in.'],
    ...(keyFingerprint ? [['Public key fingerprint', <Text span size="sm" ff="monospace">{keyFingerprint.match(/.{4}/g).join(' ')}</Text>]] : []),
    ['Last sign-in', signedIn ? when(signedIn.at) : 'None since the station last started.'],
  ] : [];
  return <Modal opened={Boolean(screen)} onClose={onClose} title={`${screen?.name} pairing`} centered
    closeButtonProps={{ 'aria-label': 'Close dialog' }}>
    <Stack gap="md">
      <Stack component="dl" gap="sm" m={0}>{rows.map(([term, detail]) => <div key={term}>
        <Text component="dt" size="xs" c="dimmed">{term}</Text>
        <Text component="dd" size="sm" m={0}>{detail}</Text>
      </div>)}</Stack>
      <Group justify="space-between">
        <Button variant="light" color="red" onClick={() => onRemove(screen)}>Unpair this screen</Button>
        <Button variant="subtle" onClick={onClose}>Close</Button>
      </Group>
    </Stack>
  </Modal>;
}

/** What a screen's own link to this page fills in: `#code=…&name=…&areas=media`. Nothing is paired by opening it. */
function readOffer() {
  const link = new URLSearchParams(window.location.hash.slice(1));
  const code = (link.get('code') ?? '').replace(/[^a-z0-9]/gi, '').toUpperCase();
  return code.length === 8 ? { code, name: link.get('name') ?? '', areas: (link.get('areas') ?? '').split(',') } : null;
}
const sameName = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

export function AreaChoice({ areas, value, onChange, disabled }) {
  return <Stack gap="md" component="fieldset" style={{ border: 0, padding: 0, margin: 0 }}>
    <Text component="legend" fw={600} size="sm">What it may show with nobody signed in</Text>
    {areas.map(id => {
      const row = value.find(item => item.id === id);
      const { label, look, act } = AREAS[id] ?? { label: id };
      return <Group key={id} align="flex-start" style={{ gap: '4px var(--mantine-spacing-lg)' }}>
        <Checkbox label={label} description={look} checked={Boolean(row)} disabled={disabled} w={280}
          onChange={event => onChange(event.currentTarget.checked ? [...value, { id, act: true }] : value.filter(item => item.id !== id))} />
        <Checkbox label={`People can use ${label}`} description={act} checked={Boolean(row?.act)} disabled={disabled || !row}
          onChange={event => { const { checked } = event.currentTarget; onChange(value.map(item => item.id === id ? { id, act: checked } : item)); }} />
      </Group>;
    })}
    <Text size="xs" c="dimmed">Money, health, life history and Admin always need a person to sign in.</Text>
  </Stack>;
}

function ScreenForm({ screen, areas, offer, busy, onSubmit, onCancel }) {
  const [chosen, setChosen] = useState(() => (screen.areas.length || !offer ? screen.areas
    : areas.filter(id => offer.areas.includes(id)).map(id => ({ id, act: true }))));
  const [code, setCode] = useState(offer?.code ?? '');
  const [pairing, setPairing] = useState(!screen.paired || Boolean(offer));
  const letters = code.replace(/[^a-z0-9]/gi, '');
  const ready = chosen.length > 0 && (!pairing || letters.length === 8);
  return <Stack component="form" gap="md" aria-label={screen.name} onSubmit={event => {
    event.preventDefault();
    if (ready) onSubmit(pairing ? 'pair' : 'areas', { screenId: screen.id, areas: chosen, ...(pairing ? { code } : { expectedVersion: screen.version }) });
  }}>
    <Title order={4}>{screen.name}</Title>
    {pairing && <>
      {offer ? <Text size="sm">Pair only if {screen.name} shows this same code now.</Text>
        : <Text size="sm">On that screen, open the address it normally uses with /pair at the end, such as <Text span ff="monospace" style={{ overflowWrap: 'anywhere' }}>{window.location.origin}/pair</Text></Text>}
      <TextInput label="Code on the screen" placeholder="ABCD-EFGH" value={code} maxLength={12} autoComplete="off" spellCheck={false}
        disabled={busy} w={220} styles={{ input: { textTransform: 'uppercase', fontFamily: 'monospace' } }}
        onChange={event => setCode(event.currentTarget.value)} />
      {screen.paired && <Text size="sm">The screen paired now as {screen.name} will stop working.</Text>}
    </>}
    <AreaChoice areas={areas} value={chosen} onChange={setChosen} disabled={busy} />
    <Group>
      <Button type="submit" loading={busy} disabled={!ready}>{pairing ? 'Pair screen' : 'Save'}</Button>
      {!pairing && <Button variant="light" disabled={busy} onClick={() => setPairing(true)}>Pair a replacement</Button>}
      <Button variant="subtle" disabled={busy} onClick={onCancel}>Cancel</Button>
    </Group>
  </Stack>;
}

/** Screens that show the household with nobody signed in: pair, choose areas, remove. */
export default function ScreensIndex() {
  const [state, setState] = useState({ loading: true });
  const [offer, setOffer] = useState(readOffer);
  const [editing, setEditing] = useState(null);
  const [removing, setRemoving] = useState(null);
  const [inspecting, setInspecting] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);
  const read = useCallback(async (isCurrent, signal) => {
    try {
      const response = await daysideApiResponse(path + 'screens', { method: 'POST', data: {}, signal });
      if (!isCurrent()) return;
      if (!response.ok) { setState({ status: response.status }); return; }
      const data = await response.json();
      if (isCurrent()) setState({ data });
    } catch { if (isCurrent()) setState({ status: 503 }); }
  }, []);
  const { reload } = useRefreshableRead(read, { timeoutMs: 10000, onTimeout: useCallback(() => setState({ status: 503 }), []) });
  useEffect(() => { void reload(); }, [reload]);
  // A link opened while this page is already showing changes only the part after the #.
  useEffect(() => {
    const follow = () => { const next = readOffer(); if (next) { setOffer(next); setEditing(null); setNotice(null); } };
    window.addEventListener('hashchange', follow);
    return () => window.removeEventListener('hashchange', follow);
  }, []);
  /** The code is used, or not wanted: a reload does not bring it back. */
  const dropOffer = () => {
    setOffer(null);
    if (readOffer()) window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
  };

  async function change(name, body, done) {
    setBusy(true);
    setNotice(null);
    let status = 503;
    try { ({ status } = await post(name, body)); } catch { /* Shown as a failure below. */ }
    setBusy(false);
    const ok = status === 200;
    logger[ok ? 'info' : 'warn']('screens.' + name, { status, screen: body.screenId ?? body.credentialId });
    setNotice(ok ? { text: done } : { text: failure(status, state.data?.ahead), failed: true });
    if (ok) { setEditing(null); setRemoving(null); }
    if (ok && name === 'pair') dropOffer();
    if (ok || status === 409) { if (!ok) setEditing(null); void reload(); }
    else setRemoving(null);
  }

  if (state.loading) return <LoadingState componentId="ScreensIndex" regionId="list" placeholder={ScreensIndexListShape} label="screens" />;
  if (state.status === 403) return <StateMessage title="Only an administrator can pair screens"
    detail="Sign in as the person who set up this station." />;
  if (!state.data) return <ErrorState error={new Error('The screens could not be loaded.')} onRetry={() => { setState({ loading: true }); void reload(); }} label="Screens" />;
  const { screens, areas, ahead } = state.data;
  const named = offer ? screens.filter(row => sameName(row.name, offer.name)) : [];
  const selected = screens.find(row => row.id === (editing ?? (named.length === 1 ? named[0].id : null)));
  return <Stack>
    <Title order={2}>Screens</Title>
    <Text>A paired screen shows the household with nobody signed in. Choose what each one may show.</Text>
    {ahead && <Alert title="Pairing is optional for now">
      Every screen works without it until detailed access control is turned on. A screen paired before then keeps working on that day.
    </Alert>}
    {notice && <Alert role={notice.failed ? 'alert' : 'status'} color={notice.failed ? 'red' : 'green'}>{notice.text}</Alert>}
    {offer && !selected && <Alert role="status">Choose the screen that shows the code {offer.code}.</Alert>}
    {selected && <SectionCard><ScreenForm key={selected.id + selected.version + (offer?.code ?? '')} screen={selected} areas={areas} offer={offer} busy={busy}
      onCancel={() => { setEditing(null); dropOffer(); }}
      onSubmit={(name, body) => change(name, body, name === 'pair' ? `${selected.name} is paired.`
        : `${selected.name} is updated. The screen follows within a minute.`)} /></SectionCard>}
    <SectionCard>
      {!screens.length ? <EmptyState title="No screens yet" hint="Add a TV, tablet or computer under Devices first." />
        : <Table.ScrollContainer minWidth={560}><Table>
          <Table.Thead><Table.Tr><Table.Th>Screen</Table.Th><Table.Th>Status</Table.Th><Table.Th>May show</Table.Th><Table.Th /></Table.Tr></Table.Thead>
          <Table.Tbody>{screens.map(screen => <Table.Tr key={screen.id}>
            <Table.Td>{screen.name}</Table.Td>
            <Table.Td>{screen.paired
              ? <UnstyledButton aria-label={`How ${screen.name} is paired`} aria-haspopup="dialog" onClick={() => setInspecting(screen)}>
                <Badge variant="light" color="green" style={{ cursor: 'pointer' }}>Paired</Badge>
              </UnstyledButton>
              : <Badge variant="light" color="gray">Not paired</Badge>}</Table.Td>
            <Table.Td>{screen.paired ? areaText(screen.areas) : ''}</Table.Td>
            <Table.Td><Group gap="xs" justify="flex-end">
              <Button size="compact-sm" variant="light" disabled={busy} aria-label={`${screen.paired ? 'Change' : 'Pair'} ${screen.name}`}
                onClick={() => { setNotice(null); setEditing(screen.id); }}>{screen.paired ? 'Change' : 'Pair'}</Button>
              {screen.paired && <Button size="compact-sm" variant="subtle" color="red" disabled={busy} aria-label={`Remove ${screen.name}`}
                onClick={() => setRemoving(screen)}>Remove</Button>}
            </Group></Table.Td>
          </Table.Tr>)}</Table.Tbody>
        </Table></Table.ScrollContainer>}
    </SectionCard>
    <PairingDetails screen={inspecting} onClose={() => setInspecting(null)}
      onRemove={screen => { setInspecting(null); setRemoving(screen); }} />
    <ConfirmModal opened={Boolean(removing)} title={`Remove ${removing?.name}?`} confirmLabel="Remove" loading={busy}
      onClose={() => setRemoving(null)}
      onConfirm={() => change('revoke', { credentialId: removing.credentialId, expectedVersion: removing.version }, `${removing.name} is removed. It can be paired again.`)}>
      <Text>{ahead ? 'It keeps working for now. Once detailed access control is on, it shows nothing until it is paired again.'
        : 'It stops showing household information at once. You can pair it again later.'}</Text>
    </ConfirmModal>
  </Stack>;
}

function ScreensIndexListShape() {
  return <ListShape count={4} icon="avatar" detail trailing />;
}
