import { useCallback, useContext, useEffect, useState, useSyncExternalStore } from 'react';
import { IconMicrophone, IconPlayerStopFilled } from '@tabler/icons-react';
import { DaysideAPI } from '@/lib/api.mjs';
import { getUser, subscribeToken } from '@/lib/auth.js';
import { useRefreshableRead } from '@/lib/hooks/useRefreshableRead.js';
import { Button } from '@/lib/ui';
import { PublicAuthContext } from '@/modules/Auth/PublicAuthContext.jsx';
import { useMediaRecorderCapture } from '@/modules/VoiceCapture/useMediaRecorderCapture.js';
import { useLifeUsername } from '../../hooks/useLifeUser.js';

const accountName = () => getUser()?.sub ?? null;

function encodeAudio(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(',')[1]);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

function useWarnOnLeave(pending) {
  useEffect(() => {
    if (!pending) return;
    const warn = event => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [pending]);
}

// A new capture scope also releases the mic if permission arrives after cancel.
export function VoiceMemo({ onMemo }) {
  const member = useLifeUsername();
  const account = useSyncExternalStore(subscribeToken, accountName);
  const [take, setTake] = useState(0);
  return <Recorder key={JSON.stringify([member, account, take])}
    owner={account && account === member ? account : null}
    onMemo={onMemo} discard={() => setTake(n => n + 1)} />;
}

function Recorder({ owner, onMemo, discard }) {
  const { start, stop, isRecording, durationMs, error } = useMediaRecorderCapture();
  const [busy, setBusy] = useState('');
  const [empty, setEmpty] = useState(false);
  const [blob, setBlob] = useState(null);
  useWarnOnLeave(isRecording || !!busy);
  const supported = typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;

  async function record() {
    setEmpty(false);
    setBusy('Waiting for microphone…');
    await start();
    setBusy('');
  }

  async function finish() {
    setBusy('Finishing recording…');
    const capture = await stop();
    if (capture?.blob?.size) setBlob(capture.blob);
    else setEmpty(true);
    setBusy('');
  }

  if (blob) return <ReviewMemo blob={blob} owner={owner} onMemo={onMemo} discard={discard} />;
  if (busy || isRecording) return <div>
    <div className="life-story__actions">
      {busy ? <span role="status">{busy}</span> : <>
        <Button variant="plain" density="compact" wrapLabel={false} onClick={finish}>
          <IconPlayerStopFilled size={16} aria-hidden /> Stop recording
        </Button>
        <span role="timer">Recording · {Math.floor(durationMs / 1000)}s</span>
      </>}
      <Button variant="plain" density="compact" onClick={discard}>Cancel</Button>
    </div>
    <p className="life-muted">Leaving this page discards the recording.</p>
  </div>;
  return <div>
    <Button variant="plain" density="compact" wrapLabel={false} disabled={!supported} onClick={record}>
      <IconMicrophone size={16} aria-hidden /> Record voice memo
    </Button>
    {!supported && <p className="life-muted">Voice memos need a secure connection and a browser with microphone support.</p>}
    {error && <p role="alert">Couldn’t start recording. Check microphone access in your browser.</p>}
    {empty && <p role="alert">No audio was captured. Try recording again.</p>}
  </div>;
}

function ReviewMemo({ blob, owner, onMemo, discard }) {
  const aiOff = useContext(PublicAuthContext)?.featuresOff?.some(feature => feature.id === 'ai');
  const [url, setUrl] = useState('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [added, setAdded] = useState(false);
  const [downloaded, setDownloaded] = useState(false);
  useWarnOnLeave(!downloaded || busy || (!added && !!text.trim()));
  const extension = blob.type.includes('mp4') ? 'm4a' : blob.type.includes('ogg') ? 'ogg' : 'webm';
  useEffect(() => {
    const localUrl = URL.createObjectURL(blob);
    setUrl(localUrl);
    return () => URL.revokeObjectURL(localUrl);
  }, [blob]);

  const readTranscript = useCallback(async (isCurrent, signal) => {
    if (!owner || aiOff) return;
    setBusy(true);
    setError('');
    try {
      const audioBase64 = await encodeAudio(blob);
      if (!isCurrent() || accountName() !== owner) return;
      const result = await DaysideAPI('api/v1/ai/transcribe', { audioBase64 }, 'POST', { signal });
      if (!isCurrent() || accountName() !== owner) return;
      if (typeof result?.text === 'string' && result.text.trim()) setText(result.text.trim());
      else setError('No speech found. Type the words you want to keep.');
    } catch {
      if (isCurrent()) setError('Couldn’t transcribe this memo. Try again or type the words.');
    } finally {
      if (isCurrent()) setBusy(false);
    }
  }, [blob, owner, aiOff]);
  const { reload: transcribe, cancel } = useRefreshableRead(readTranscript);
  // An installation change cancels the read. Keep playback and editing available.
  if (aiOff && busy) setBusy(false);

  return <div>
    {url && <div className="life-story__actions">
      <audio aria-label="Voice memo" controls src={url} style={{ maxWidth: '100%' }} />
      <a className="life-action" href={url} download={'voice-memo.' + extension}
        onClick={() => setDownloaded(true)}>Download audio</a>
    </div>}
    <p className="life-muted">Only the text goes into your sources. Download the audio before leaving this page to keep it.</p>
    {added ? <p role="status">Text added to sources.</p> : <>
      {owner && !aiOff && !text.trim() && <div className="life-story__actions">
        {busy ? <>
          <span role="status">Transcribing…</span>
          <Button variant="plain" density="compact" onClick={() => { cancel(); setBusy(false); }}>Cancel transcription</Button>
        </> : <Button variant="plain" density="compact" onClick={() => transcribe()}>Transcribe</Button>}
        <span className="life-muted">Transcribing sends the audio to OpenAI and may incur a charge.</span>
      </div>}
      {error && !text.trim() && <p role="alert">{error}</p>}
      <label>Voice memo text
        <textarea className="ds-input" rows={3} readOnly={busy} value={text} onChange={event => setText(event.target.value)} />
      </label>
    </>}
    <div className="life-story__actions">
      {!added && <Button variant="plain" density="compact" disabled={busy || !text.trim()} onClick={() => {
        onMemo(text.trim());
        setAdded(true);
      }}>Add to sources</Button>}
      <Button variant="plain" density="compact" onClick={discard}>{added ? 'Done' : 'Discard memo'}</Button>
    </div>
  </div>;
}
