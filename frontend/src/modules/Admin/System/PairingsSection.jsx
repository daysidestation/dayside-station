import React, { useEffect, useState } from 'react';
import { ActionIcon, Button, CopyButton, Menu, Text, Tooltip } from '@mantine/core';
import { IconCheck, IconCopy, IconDotsVertical, IconKey, IconPlugConnectedX } from '@tabler/icons-react';
import { ActionMenu } from '../../../lib/ui/ActionMenu.jsx';
import { ConfirmModal } from '../../../lib/ui/ConfirmModal.jsx';
import { DaysideAPI } from '../../../lib/api.mjs';
import { notifyFailure, notifySuccess } from '../shared/feedback.js';
import { BRIDGE_API } from './haBridgeModel.js';

const DATE = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

function seenText(pairing, now) {
  if (pairing.connected) return 'Connected now';
  if (!pairing.lastSeenAt) return 'Never connected';
  const minutes = Math.round((now - pairing.lastSeenAt) / 60_000);
  if (minutes < 1) return 'Seen just now';
  if (minutes < 60) return `Seen ${minutes} min ago`;
  if (minutes < 48 * 60) return `Seen ${Math.round(minutes / 60)} h ago`;
  return `Seen ${DATE.format(pairing.lastSeenAt)}`;
}

function countdown(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

/** The time now, updated once a minute: enough for "Seen N min ago". */
function useMinuteTick() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(tick);
  }, []);
  return now;
}

/** The code, until it expires. It lives only in this page's memory: shown once. */
function PairingCode({ code, expiresAt, onExpired }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, []);
  // The live region is on the page empty first and filled a tick later:
  // a screen reader announces a change to a region, not a region born full.
  const [announced, setAnnounced] = useState('');
  useEffect(() => {
    const fill = setTimeout(() => setAnnounced(code), 0);
    return () => clearTimeout(fill);
  }, [code]);
  const left = expiresAt - now;
  useEffect(() => {
    if (left <= 0) onExpired();
  }, [left, onExpired]);
  return (
    <div className="ha-bridge__code">
      {/* Only the code is announced, once; the countdown ticks outside the live region. */}
      <span className="ha-bridge__code-value" role="status">{announced}</span>
      <CopyButton value={code}>
        {({ copied, copy }) => (
          <Tooltip label={copied ? 'Copied' : 'Copy'}>
            <ActionIcon variant="subtle" color="gray" onClick={copy} aria-label="Copy pairing code">
              {copied ? <IconCheck size={16} /> : <IconCopy size={16} />}
            </ActionIcon>
          </Tooltip>
        )}
      </CopyButton>
      <div>
        <Text size="sm">Expires in {countdown(left)}</Text>
        <Text size="xs" c="dimmed">
          Enter it in Home Assistant&apos;s Dayside Station integration. It is shown once.
        </Text>
      </div>
    </div>
  );
}

function PairingRow({ pairing, now, onRevoke }) {
  const label = pairing.label || 'Home Assistant';
  const menuTrigger = (
    <ActionIcon variant="subtle" size="sm" color="gray" aria-label={`Actions for ${label}`}>
      <IconDotsVertical size={14} />
    </ActionIcon>
  );
  return (
    <div className="ha-bridge__row">
      <div className="col-icon">
        <span className={`ha-bridge__dot${pairing.connected ? ' ha-bridge__dot--on' : ''}`} aria-hidden="true" />
      </div>
      <div className="col-name">
        <Text size="sm" truncate>{label}</Text>
      </div>
      <div className="col-when">
        <Text size="xs" c="dimmed">{seenText(pairing, now)}</Text>
      </div>
      <div className="col-when">
        <Text size="xs" c="dimmed">Paired {DATE.format(pairing.createdAt)}</Text>
      </div>
      <div className="col-menu">
        <ActionMenu position="bottom-end" trigger={menuTrigger}>
          <Menu.Item color="red" leftSection={<IconPlugConnectedX size={14} />} onClick={() => onRevoke(pairing)}>
            Revoke
          </Menu.Item>
        </ActionMenu>
      </div>
    </div>
  );
}

function revokeMessage(pairing) {
  const label = pairing?.label || 'Home Assistant';
  return `${label} is disconnected and its token stops working. Pair it again with a new code.`;
}

/** Home Assistant instances paired with this household, and pairing another. */
export default function PairingsSection({ pairings, reload }) {
  const [code, setCode] = useState(null);
  const [creating, setCreating] = useState(false);
  const [revoking, setRevoking] = useState(null);
  const [busy, setBusy] = useState(false);
  const now = useMinuteTick();

  const createCode = async () => {
    setCreating(true);
    try {
      setCode(await DaysideAPI(`${BRIDGE_API}/pairings/code`, {}, 'POST'));
    } catch (error) {
      notifyFailure({ title: 'No pairing code', message: error?.body?.error || error.message });
    } finally {
      setCreating(false);
    }
  };

  const revoke = async () => {
    setBusy(true);
    try {
      await DaysideAPI(`${BRIDGE_API}/pairings/${encodeURIComponent(revoking.id)}`, {}, 'DELETE');
      notifySuccess({ title: 'Revoked', message: `${revoking.label || 'Home Assistant'} can no longer connect.` });
      reload?.();
    } catch (error) {
      notifyFailure({ title: 'Not revoked', message: error?.body?.error || error.message });
    } finally {
      setBusy(false);
      setRevoking(null);
    }
  };

  return (
    <section aria-label="Connections">
      <div className="ha-bridge__section-title">
        <Text size="sm" fw={600}>Connections</Text>
        <div className="ha-bridge__group-actions">
          <Button
            size="compact-xs"
            variant="light"
            leftSection={<IconKey size={14} />}
            loading={creating}
            onClick={createCode}
          >
            Create pairing code
          </Button>
        </div>
      </div>
      {code && (
        <div className="ha-bridge__code-slot">
          <PairingCode code={code.code} expiresAt={code.expiresAt} onExpired={() => setCode(null)} />
        </div>
      )}
      <div className="ha-bridge__table">
        {(pairings ?? []).map(pairing => (
          <PairingRow key={pairing.id} pairing={pairing} now={now} onRevoke={setRevoking} />
        ))}
        {!pairings?.length && (
          <Text size="sm" c="dimmed" p={8}>Not paired yet. Create a code and enter it in Home Assistant.</Text>
        )}
      </div>
      <ConfirmModal
        opened={Boolean(revoking)}
        onClose={() => setRevoking(null)}
        onConfirm={revoke}
        loading={busy}
        title="Revoke this Home Assistant?"
        message={revokeMessage(revoking)}
        confirmLabel="Revoke"
      />
    </section>
  );
}
