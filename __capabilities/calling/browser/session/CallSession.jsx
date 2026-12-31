import { createContext, useCallback, useContext, useMemo } from 'react';
import { useCaller } from './useCaller.js';
import { useCallEntry, useOpenPageEntry } from './useCallEntry.js';
import { useDirectMedia } from './useDirectMedia.js';
import { useCallMessages } from './useCallMessages.js';
import { StageHost } from '../stage/StageHost.jsx';
import { SpeechSource } from './useSpeaking.js';

const Call = createContext(null);
const Report = createContext(null);

export function useCall() { return useContext(Call); }
export function useCallReport() { return useContext(Report); }

function SessionContexts({ call, providers, onStageMove, children }) {
  const { session, end, pcRef } = call;
  const { stage, change, report, sendReport, setLevel, listenLevel } = useCallMessages({ session, end });
  const status = useMemo(() => ({ report, sendReport, setLevel, listenLevel }), [report, sendReport, setLevel, listenLevel]);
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

function Called({ providers, onStageMove, children, channels, onMessage, ...options }) {
  const { onEnd, bindHangUp, ...entry } = useCallEntry(options);
  const media = useDirectMedia({
    end: 'called', session: entry.session, channels, onMessage, onEnd,
    ...(!entry.answered && { audio: null, video: null }),
  });
  bindHangUp(media.hangUp);
  return <SessionContexts providers={providers} onStageMove={onStageMove} call={{ ...entry, ...media, end: 'called', callId: entry.session?.callId ?? null }}>
    {children}
  </SessionContexts>;
}

/** One session per call. Callers supply useCaller options, screens supply a deviceId or an already joined lease. */
export function CallSession({ end = 'called', ...props }) {
  return end === 'caller' ? <Caller {...props} /> : <Called key={props.lease?.callId ?? props.deviceId} {...props} />;
}

/** Keep the page mounted across calls. Its owner decides where to draw the ring and the joined session. */
export function OpenPageCalls({ deviceId, kind, children, renderRing, renderCall }) {
  const { joined, ring } = useOpenPageEntry({ deviceId, kind });
  const page = typeof children === 'function' ? children({ active: Boolean(joined), ringing: Boolean(ring) }) : children;
  return <>{page}{ring && renderRing?.(ring)}{joined && renderCall(joined)}</>;
}
