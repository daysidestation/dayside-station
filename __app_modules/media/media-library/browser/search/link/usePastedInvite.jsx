import React, { useState } from 'react';
import { Button, Stack, Text } from '@mantine/core';
import { findLink, useScreenSender } from './screenSender.js';
import { SendToScreen } from './SendToScreen.jsx';
import mediaLink from './mediaLink.js';

function InviteResult({ url }) {
  return <SendToScreen url={url} sender={useScreenSender(url)} />;
}

// Consume the raw paste before a single-line input removes line boundaries.
// Capture changes too (autofill, drop, edits) before the picker sees them.
// Links the search itself lists as a result are left to it (useLinkResult).
export function usePastedInvite(resetSearch) {
  const [invite, setInvite] = useState(null);
  function intercept(event, text) {
    if (event.target.tagName !== 'INPUT') return;
    const found = findLink({ text: text ?? '' });
    if (!found || found.kind === mediaLink) return;
    event.preventDefault();
    event.stopPropagation();
    resetSearch();
    setInvite(found);
  }
  const handlers = {
    onPasteCapture: event => intercept(event, event.clipboardData?.getData('text/plain')),
    onChangeCapture: event => intercept(event, event.target.value),
  };
  const result = invite && (
    <div style={{ minHeight: 0, maxHeight: '75dvh', overflowY: 'auto' }}>
      <Stack gap="xs" p="sm">
        {invite.url ? <InviteResult key={invite.url} url={invite.url} /> : <Text role="alert">{invite.problem}</Text>}
        <Button variant="subtle" onClick={() => setInvite(null)}>Clear invitation</Button>
      </Stack>
    </div>
  );
  return { handlers, result };
}
