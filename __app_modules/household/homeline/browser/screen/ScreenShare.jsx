import { Skeleton } from '#frontend/lib/ui/Skeleton.jsx';
import { DataSlot } from '#frontend/lib/ui/DataSlot.jsx';
import { useLoadingRegion } from '#frontend/lib/ui/useLoadingRegion.js';
/** `/share/screen`: a small window that shows this computer's screen on a household screen for as long as it is open. */
import React, { useEffect, useRef, useState } from 'react';
import { Button, Stack, Text, Title } from '@mantine/core';
import { IconScreenShare } from '@tabler/icons-react';
import { AppThemeProvider } from '@/lib/ui';
import useDocumentTitle from '../../../../../frontend/src/hooks/useDocumentTitle.js';
import { useApiResource } from '../../../../../frontend/src/lib/hooks/useApiResource.js';
import { MEDIA_PACK, SplitPlay, deviceRowIcon, lastScreen, offeredScreen, rankScreens, rememberScreen } from '../../../../media/media-library/browser/screens.mjs';
import { deviceLabel } from '../call/deviceLabel.js';
import { CaptureHelp } from './CaptureHelp.jsx';
import { useScreenShare } from './useScreenShare.js';
import './ScreenShare.scss';

/** The Mac app films the screen itself and asks what to share, so what is said about Chrome does not hold there. */
const inMacApp = () => typeof window !== 'undefined' && !!window.daysideCapture;

const SHARE = [{ value: 'share', label: 'Share', Icon: IconScreenShare }];

function Preview({ stream }) {
  const video = useRef(null);
  useEffect(() => { if (video.current) video.current.srcObject = stream; }, [stream]);
  return <video ref={video} className="screen-share__preview" autoPlay muted playsInline aria-label="What you are sharing" />;
}

/** The name SharePage.jsx opens the window by. A tab, or the Mac app's window, keeps the size it has. */
const OWN_WINDOW = 'dayside-screen-share';
/** Room for the open list of a house's screens, which cannot reach outside the window. */
const LIST_FITS = 300;

/** Keeps this window as tall as what is in it: a few lines, then a picture as well. */
function useFittedWindow() {
  const content = useRef(null);
  useEffect(() => {
    if (window.name !== OWN_WINDOW || !content.current) return undefined;
    const fit = () => {
      const { top, height } = content.current.getBoundingClientRect();
      const more = Math.max(LIST_FITS, Math.ceil(top + height + content.current.parentElement.scrollTop) + 16) - window.innerHeight;
      const room = window.screen.availHeight - window.outerHeight;
      if (Math.abs(more) > 4) window.resizeBy(0, Math.min(more, room));
    };
    const watch = new ResizeObserver(fit);
    watch.observe(content.current);
    return () => watch.disconnect();
  }, []);
  return content;
}

export default function ScreenShare() {
  useDocumentTitle('Share your screen');
  const { data, error, reload } = useApiResource('api/v1/device');
  const share = useScreenShare();
  const content = useFittedWindow();
  const [chosen, setChosen] = useState(lastScreen);
  const devices = data?.devices?.filter(device => device.capabilities?.screen) ?? null;
  const screens = rankScreens(devices ?? []).map(device => ({ id: device.id, deviceId: device.id, name: deviceLabel(device), Icon: deviceRowIcon(device), device }));
  const to = offeredScreen(screens, chosen);
  const canCapture = !!navigator.mediaDevices?.getDisplayMedia;
  const sharing = share.phase === 'opening' || share.phase === 'live';
  const name = share.target && deviceLabel(share.target);
  const choose = id => { setChosen(id); rememberScreen(id); };
  const start = () => { choose(to.id); share.start(to.device); };
  const problem = !canCapture ? 'This browser cannot share its screen. Use Chrome on a computer.'
    : error && !data ? 'The list of screens did not load.' : devices?.length === 0 ? 'No household screen can show this yet.' : share.problem;

  const readTimer = useLoadingRegion('ScreenShare', 'screens', !canCapture || sharing ? 'cancelled' : devices ? (devices.length ? 'loaded' : 'empty') : error ? 'failed' : 'loading');
  return <AppThemeProvider pack={MEDIA_PACK} forceColorScheme="dark"><main className="screen-share">
    <Stack gap="md" ref={content}>
      <header className="screen-share__head"><img src="/icon.svg" width="28" height="28" alt="" /><Title order={1} size="h2">Share your screen</Title></header>
      <div className="screen-share__do">
        {canCapture && !sharing && !error && !devices && <DataSlot timing={readTimer} outcome="loading" name="screens" placeholder={ScreenShareShape} />}
        {sharing ? <Button color="red" radius="xl" onClick={share.stop}>Stop sharing</Button>
          : canCapture && to && <SplitPlay actions={SHARE} action="share" screens={screens} screen={to.id} onScreen={choose} busy={share.phase === 'choosing'} onPress={start} />}
        {error && !data && <Button radius="xl" onClick={reload}>Try again</Button>}
      </div>
      {problem && !sharing && <Text size="sm" role="alert">{problem}</Text>}
      <div className="screen-share__said">
        <Text size="sm" role="status">{share.phase === 'live' ? `Showing on ${name}` : sharing ? `Opening ${name}…` : share.ended && !share.problem ? `Stopped sharing to ${name}.` : ''}</Text>
        {(sharing || (canCapture && to)) && <Text size="sm" c="dimmed">{sharing
          ? `Keep this window open. ${share.sound ? 'Sound is included.' : inMacApp() ? 'There is no sound.' : 'There is no sound. To include it, share a tab and turn on its audio.'}`
          : `Next, pick ${inMacApp() ? 'a window or the whole screen.' : 'a tab, a window or the whole screen. For sound, pick a tab and turn on its audio.'} Protected video, such as Netflix, shows as black.`}</Text>}
      </div>
      {share.stream && <Preview stream={share.stream} />}
      {!sharing && canCapture && !inMacApp() && <CaptureHelp returned={share.returned} blocked={share.blocked} />}
    </Stack>
  </main></AppThemeProvider>;
}

function ScreenShareShape() {
  return <Skeleton height="2.5em" width="14em" radius="2em" />;
}
