import { useEffect, useState } from 'react';
import { DaysideAPI } from '../../../../frontend/src/lib/api.mjs';
import { wsService } from '../../../../frontend/src/services/WebSocketService.js';
import { SCREEN_PAIR_TOPIC } from '../../../../shared/contracts/media/topics.mjs';
import getLogger from '../../../../frontend/src/lib/logging/Logger.js';

/** A screen on its own: everything as it always was. */
export const ALONE = Object.freeze({ paired: false, tv: false, lead: true, other: null, companion: null });
const RETRY_MS = 60_000;

/**
 * The next state from an answer or a message. The station may not know yet who is in charge (`lead: null`, just
 * after it starts): the last word stands, and with none the screen acts as one on its own.
 */
export function readPair(was, answer) {
  if (!answer || typeof answer !== 'object' || answer.paired === false || typeof answer.other !== 'string' || !answer.other) return ALONE;
  return { paired: true, tv: typeof answer.tv === 'boolean' ? answer.tv : was.other === answer.other && was.tv, lead: typeof answer.lead === 'boolean' ? answer.lead : was.lead, other: answer.other,
    companion: answer.companion ?? (was.other === answer.other ? was.companion : null) };
}

/** Whether this screen shares a room with another and which of them is in charge. Alone until the station says otherwise. */
export function useScreenPair(deviceId) {
  const [pair, setPair] = useState(ALONE);
  useEffect(() => {
    setPair(ALONE);
    if (!deviceId) return undefined;
    const log = getLogger().child({ component: 'screen-companion', deviceId });
    let live = true;
    let timer = null;
    let told = 0; // messages heard
    let turn = 0;
    let connected = null;
    let now = ALONE;
    const put = (next, how) => {
      if (JSON.stringify(next) === JSON.stringify(now)) return;
      log.info('screen.pair', { how, tv: next.tv, lead: next.lead, other: next.other });
      now = next;
      setPair(next);
    };
    const ask = () => {
      clearTimeout(timer);
      const mine = ++turn;
      const heard = told;
      Promise.resolve(DaysideAPI(`api/v1/device/${encodeURIComponent(deviceId)}/pair`)).then(
        answer => {
          if (!live || mine !== turn) return;
          const next = readPair(now, answer);
          // A message that came while this was on its way is newer: only the household's config is taken from the answer.
          put(heard === told ? next : { ...now, companion: next.companion }, 'asked');
        },
        error => {
          if (!live || mine !== turn) return;
          log.warn('screen.pair.failed', { status: error?.status ?? null, error: String(error?.message ?? error) });
          if (heard === told) put(ALONE, 'failed');
          // No such address: a station from before pairs. It is asked again when the line comes back.
          if (error?.status !== 404) timer = setTimeout(ask, RETRY_MS);
        },
      );
    };
    ask();
    const topic = SCREEN_PAIR_TOPIC(deviceId);
    const offTopic = wsService.subscribe(topic, message => {
      if (message?.topic !== topic) return;
      told += 1;
      put(readPair(now, message.data ?? message.payload ?? message), 'told');
    });
    // Messages sent while the line was down are lost, so ask again when it is back.
    const offStatus = wsService.onStatusChange(status => {
      if (status.connected && connected === false) ask();
      if (connected !== null || status.connected) connected = Boolean(status.connected);
    });
    return () => { live = false; clearTimeout(timer); offTopic?.(); offStatus?.(); };
  }, [deviceId]);
  return pair;
}
