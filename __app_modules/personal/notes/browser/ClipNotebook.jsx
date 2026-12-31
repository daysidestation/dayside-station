import React from 'react';
import { ActionIcon, Group, Select } from '@mantine/core';
import { IconExternalLink, IconNotebook } from '@tabler/icons-react';
import { stationOrigin } from '@/lib/stationAddress.js';

/** The notebook a clip is saved in (clipNotebooks.js), and the way to the notes that are there already. */
export const ClipNotebook = ({ notebooks, disabled }) => <Group gap={4} wrap="nowrap" className="article-clip__notebook">
  <Select aria-label="Notebook" data={notebooks.options} value={notebooks.value}
    onChange={id => notebooks.choose(id ?? '')} allowDeselect={false} searchable={notebooks.options.length > 8} disabled={disabled} nothingFoundMessage="No such notebook"
    maxDropdownHeight={220} comboboxProps={{ position: 'bottom-end', width: 240 }} leftSection={<IconNotebook size={18} stroke={1.75} aria-hidden />} />
  <ActionIcon component="a" variant="subtle" color="gray" size={36} aria-label="Open Notes" title="Open Notes" href={stationOrigin() + '/notes'} target="_blank" rel="noopener">
    <IconExternalLink size={18} stroke={1.75} /></ActionIcon>
</Group>;
