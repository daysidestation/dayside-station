import { useEffect, useState } from 'react';
import { DaysideAPI } from '../../../../frontend/src/lib/api.mjs';
import { wsService } from '../../../../frontend/src/services/WebSocketService.js';
import { DEVICE_SCREENS_TOPIC } from '../../../../shared/contracts/media/topics.mjs';
import getLogger from '../../../../frontend/src/lib/logging/Logger.js';

export const ALONE = Object.freeze({ paired: false, tv: false, lead: true, other: null, companion: null });
// Keep unrelated screen features available while piano waits for a definitive answer.
export const WAITING = Object.freeze({ paired: null, tv: false, lead: true, other: null, companion: null, ready: false });

/** This page's place among the screens of its device. The first screen is the TV, the main one is in charge. */
export function readScreens(was, answer, page) {
  const screens = Array.isArray(answer?.screens) ? answer.screens : null;
  if (screens?.length === 0) return ALONE;
  const mine = screens?.find(screen => screen.page === page);
  const other = screens?.find(screen => screen.page !== page);
  if (!mine || !other || !answer.epoch || !Number.isInteger(answer.revision)) return WAITING;
  return { paired: true, tv: mine === screens[0], lead: mine.role ? mine.role === 'main' : was.lead, other: other.page,
    companion: answer.companion ?? null, epoch: answer.epoch, revision: answer.revision,
    ready: answer.ready === true && Boolean(mine.role) };
}

export function useScreenPair(deviceId) {
  const [state, setState] = useState(null);
  useEffect(() => {
    if (!deviceId) { setState(null); return undefined; }
    const log = getLogger().child({ component: 'screen-companion', deviceId });
    let live = true;
    let timer;
    let told = 0;
    let turn = 0;
    let connected = null;
    let revalidating = false;
    let now = WAITING;
    let latest = WAITING;
    const retired = new Set();
    const put = (next, how) => {
      if (next.epoch) {
        if (retired.has(next.epoch)) return;
        if (latest.epoch && latest.epoch !== next.epoch) retired.add(latest.epoch);
        latest = next;
      }
      // Pair polling and broadcasts still serve other screen features while
      // MIDI is offline. Only a fresh HTTP answer after reconnect can rearm.
      if (how === 'asked' && connected && next.ready) revalidating = false;
      if (next.paired && revalidating) next = { ...next, ready: false };
      if (JSON.stringify(next) === JSON.stringify(now)) return;
      log.info('screen.pair', { how, tv: next.tv, lead: next.lead, other: next.other, epoch: next.epoch, revision: next.revision });
      now = next;
      setState({ deviceId, pair: next });
    };
    const older = next => next.epoch && next.epoch === latest.epoch && next.revision < latest.revision;
    const ask = async () => {
      clearTimeout(timer);
      const mine = ++turn;
      const heard = told;
      try {
        const answer = await DaysideAPI('api/v1/device/' + encodeURIComponent(deviceId) + '/screens');
        if (!live || mine !== turn) return;
        const next = readScreens(now, answer, deviceId);
        // Overtaken by a message that came while it was on its way.
        if (!older(next) && (heard === told || next.epoch === latest.epoch)) put(next, 'asked');
      } catch (error) {
        if (!live || mine !== turn) return;
        log.warn('screen.pair.failed', { status: error?.status ?? null, error: String(error?.message ?? error) });
      }
      // Recover a missed election even when the socket never reconnects.
      if (now !== ALONE) timer = setTimeout(ask, !now.ready || connected === false ? 2000 : 15000);
    };
    ask();
    const topic = DEVICE_SCREENS_TOPIC(deviceId);
    const offTopic = wsService.subscribe(topic, message => {
      if (!live || message?.topic !== topic) return;
      const next = readScreens(now, message.data ?? message.payload ?? message, deviceId);
      if (!next.paired || older(next) || retired.has(next.epoch)) return;
      ++told;
      if (latest.epoch && latest.epoch !== next.epoch) {
        put(WAITING, 'epoch');
        ask();
      } else put(next, 'told');
    });
    const offStatus = wsService.onStatusChange(status => {
      const was = connected;
      connected = Boolean(status.connected);
      if (!connected) {
        revalidating = true;
        if (now.paired) put(now, 'disconnect');
      } else if (was === false) ask();
    });
    return () => { live = false; clearTimeout(timer); offTopic?.(); offStatus?.(); };
  }, [deviceId]);
  return !deviceId ? ALONE : state?.deviceId === deviceId ? state.pair : WAITING;
}
