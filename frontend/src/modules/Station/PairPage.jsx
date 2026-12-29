import { isPublicDisplay } from './isPublicDisplay.js';
import { BootSurface } from '../../lib/ui/BootSurface.jsx';
import { useEffect, useState } from 'react';
import { Center, Stack, Text, Title } from '@mantine/core';
import { askToPair, isPairedScreen, openStationSession, pairingKey } from './stationSession.js';

const ASK_MS = 3000;

/** Where to go once paired. Only a page of this site. */
export function pageAfterPairing(search) {
  const next = new URLSearchParams(search).get('next');
  if (!next?.startsWith('/')) return null;
  const url = new URL(next, window.location.origin);
  return url.origin === window.location.origin ? url.pathname + url.search : null;
}

/** Shown on a screen being set up: a code for the owner to enter in Admin. */
export default function PairPage(props) {
  return isPublicDisplay() ? <BootSurface /> : <PairBrowser {...props} />;
}

function PairBrowser({ go = path => window.location.assign(path) }) {
  const [state, setState] = useState({});
  useEffect(() => {
    let stopped = false;
    let timer;
    let key = null;
    const finish = () => {
      if (stopped) return;
      setState({ paired: true });
      const next = pageAfterPairing(window.location.search);
      if (next) go(next);
    };
    // Opening this page on a working screen must not cost it its pairing.
    const works = async () => {
      if (!isPairedScreen()) return false;
      try { await openStationSession(); return true; } catch (error) {
        if (error.status === 401) return false;
        throw error;
      }
    };
    const ask = async () => {
      try {
        if (!key && await works()) return finish();
        if (stopped) return;
        key ??= await pairingKey();
        const answer = await askToPair(key);
        if (stopped) return;
        if (answer.paired) {
          await openStationSession();
          finish();
          return;
        }
        setState({ code: answer.code });
      } catch (error) {
        if (stopped) return;
        setState(error.status === 403 || !window.crypto?.subtle ? { wrongAddress: true } : { offline: true });
      }
      timer = setTimeout(ask, ASK_MS);
    };
    void ask();
    return () => { stopped = true; clearTimeout(timer); };
  }, [go]);

  const { code, paired, wrongAddress, offline } = state;
  return (
    <Center component="main" mih="100dvh" p="xl">
      <Stack gap="lg" align="center" maw={720} role="status">
        {paired ? <>
          <Title order={1} ta="center">This screen is paired</Title>
          <Text size="xl" ta="center">Open the page it should show.</Text>
        </> : code ? <>
          <Title order={1} ta="center">Pair this screen</Title>
          <Text size="xl" ta="center">On another device, open Admin, then Screens. Choose this screen and enter the code.</Text>
          <Text ff="monospace" fw={700} aria-label={'Code ' + [...code].join(' ')}
            style={{ fontSize: 'clamp(3rem, 13vw, 9rem)', letterSpacing: '0.06em', lineHeight: 1.1, whiteSpace: 'nowrap' }}>
            {code.slice(0, 4)}-{code.slice(4)}
          </Text>
        </> : wrongAddress ? <>
          <Title order={1} ta="center">This screen cannot pair at this address</Title>
          <Text size="xl" ta="center">Open the station at an address that starts with https, then add /pair.</Text>
        </> : <Text size="xl" ta="center">{offline ? 'Cannot reach the station. Trying again.' : 'Getting a code.'}</Text>}
      </Stack>
    </Center>
  );
}
