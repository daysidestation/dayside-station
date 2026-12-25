import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import useKaraokeSchoolAccess from '../useKaraokeSchoolAccess.js';
import { usePianoMidi } from '../PianoMidiContext.jsx';
import { usePianoUser } from '../PianoUserContext.jsx';
import { useApproverUnlock } from '../ApproverUnlockContext.jsx';
import SingalongPlayer from '../modes/Singalong/SingalongPlayer.jsx';
import { StageMounted, useStage } from './StageContext.js';
import { RestCard } from './StageCards.jsx';

/** How long an open song plays on while the karaoke gate is being read again. */
export const REREAD_GRACE_MS = 2000;
const READING = Object.freeze({ unlocked: false, status: 'loading', reason: null });

/** The karaoke gate, reported upward. A new `key` is a fresh read that leaves the song mounted. */
function KaraokeGate({ userId, onAccess }) {
  const { unlocked, status, reason } = useKaraokeSchoolAccess(userId);
  useEffect(() => { onAccess({ unlocked, status, reason }); }, [unlocked, status, reason, onAccess]);
  return null;
}

/**
 * One song on the stage, behind the same two gates as the Karaoke mode: the
 * household's karaoke access and the speaker. The resting card shows until the
 * gate has granted it, whenever the gate closes, and when the song is over; the
 * song list never does.
 *
 * A song starts only on a grant. Once it is playing, a gate that is merely being
 * read again (any change to the household's karaoke does that) does not stop it for
 * REREAD_GRACE_MS, and one failed read is asked again within that time. A read that
 * says closed ends the song at once.
 */
export default function StageSong({ view }) {
  const { seq, contentId } = view;
  const { title, backdrop, toRest, refuseSong, speakerLost } = useStage();
  const { currentUser } = usePianoUser();
  const { speakerConnected } = usePianoMidi();
  const unlocks = useApproverUnlock();
  const [access, setAccess] = useState(READING);
  const [reads, setReads] = useState(0);
  const reReadRef = useRef(false);
  const openedRef = useRef(false);
  const { unlocked, status, reason } = access;
  if (unlocked) openedRef.current = true;
  const opened = openedRef.current;

  // Before the song: a verdict needs both answers, the household's gate and whether an approver's unlock is open here.
  const refused = !opened && status !== 'loading' && (unlocks?.ready ?? true);
  useEffect(() => {
    if (refused) refuseSong(seq, { status, reason });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one refusal, in the words of that moment
  }, [refused, seq]);

  // During the song.
  useEffect(() => {
    if (!opened) return;
    if (unlocked) reReadRef.current = false;
    else if (status === 'ready') toRest(seq, 'karaoke-closed');
    else if (status === 'error' && reReadRef.current) toRest(seq, 'karaoke-unreadable');
    else if (status === 'error') {
      reReadRef.current = true;
      setReads((n) => n + 1);
    }
  }, [opened, unlocked, status, seq, toRest]);
  const waiting = opened && !unlocked;
  useEffect(() => {
    if (!waiting) return undefined;
    const timer = setTimeout(() => toRest(seq, 'karaoke-unread'), REREAD_GRACE_MS);
    return () => clearTimeout(timer);
  }, [waiting, seq, toRest]);

  useEffect(() => { if (!speakerConnected) speakerLost(seq); }, [speakerConnected, seq, speakerLost]);

  const lecture = useMemo(() => ({ contentId, title: view.title || 'Karaoke' }), [contentId, view.title]);
  const onBack = useCallback(() => toRest(seq, 'song-over'), [toRest, seq]);

  return (
    <>
      <KaraokeGate key={reads} userId={currentUser} onAccess={setAccess} />
      {opened && speakerConnected && !(waiting && status === 'ready') ? (
        <>
          <SingalongPlayer lecture={lecture} onBack={onBack} onFailed={onBack} startFresh />
          <StageMounted token={seq} />
        </>
      ) : <RestCard title={title} image={backdrop} />}
    </>
  );
}
