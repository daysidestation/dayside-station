/**
 * Economy Admin: what is waiting on a grown-up. Approvals (finished chores,
 * gifts and cash-outs over the limit), unpaid certificates (hand over the cash, then mark it
 * paid), recording cash a child handed in, family time on a device, and the
 * household switch that pauses spending. The admin session is the proof.
 */
import { ListShape } from '#frontend/lib/ui/LoadingLayouts.jsx';
import { useEffect, useState } from 'react';
import { Alert, Autocomplete, Badge, Button, Grid, Group, Modal, NumberInput, Select, SimpleGrid, Stack, Switch, Table, Text, TextInput, Title } from '@mantine/core';
import { LoadingState, ErrorState } from '@/lib/ui/states.jsx';
import { SectionCard } from '@/lib/ui/cards.jsx';
import { economyAdminApi } from '../economyAdminApi.js';
import { Amount, PersonBadge, formatDay, formatUsd, journalNotLive, formatWhen, notifyFail, notifyOk, rosterKids, useLoad, usePageLogger } from '../components.jsx';

/** What a grown-up is asked to say yes to. */
function ApprovalWhat({ a, names }) {
  if (a.kind === 'result') return <>
    <Text size="sm">{a.title} · {a.score} {a.unit}</Text>
    {a.state === 'disputed' && <Text size="sm" c="orange">Disputed by {names[a.reviewer] || a.reviewer}</Text>}
  </>;
  if (a.kind === 'transfer') return <Text size="sm">Gift of <Amount currency={a.currency} n={a.amount} /> to {names[a.to] || a.to}{a.note ? ` · ${a.note}` : ''}</Text>;
  if (a.kind !== 'chore') return <Text size="sm">Cash out {formatUsd(a.usd)}</Text>;
  return (
    <>
      <Group gap={8}><Text size="sm">{a.title}</Text><Amount currency={a.currency} n={a.amount} /></Group>
      <Text size="xs" c="dimmed">Chore for {formatDay(a.day)}</Text>
      {a.mode === 'dry-run' && <Text size="xs" c="yellow">Dry run: approving pays nothing.</Text>}
      {a.mode === 'off' && <Text size="xs" c="yellow">Earning is off: turn it on to approve.</Text>}
    </>
  );
}

function ApprovalRow({ a, names, onDecided, logger }) {
  const [busy, setBusy] = useState(null);
  const [note, setNote] = useState('');
  const [confirming, setConfirming] = useState(false);
  const affected = a.kind === 'result' && a.state === 'disputed' && a.participants?.length === 2
    ? a.participants.map(id => names[id] || id).join(' and ') : null;
  const deadlock = async () => {
    setBusy('deadlock');
    const r = await economyAdminApi.waiting.deadlock(a.id, a.participants, note.trim() || null);
    setBusy(null);
    setConfirming(false);
    if (r.ok) notifyOk('Deadlock confirmed');
    else notifyFail('Deadlock not confirmed', r);
    onDecided();
  };
  const chore = a.kind === 'chore';
  const decide = async (approve) => {
    setBusy(approve ? 'approve' : 'decline');
    logger.info('economy.admin.waiting.decide', { id: a.id, kind: a.kind, approve, note: !!note.trim() });
    const r = await economyAdminApi.waiting.decide(a.id, approve, note.trim() || null);
    setBusy(null);
    if (!r.ok) {
      notifyFail(approve ? 'Not approved' : `Not ${chore ? 'sent back' : 'declined'}`, r);
      // Somebody else decided it first: show what is waiting now.
      if (r.code === 'NO_APPROVAL' || r.code === 'ALREADY_PAID' || r.code === 'STALE_PREVIEW') onDecided();
      return;
    }
    notifyOk(approve ? 'Approved' : chore ? 'Sent back' : 'Declined');
    onDecided();
  };
  const who = a.from || a.person;
  return (
    <Grid align="center" gutter="xs" role="listitem">
      <Grid.Col span={{ base: 12, sm: 2 }}><PersonBadge id={who} name={names[who]} size={22} /></Grid.Col>
      <Grid.Col span={{ base: 12, sm: 3 }}><ApprovalWhat a={a} names={names} /></Grid.Col>
      <Grid.Col span={{ base: 12, sm: 2 }}><Text size="xs" c="dimmed">{a.kind === 'result' ? 'Week of ' + formatDay(a.week) : 'Asked ' + formatWhen(a.createdAt)}</Text></Grid.Col>
      <Grid.Col span={{ base: 12, sm: 5 }}>
        <Group gap="xs" justify="flex-end">
          <TextInput size="xs" flex="1 1 140px" placeholder="Note (optional)" aria-label={`Note for ${names[who] || who}`} value={note} onChange={(e) => setNote(e.currentTarget.value)} />
          <Group gap="xs" wrap="nowrap">
            <Button size="xs" loading={busy === 'approve'} disabled={!!busy} onClick={() => decide(true)}>Approve</Button>
            <Button size="xs" variant="default" loading={busy === 'decline'} disabled={!!busy} onClick={() => decide(false)}>{chore ? 'Send back' : 'Decline'}</Button>
          </Group>
          {affected && <Button size="xs" variant="light" color="red" disabled={!!busy}
            onClick={() => setConfirming(true)}>Declare deadlock</Button>}
        </Group>
        {affected && confirming && <Modal opened title="Declare deadlock?" onClose={() => { if (!busy) setConfirming(false); }}>
          <Stack>
            <Text>Disqualify {affected} from {a.title} for the week of {formatDay(a.week)}?
              This includes any replacement scores.</Text>
            <Group>
              <Button color="red" loading={busy === 'deadlock'} onClick={deadlock}>Disqualify both</Button>
              <Button variant="default" disabled={!!busy} onClick={() => setConfirming(false)}>Cancel</Button>
            </Group>
          </Stack>
        </Modal>}
      </Grid.Col>
    </Grid>
  );
}

function PayOutModal({ cert, names, onClose, onPaid, logger }) {
  const [busy, setBusy] = useState(false);
  if (!cert) return null;
  const name = names[cert.owner] || cert.owner;
  const confirm = async () => {
    setBusy(true);
    logger.info('economy.admin.waiting.redeem', { id: cert.id, person: cert.owner, usd: cert.amount?.usd });
    const r = await economyAdminApi.waiting.redeem(`dsx:certificate:${cert.id}`);
    setBusy(false);
    if (!r.ok) { notifyFail('Not marked paid', r); return; }
    notifyOk('Certificate paid out', `${name}, ${formatUsd(cert.amount?.usd)}.`);
    onPaid();
  };
  return (
    <Modal opened onClose={onClose} title="Pay out a certificate">
      <Stack gap="sm">
        <Text>Hand {name} {formatUsd(cert.amount?.usd)}, then confirm.</Text>
        <Group>
          <Button onClick={confirm} loading={busy}>I handed it over</Button>
          <Button variant="default" onClick={onClose}>Cancel</Button>
        </Group>
      </Stack>
    </Modal>
  );
}

export default function EconomyWaiting() {
  const logger = usePageLogger('waiting');
  const { loading, value: o, error, reload } = useLoad(() => economyAdminApi.overview());
  const [paying, setPaying] = useState(null);
  const [cashKid, setCashKid] = useState(null);
  const [cashUsd, setCashUsd] = useState('');
  const [cashNotice, setCashNotice] = useState(null);
  const [device, setDevice] = useState('');
  const [busy, setBusy] = useState(null);

  useEffect(() => { logger.info('economy.admin.waiting.mounted', {}); }, [logger]);

  if (loading && !o) return <LoadingState componentId="EconomyWaiting" regionId="list"
    placeholder={EconomyWaitingListShape} label="what is waiting" />;
  if (error) return <ErrorState label="What is waiting" error={error} onRetry={reload} />;

  const kids = rosterKids(o);
  const names = Object.fromEntries(kids.map((k) => [k.person, k.name]));
  const kidOptions = kids.map((k) => ({ value: k.person, label: k.name || k.person }));
  const devices = [...new Set((o.openGrants || []).map((g) => g.device).filter(Boolean))];
  const paused = !!o.switches?.spending_paused;

  const cashIn = async () => {
    setBusy('cash'); setCashNotice(null);
    logger.info('economy.admin.waiting.cash-in', { person: cashKid, usd: Number(cashUsd) });
    const r = await economyAdminApi.waiting.cashIn(cashKid, Number(cashUsd));
    setBusy(null);
    if (!r.ok) { notifyFail('Cash not recorded', r); return; }
    setCashNotice(`${names[cashKid] || cashKid} must touch the reader at the garage to take the coins.`);
    setCashUsd('');
  };

  const familyTime = async () => {
    setBusy('family');
    logger.info('economy.admin.waiting.family-time', { device: device.trim() });
    const r = await economyAdminApi.waiting.familyTime(device.trim());
    setBusy(null);
    if (!r.ok) { notifyFail('Family time not started', r); return; }
    notifyOk('Family time started', `Unlimited game time on ${device.trim()}.`);
    setDevice('');
    reload();
  };

  const toggle = async (next) => {
    setBusy('switch');
    logger.info('economy.admin.waiting.switches', { spending_paused: next });
    const r = await economyAdminApi.waiting.switches({ spending_paused: next });
    setBusy(null);
    if (!r.ok) { notifyFail('Switch not changed', r); return; }
    notifyOk(next ? 'Spending paused' : 'Spending resumed');
    reload();
  };

  return (
    <Stack gap="md" className="economy-admin economy-admin-waiting">
      <Title order={2}>Waiting on a grown-up</Title>

      <SectionCard title="Approvals">
        {(o.approvals || []).length === 0 ? <Text size="sm">Nothing to approve.</Text> : (
          <Stack gap="lg" role="list" aria-label="Approvals">
            {o.approvals.map((a) => <ApprovalRow key={a.id} a={a} names={names} onDecided={reload} logger={logger} />)}
          </Stack>
        )}
      </SectionCard>

      <SectionCard title="Unpaid certificates">
        {(o.openCertificates || []).length === 0 ? <Text size="sm">No certificates to pay out.</Text> : (
          <Table aria-label="Unpaid certificates">
            <Table.Thead><Table.Tr><Table.Th>Who</Table.Th><Table.Th>Cash</Table.Th><Table.Th>Coins</Table.Th><Table.Th>Expires</Table.Th><Table.Th /></Table.Tr></Table.Thead>
            <Table.Tbody>
              {o.openCertificates.map((c) => (
                <Table.Tr key={c.id}>
                  <Table.Td><PersonBadge id={c.owner} name={names[c.owner]} size={22} /></Table.Td>
                  <Table.Td>{formatUsd(c.amount?.usd)}</Table.Td>
                  <Table.Td><Amount currency={c.amount?.currency || 'gold'} n={c.amount?.coins} /></Table.Td>
                  <Table.Td>{formatWhen(c.expiresAt)}</Table.Td>
                  <Table.Td align="right"><Button size="xs" onClick={() => setPaying(c)}>Paid out</Button></Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        )}
      </SectionCard>

      <SimpleGrid cols={{ base: 1, sm: 2 }}>
        <SectionCard title="Record cash">
          <Stack gap="sm">
            <Select label="Child" data={kidOptions} value={cashKid} onChange={setCashKid} searchable />
            <NumberInput label="Dollars" min={0} decimalScale={2} prefix="$" value={cashUsd} onChange={setCashUsd} />
            <Group><Button onClick={cashIn} loading={busy === 'cash'} disabled={journalNotLive(o?.ledgerStore) || !cashKid || !(Number(cashUsd) > 0)}
              title={journalNotLive(o?.ledgerStore) ? 'Cash-in waits for the ledger switch' : undefined}>Record cash</Button></Group>
            {cashNotice && <Alert color="blue">{cashNotice}</Alert>}
          </Stack>
        </SectionCard>

        <SectionCard title="Family time">
          <Stack gap="sm">
            <Autocomplete label="Device" data={devices} value={device} onChange={setDevice} placeholder="device id" />
            <Group><Button onClick={familyTime} loading={busy === 'family'} disabled={!device.trim()}>Start family time</Button></Group>
          </Stack>
        </SectionCard>
      </SimpleGrid>

      <SectionCard title="Switches">
        <Group>
          <Switch label="Spending paused" checked={paused} disabled={busy === 'switch'} onChange={(e) => toggle(e.currentTarget.checked)} />
          {o.switches?._by && <Badge variant="light">last changed by {o.switches._by} {formatWhen(o.switches._at)}</Badge>}
        </Group>
      </SectionCard>

      <PayOutModal cert={paying} names={names} logger={logger} onClose={() => setPaying(null)} onPaid={() => { setPaying(null); reload(); }} />
    </Stack>
  );
}

function EconomyWaitingListShape() {
  return <ListShape count={3} detail trailing className="economy-admin economy-admin-waiting" />;
}
