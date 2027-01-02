import React from 'react';
import { ActionIcon, Group, Select } from '@mantine/core';
import { IconExternalLink, IconNotebook } from '@tabler/icons-react';
import { DataSlot } from '@/lib/ui/DataSlot.jsx';
import { SkeletonText } from '@/lib/ui/Skeleton.jsx';
import { useLoadingRegion } from '@/lib/ui/useLoadingRegion.js';
import { stationOrigin } from '@/lib/stationAddress.js';

/** The notebook a clip is saved in (clipNotebooks.js), and the way to the notes that are there already. */
function NotebookShape() {
  return <SkeletonText width="75%" />;
}

export function ClipNotebook({ notebooks, disabled }) {
  const { known, state, retry } = notebooks;
  const timing = useLoadingRegion('ClipNotebook', 'options', known && state === 'loading' ? null : state);
  useLoadingRegion('ClipNotebook', 'options', known || state !== 'loading' ? state : null, 'refresh');
  return <Group gap={4} wrap="nowrap" className="article-clip__notebook">
    <Select aria-label="Notebook" data={notebooks.options} value={notebooks.value}
      onChange={id => notebooks.choose(id ?? '')} allowDeselect={false} searchable={notebooks.options.length > 8} disabled={disabled || !known} nothingFoundMessage="No such notebook"
      maxDropdownHeight={220} comboboxProps={{ position: 'bottom-end', width: 240 }} leftSection={<IconNotebook size={18} stroke={1.75} aria-hidden />} />
    {!known && state === 'loading' && <DataSlot componentId="ClipNotebook" regionId="options" timing={timing}
      className="article-clip__options" outcome="loading" placeholder={NotebookShape} name="notebooks" />}
    {state === 'failed' && <span role="alert" className="article-clip__retry">
      <ActionIcon variant="light" aria-label="Retry notebooks" title="Couldn’t load notebooks. Retry" onClick={retry}>↻</ActionIcon>
    </span>}
    <ActionIcon component="a" variant="subtle" color="gray" size={36} aria-label="Open Notes" title="Open Notes" href={stationOrigin() + '/notes'} target="_blank" rel="noopener">
      <IconExternalLink size={18} stroke={1.75} /></ActionIcon>
  </Group>;
}
