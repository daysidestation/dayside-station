import React, { useEffect, useState } from 'react';
import { ActionIcon, Button, Group, Indicator, Stack, Text, Title } from '@mantine/core';
import { IconDeviceTv, IconSend, IconX } from '@tabler/icons-react';
import { destinationsWith } from '../composition/shareDestinations.js';
import { onOutbox } from './outboxStore.js';

const apps = destinationsWith(() => null);

const when = at => new Date(at).toLocaleString(undefined, new Date(at).toDateString() === new Date().toDateString()
  ? { hour: 'numeric', minute: '2-digit' } : { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/** What is in the outbox, kept up to date while the popout is open. */
export function useOutbox(outbox) {
  const [items, setItems] = useState([]);
  useEffect(() => {
    let left = false;
    const read = () => outbox.list().then(list => { if (!left) setItems(list); }, () => {});
    read();
    const stop = onOutbox(read);
    return () => { left = true; stop(); };
  }, [outbox]);
  return items;
}

/** In the header, only while something is in it. */
export function OutboxButton({ count, open, onPress }) {
  if (!count) return null;
  const label = open ? 'Close the outbox' : `Outbox, ${count} not sent`;
  return <ActionIcon variant="subtle" color="gray" size={44} aria-label={label} title={label} aria-expanded={open} onClick={onPress}>
    {open ? <IconX size={20} stroke={1.75} /> : <Indicator label={count} size={16} offset={2} color="blue"><IconSend size={20} stroke={1.75} /></Indicator>}
  </ActionIcon>;
}

function status({ state, why, to, entry }) {
  if (state === 'refused') return why;
  if (state === 'ask') return `Not started on ${entry.name}. Play it now?`;
  if (state === 'signin') return 'Needs you to be signed in';
  return why ?? (to === 'screen' ? `Waiting to start on ${entry.name}` : 'Waiting for your station');
}

export function OutboxView({ items, outbox, onSettings }) {
  const [sending, setSending] = useState(null);
  const send = async id => { setSending(id); try { await outbox.sendNow(id); } finally { setSending(null); } };
  return <Stack gap="xs" component="section" aria-label="Outbox">
    <Title order={2} size="h3">Outbox</Title>
    {!items.length && <Text size="sm" role="status">Everything has been sent.</Text>}
    {items.some(({ state }) => state === 'signin') && <Group justify="space-between" wrap="nowrap">
      <Text size="sm">Pair this browser with your station to send these.</Text>
      <Button size="compact-sm" style={{ flexShrink: 0 }} onClick={onSettings}>Pair</Button>
    </Group>}
    {items.map(item => {
      const Icon = item.to === 'screen' ? IconDeviceTv : apps[item.to].icon;
      return <Group key={item.id} wrap="nowrap" gap="sm" className="share-page__recent-row">
        <Icon size={20} stroke={1.75} aria-hidden style={{ flexShrink: 0 }} />
        <div style={{ minWidth: 0, flex: 1 }}>
          <Text size="sm" c="dark.0" lineClamp={1}>{item.title}</Text>
          <Text size="xs" c="dimmed" lineClamp={2}>{`${when(item.at)} · ${status(item)}`}</Text>
        </div>
        {item.state !== 'signin' && <Button variant="subtle" size="compact-sm" style={{ flexShrink: 0 }} loading={sending === item.id} onClick={() => send(item.id)}>
          {item.state === 'ask' ? 'Play' : 'Send'}</Button>}
        <ActionIcon variant="subtle" color="gray" size={44} className="share-page__edge" aria-label={`Remove ${item.title}`} title="Remove" onClick={() => outbox.remove(item.id)}><IconX size={18} stroke={1.75} /></ActionIcon>
      </Group>;
    })}
  </Stack>;
}
