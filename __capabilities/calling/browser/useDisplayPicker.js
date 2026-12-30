import { useCallback } from 'react';

/** No household screen shows more than this, and a larger picture is too much for the computer to send. */
const CAPTURE = { video: { frameRate: { ideal: 30 }, width: { max: 1920 }, height: { max: 1080 } }, audio: true };

// Browser permission prompts cannot be dismissed by script. A late choice
// must release the device without starting a sender or reserving a screen.
export function useDisplayPicker() {
  return useCallback(async (current, audio = false) => {
    const stream = await navigator.mediaDevices.getDisplayMedia({ ...CAPTURE, audio });
    if (current()) return stream;
    stream.getTracks().forEach(track => track.stop());
    return null;
  }, []);
}
