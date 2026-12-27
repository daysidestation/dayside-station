/**
 * What to do when Chrome's window has nothing to pick. No page can see into that window, or be seen behind
 * it, so this waits beside the screens and opens when the person comes back without having picked.
 */
import React, { useEffect, useState } from 'react';
import { Anchor, Text } from '@mantine/core';

const MAC_SETTING = 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture';
const onMac = () => /mac/i.test(navigator.userAgentData?.platform ?? navigator.platform ?? '');

/** `returned` counts the times Chrome's window closed with nothing picked; `blocked`: the computer itself refused. */
export function CaptureHelp({ returned, blocked }) {
  const [open, setOpen] = useState(false);
  useEffect(() => { if (returned) setOpen(true); }, [returned]);
  const mac = onMac();
  return <details className="screen-share__help" open={open} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Nothing to pick, or Share is grey?</summary>
    <Text size="sm" mt="xs">If Chrome’s window was empty, this computer is giving it no pictures. <b>Chrome Tab</b>, at the top of that window, still works.</Text>
    <ol>
      {!blocked && <li>Wait ten seconds. A busy computer is slow to show them.</li>}
      {mac && <li>Let Chrome record the screen: <Anchor inherit underline="always" href={MAC_SETTING}>open the Mac’s setting</Anchor>, turn on <b>Google Chrome</b>, then do the next step.
        <Text size="xs" c="dimmed">System Settings, Privacy &amp; Security, Screen &amp; System Audio Recording</Text></li>}
      <li>Quit every copy of Chrome, then open it again.{mac && ' Two copies running at once block each other.'}</li>
      <li>Still nothing? {mac ? 'Restart the Mac. A hidden copy of Chrome may be running.' : 'Restart the computer.'}</li>
    </ol>
  </details>;
}
