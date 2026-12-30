import React, { useMemo } from 'react';
import { Text, Title } from '@mantine/core';
import { isReadFormat } from '@shared-contracts/media/reading.mjs';
import FilmPicture from '../../shell/FilmPicture.jsx';
import PageRemote from '../../shell/PageRemote.jsx';
import { ReadingControls } from '../../shell/ReadingControls.jsx';
import { SeekBar } from '../../shell/SeekBar.jsx';
import { TransportBar } from '../../shell/TransportBar.jsx';
import { hasPages } from '../../shell/useScreenPages.js';

/**
 * The Media app's own controls for one screen, for the kind of thing it shows: pages and photos are turned, moved
 * around in and zoomed; film and sound are played, sought and turned up.
 * A film on a screen that can show a part of it gets a frame on its `cover` to zoom and move with.
 * `heading` names what is on, with `where` in it. The page remote names it itself and has its own place for `where`.
 */
export default function ScreenRemote({ deviceId, name, item, title, stale, named, heading, where, cover }) {
  const target = useMemo(() => ({ deviceId }), [deviceId]);
  const availability = useMemo(() => stale ? { available: false, reason: `${name} has not answered for a while` } : { available: true }, [stale, name]);
  const plain = <>
    {heading && <FilmPicture deviceId={deviceId} name={name} cover={cover} stale={stale} otherwise={heading}>
      <Title order={2} size="h4" lineClamp={2}>{title}</Title>
      {where}
    </FilmPicture>}
    <section className="share-page__remote" aria-label={`Remote for ${name}`}>
      {named && <Text fw={600}>On {name}</Text>}
      {isReadFormat(item.format) ? <ReadingControls deviceId={deviceId} /> : <>
        <SeekBar target={target} availability={availability} />
        <TransportBar target={target} availability={availability} seekReason={false} compact />
      </>}
    </section>
  </>;
  if (!hasPages(item)) return plain;
  return <PageRemote deviceId={deviceId} name={name} title={title} stale={stale} otherwise={plain}>{where}</PageRemote>;
}
