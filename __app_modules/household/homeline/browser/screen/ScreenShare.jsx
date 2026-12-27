/** `/share/screen`: a small window that shows this computer's screen on a household screen for as long as it is open. */
import React, { useEffect, useRef, useState } from 'react';
import { Alert, Button, Stack, Text, Title } from '@mantine/core';
import { AppThemeProvider } from '@/lib/ui';
import useDocumentTitle from '../../../../../frontend/src/hooks/useDocumentTitle.js';
import { useApiResource } from '../../../../../frontend/src/lib/hooks/useApiResource.js';
import { deviceLabel } from '../call/deviceLabel.js';
import { CaptureHelp } from './CaptureHelp.jsx';
import { screensInCharge } from './inCharge.mjs';
import { useScreenShare } from './useScreenShare.js';
import './ScreenShare.scss';

/** The Mac app films the screen itself and asks what to share, so what is said about Chrome does not hold there. */
const inMacApp = () => typeof window !== 'undefined' && !!window.daysideCapture;

function Preview({ stream }) {
  const video = useRef(null);
  useEffect(() => { if (video.current) video.current.srcObject = stream; }, [stream]);
  return <video ref={video} className="screen-share__preview" autoPlay muted playsInline aria-label="What you are sharing" />;
}

/** The screens to offer, null until known. Asked again when the person comes back to this window. */
function useScreens(devices) {
  const [screens, setScreens] = useState(null);
  useEffect(() => {
    if (!devices) return undefined;
    let turn = 0;
    const able = devices.filter(device => device.capabilities?.screen);
    const ask = async () => {
      const mine = ++turn;
      const found = await screensInCharge(able);
      if (mine === turn) setScreens(found);
    };
    void ask();
    window.addEventListener('focus', ask);
    return () => { turn = -1; window.removeEventListener('focus', ask); };
  }, [devices]);
  return screens;
}

export default function ScreenShare() {
  useDocumentTitle('Share your screen');
  const { data, error, refetch } = useApiResource('api/v1/device');
  const share = useScreenShare();
  const screens = useScreens(data?.devices);
  const canCapture = !!navigator.mediaDevices?.getDisplayMedia;
  const busy = share.phase === 'choosing' || share.phase === 'opening';
  const sharing = share.phase === 'opening' || share.phase === 'live';
  const name = share.target && deviceLabel(share.target);

  return <AppThemeProvider pack="home" forceColorScheme="dark"><main className="screen-share">
    <Stack gap="md">
      <header className="screen-share__head"><img src="/icon.svg" width="28" height="28" alt="" /><Title order={1} size="h3">Share your screen</Title></header>
      {sharing ? <>
        <Text role="status">{share.phase === 'live' ? `Showing on ${name}` : `Opening ${name}`}</Text>
        {share.stream && <Preview stream={share.stream} />}
        <Button color="red" onClick={share.stop}>Stop sharing</Button>
        <Text size="sm" c="dimmed">Keep this window open. {share.sound ? 'Sound is included.' : inMacApp() ? 'There is no sound.' : 'There is no sound. To include it, share a tab and turn on its audio.'}</Text>
      </> : <>
        {share.problem && <Alert color="red" role="alert">{share.problem}</Alert>}
        {!canCapture && <Text role="alert">This browser cannot share its screen. Use Chrome on a computer.</Text>}
        {error && !data && <Alert color="red" role="alert">The list of screens did not load. <Button variant="subtle" size="compact-sm" onClick={() => refetch()}>Try again</Button></Alert>}
        {canCapture && screens?.length > 0 && <>
          <Text>Which screen?</Text>
          <div className="screen-share__screens">
            {screens.map(device => <Button key={device.id} variant="default" disabled={busy} onClick={() => share.start(device, data.devices)}>{deviceLabel(device)}</Button>)}
          </div>
          <Text size="sm" c="dimmed">{inMacApp() ? 'You then pick what to share.' : 'Chrome then asks what to share. Click a picture there, then Share.'} Protected video, such as Netflix, shows as black.</Text>
          {!inMacApp() && <CaptureHelp returned={share.returned} blocked={share.blocked} />}
        </>}
        {canCapture && screens?.length === 0 && <Text>No household screen can show this yet.</Text>}
        {canCapture && !screens && !error && <Text c="dimmed">Loading your screens…</Text>}
      </>}
    </Stack>
  </main></AppThemeProvider>;
}
