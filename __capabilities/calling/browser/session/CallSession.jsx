import { createContext, useCallback, useContext, useMemo, useState } from 'react';
import getLogger from '../../../../frontend/src/lib/logging/Logger.js';
import { Capture, NOT_CAPTURING, useMicOn } from './Capture.jsx';
import { useScreenCapture } from './useScreenCapture.jsx';
import { useCaller } from './useCaller.js';
import { useCallEntry } from './useCallEntry.js';
import { useDirectMedia } from './useDirectMedia.js';
import { useCallMessages } from './useCallMessages.js';
import { StageHost } from '../stage/StageHost.jsx';
import { SpeechSource } from './useSpeaking.js';

export const Call = createContext(null);
export const Report = createContext(null);

export function useCall() { return useContext(Call); }
export function useCallReport() { return useContext(Report); }

function SessionContexts({ call: media, providers, onStageMove, children }) {
  const { session, end, pcRef } = media;
  const { linked, stage, change, report, sendReport, setLevel, listenLevel } = useCallMessages({ session, end });
  const status = useMemo(() => ({ report, sendReport, setLevel, listenLevel }), [report, sendReport, setLevel, listenLevel]);
  const call = { ...media, reconnecting: media.reconnecting || Boolean(session && !linked) };
  return <Call.Provider value={call}>
    <Report.Provider value={status}>
      <SpeechSource.Provider value={session ? pcRef : null}>
        <StageHost providers={providers} end={end} stage={stage} change={change} onStageMove={onStageMove}>
          {children}
        </StageHost>
      </SpeechSource.Provider>
    </Report.Provider>
  </Call.Provider>;
}

function Caller({ providers, onStageMove, children, ...options }) {
  const caller = useCaller(options);
  const { finish } = caller;
  const leave = useCallback((reason = 'left') => finish(reason), [finish]);
  return <SessionContexts providers={providers} onStageMove={onStageMove} call={{ ...caller, end: 'caller', leave }}>{children}</SessionContexts>;
}

function Called({ providers, onStageMove, children, channels, onMessage, useCapture = useScreenCapture, settingsOf, ...options }) {
  const { onEnd, bindHangUp, ...entry } = useCallEntry(options);
  const { answered, session } = entry;
  const logger = useMemo(() => getLogger().child({ component: 'call-session', deviceId: options.deviceId }), [options.deviceId]);
  const [capture, setCapture] = useState(NOT_CAPTURING);
  const [micOn, setMicOn] = useMicOn(session?.callId);
  const media = useDirectMedia({ end: 'called', session, channels, onMessage, onEnd,
    audio: answered && micOn ? capture.voice : null, video: answered ? capture.camera : null });
  bindHangUp(media.hangUp);
  return <SessionContexts providers={providers} onStageMove={onStageMove}
    call={{ ...entry, ...media, end: 'called', callId: session?.callId ?? null, capture, micOn, setMicOn }}>
    {children}
    {answered && <Capture {...{ useCapture, settingsOf, logger }} remoteStream={media.remoteStream} callId={session.callId} onCapture={setCapture} />}
  </SessionContexts>;
}

/**
 * One session per call. Callers supply useCaller options, screens supply a deviceId or an already joined lease.
 *
 * @param {Function} [props.useCapture] on the called end, a hook that opens what it sends and answers
 *   `{ voice, camera, problem }`: two tracks or null, and words for whoever is there. It gets `{ settingsOf, remoteStream,
 *   callId, logger }`. Without it that is the screen's camera and microphone
 */
export function CallSession({ end = 'called', ...props }) {
  return end === 'caller' ? <Caller {...props} /> : <Called key={props.lease?.callId ?? props.deviceId} {...props} />;
}
