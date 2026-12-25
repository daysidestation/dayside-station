import { useEffect, useRef, useState } from 'react';
import SettingsTile from './SettingsTile.jsx';
import { MicMeter } from '../../../../../frontend/src/modules/VoiceCapture/MicMeter.jsx';
import { clockTime } from './clockTime.js';
import { useRoomRecorder } from './roomRecorder.js';
import { useApproverUnlock } from './ApproverUnlockContext.jsx';

const REFUSED = {
  storage_low: 'The tablet is too full to record.',
  permission_missing: 'The piano app is not allowed to use the microphone.',
  microphone_unavailable: 'The microphone is in use. Try again in a moment.',
};
const ENDED = {
  time_limit: 'The last recording stopped at the six hour limit. It is saved.',
  storage_low: 'The last recording stopped because the tablet was full. It is saved.',
  microphone_lost: 'The last recording stopped when the microphone was lost. It is saved up to then.',
  interrupted: 'The last recording was cut off when the tablet restarted. It is saved up to then.',
};

/**
 * Start and stop a long recording of the room. It goes on with the settings closed, the
 * screen off, or another app in front. Draws nothing where there is no recorder.
 *
 * Starting takes an admin, by the admin code or their own phone. Anyone can stop it.
 */
export default function RoomRecorderControl({ open }) {
  const recorder = useRoomRecorder({ live: open });
  const unlocks = useApproverUnlock();
  const levelRef = useRef(0);
  const [refused, setRefused] = useState(null);
  levelRef.current = recorder.level ?? 0;
  useEffect(() => { if (!open) setRefused(null); }, [open]);
  if (!recorder.available) return null;

  const run = (action) => {
    const answer = action();
    setRefused(answer?.ok ? null : REFUSED[answer?.error] ?? 'The piano app did not answer. Try again.');
  };
  const press = () => {
    if (recorder.recording) { run(recorder.stop); return; }
    if (unlocks?.isUnlocked('recorder')) { run(recorder.start); return; }
    const asked = unlocks?.requestUnlock('recorder', { then: () => run(recorder.start) });
    setRefused(asked ? null : 'Choose who is playing first. Then an admin can allow it.');
  };
  const { recording, last, waiting = 0 } = recorder;
  const note = refused
    ?? (recording ? null : ENDED[last?.reason] ?? (waiting > 0 ? 'Saving the last recording…' : last ? 'Saved. Find it in Studio, under Recordings.' : null));

  return (
    <div className={`piano-settings__recorder${recording ? ' is-recording' : ''}`}>
      <SettingsTile
        layout="row"
        icon={recording ? 'stop' : 'record'}
        label={recording ? 'Stop recording' : 'Record the room'}
        hint={recording ? `Recording for ${clockTime(recorder.elapsedMs)}` : 'Needs an admin. Up to six hours'}
        on={recording}
        onPress={press}
        message={note}
        tone={refused ? 'failed' : 'idle'}
      />
      {recording && <MicMeter levelRef={levelRef} active={open} />}
    </div>
  );
}
