import React, { useMemo } from 'react';
import { Text } from '@mantine/core';
import { isReadFormat } from '@shared-contracts/media/reading.mjs';
import PageRemote from '../../shell/PageRemote.jsx';
import { ReadingControls } from '../../shell/ReadingControls.jsx';
import { SeekBar } from '../../shell/SeekBar.jsx';
import { TransportBar } from '../../shell/TransportBar.jsx';
import { hasPages } from '../../shell/useScreenPages.js';

/**
 * The Media app's own controls for one screen, for the kind of thing it shows: pages and photos are turned, moved
 * around in and zoomed; film and sound are played, sought and turned up.
 * `heading` names what is on, and `more` follows the controls. The page remote has a place of its own for both.
 */
export default function ScreenRemote({ deviceId, name, item, title, stale, named, heading, more }) {
  const target = useMemo(() => ({ deviceId }), [deviceId]);
  const availability = useMemo(() => stale ? { available: false, reason: `${name} has not answered for a while` } : { available: true }, [stale, name]);
  const plain = <>
    {heading}
    <section className="share-page__remote" aria-label={`Remote for ${name}`}>
      {named && <Text fw={600}>On {name}</Text>}
      {isReadFormat(item.format) ? <ReadingControls deviceId={deviceId} /> : <>
        <SeekBar target={target} availability={availability} />
        <TransportBar target={target} availability={availability} seekReason={false} compact />
      </>}
    </section>
    {more}
  </>;
  if (!hasPages(item)) return plain;
  return <PageRemote deviceId={deviceId} name={name} title={title} stale={stale} otherwise={plain}>{more}</PageRemote>;
}
