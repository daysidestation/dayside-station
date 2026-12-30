import React from 'react';
import { Select } from '@mantine/core';
import { IconNotebook } from '@tabler/icons-react';

/** The notebook a clip is saved in (clipNotebooks.js). */
export const ClipNotebook = ({ notebooks, disabled }) => <Select aria-label="Notebook" className="article-clip__notebook" data={notebooks.options} value={notebooks.value}
  onChange={id => notebooks.choose(id ?? '')} allowDeselect={false} searchable={notebooks.options.length > 8} disabled={disabled} nothingFoundMessage="No such notebook"
  maxDropdownHeight={220} comboboxProps={{ position: 'bottom-end', width: 240 }} leftSection={<IconNotebook size={18} stroke={1.75} aria-hidden />} />;
