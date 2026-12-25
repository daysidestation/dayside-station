import React from 'react';
import { ActionIcon, CopyButton, Tooltip } from '@mantine/core';
import { IconCheck, IconLink } from '@tabler/icons-react';

/** The address of this page with one scene or moment chosen. Opening it starts nothing. */
export function CopyLink({ kind, id, name }) {
  return (
    <CopyButton value={`${window.location.origin}/admin/director?${new URLSearchParams({ [kind]: id })}`} timeout={2000}>
      {({ copied, copy }) => (
        <Tooltip label={copied ? 'Copied' : 'Copy link'}>
          <ActionIcon variant="subtle" color="gray" size={44} onClick={copy} aria-label={copied ? `Link copied: “${name}”` : `Copy the link to “${name}”`}>
            {copied ? <IconCheck size={18} aria-hidden="true" /> : <IconLink size={18} aria-hidden="true" />}
          </ActionIcon>
        </Tooltip>
      )}
    </CopyButton>
  );
}
