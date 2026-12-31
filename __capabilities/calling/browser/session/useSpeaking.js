import { createContext, useContext, useEffect, useState } from 'react';

export const SpeechSource = createContext(null);

/** Only a reader of speech samples the receiver. Look it up again after a peer rebuild. */
export function useSpeaking() {
  const pcRef = useContext(SpeechSource);
  const [speaking, setSpeaking] = useState(false);
  useEffect(() => {
    setSpeaking(false);
    if (!pcRef) return;
    let until = 0;
    const timer = setInterval(() => {
      const receiver = pcRef.current?.getReceivers?.().find(item => item.track.kind === 'audio');
      const level = receiver?.getSynchronizationSources?.()[0]?.audioLevel ?? 0;
      const now = Date.now();
      if (level > 0.02) until = now + 1_000;
      setSpeaking(now < until);
    }, 200);
    return () => clearInterval(timer);
  }, [pcRef]);
  return speaking;
}
