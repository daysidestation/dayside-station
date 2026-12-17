import React from 'react';
import { ActionIcon, Badge, Group, Stack, Table, Text } from '@mantine/core';
import { IconLock, IconMinus, IconPlus, IconVolume, IconVolumeOff } from '@tabler/icons-react';
import { SectionCard } from '../../../lib/ui/cards.jsx';
import { phoneRows, useRemoteMix } from '../../../../../__capabilities/audio-mix/browser/public.js';
import { CHANNEL_LABELS } from '../../../../../shared/contracts/audio-mix/channels.mjs';

/**
 * A device's sound mix, from the admin device page (audio-mix §5h): every
 * channel the device declares, each with − / + and a mute, live on
 * `device-mix:<id>`. A press is a remote command to the device
 * (`PUT /device/:id/session/mix`), so the device shows its volume toast, as
 * for a phone. A device with no mix (404 NO_MIX) has no section. Content
 * trims stay in config: this moves channels only.
 */
export default function DeviceMixSection({ deviceId }) {
  const mix = useRemoteMix(deviceId);
  if (mix.status !== 'ready' || !mix.view) return null;
  const rows = phoneRows(mix.view);
  if (rows.length === 0) return null;
  const locks = mix.view.locks ?? mix.advertisement?.locks ?? [];
  const status = mix.refusal
    ? `${CHANNEL_LABELS[mix.refusal.channel] ?? 'Sound'}: ${mix.refusal.words}`
    : null;

  return (
    <div data-testid="device-mix">
      <SectionCard variant="form" title="Sound mix">
        <Stack gap="xs">
          <Text size="sm" c="dimmed">
            Changes go to the device now and show on its screen. Per-show and per-playlist trims are set in config.
          </Text>
          <Table verticalSpacing={4} withRowBorders={false}>
            <Table.Tbody>
              {rows.map((channel) => {
                const label = CHANNEL_LABELS[channel] ?? channel;
                const { level, muted } = mix.view.channels[channel];
                const locked = locks.includes(channel);
                const pending = Boolean(mix.pending?.[channel]);
                return (
                  <Table.Tr key={channel} data-testid={`device-mix-row-${channel}`} data-channel={channel}>
                    <Table.Td w={160}>
                      <Group gap={6} wrap="nowrap">
                        <Text fw={600}>{label}</Text>
                        {locked && <Badge size="xs" variant="light" color="gray" leftSection={<IconLock size={10} />}>Locked</Badge>}
                      </Group>
                    </Table.Td>
                    <Table.Td w={80}>
                      <Text data-testid="device-mix-level" ff="monospace" c={muted ? 'red' : pending ? 'dimmed' : undefined}>
                        {muted ? 'Muted' : level}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <Group gap={6} wrap="nowrap">
                        <ActionIcon variant="light" aria-label={`${label} down`} disabled={locked || (!muted && level <= 0)} onClick={() => mix.step(channel, -1)}>
                          <IconMinus size={16} />
                        </ActionIcon>
                        <ActionIcon variant="light" aria-label={`${label} up`} disabled={locked || (!muted && level >= 100)} onClick={() => mix.step(channel, 1)}>
                          <IconPlus size={16} />
                        </ActionIcon>
                        <ActionIcon
                          variant={muted ? 'filled' : 'light'}
                          color={muted ? 'red' : undefined}
                          aria-label={muted ? `Unmute ${label}` : `Mute ${label}`}
                          aria-pressed={muted}
                          disabled={locked}
                          onClick={() => mix.toggleMute(channel)}
                        >
                          {muted ? <IconVolumeOff size={16} /> : <IconVolume size={16} />}
                        </ActionIcon>
                      </Group>
                    </Table.Td>
                  </Table.Tr>
                );
              })}
            </Table.Tbody>
          </Table>
          <Text size="sm" c="red" data-testid="device-mix-status" role="status">{status}</Text>
        </Stack>
      </SectionCard>
    </div>
  );
}
