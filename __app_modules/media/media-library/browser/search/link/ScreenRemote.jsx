import React, { useMemo } from 'react';
import { Text } from '@mantine/core';
import { SeekBar } from '../../shell/SeekBar.jsx';
import { TransportBar } from '../../shell/TransportBar.jsx';

/** Play, pause, seek, volume and stop for one screen: the Media app's own controls. */
export default function ScreenRemote({ deviceId, name, stale, named }) {
  const target = useMemo(() => ({ deviceId }), [deviceId]);
  const availability = useMemo(() => stale ? { available: false, reason: `${name} has not answered for a while` } : { available: true }, [stale, name]);
  return <section className="share-page__remote" aria-label={`Remote for ${name}`}>
    {named && <Text fw={600}>On {name}</Text>}
    <SeekBar target={target} availability={availability} />
    <TransportBar target={target} availability={availability} seekReason={false} compact />
  </section>;
}
