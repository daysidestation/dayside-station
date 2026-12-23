import { usePianoConnection } from './usePianoConnection.js';
import { usePianoSpeakerHelp } from './usePianoSpeakerHelp.js';

/** The sole player-facing connection message and repair action. */
export function PianoLinkBanner() {
  const { health, repair, repairConnection, doctor } = usePianoConnection();
  // The backend's silent speaker ladder gave up: only then is there anything to say.
  const speaker = usePianoSpeakerHelp();
  if (repair.state === 'success') {
    return <div className="piano-linkbanner piano-linkbanner--ok" role="status"><span className="piano-linkbanner__icon" aria-hidden>✓</span><span className="piano-linkbanner__text">{repair.message}</span></div>;
  }
  // The doctor found a layer only a person can fix (the piano's power, the MIDI box).
  // Keys can be dead while the link reads healthy, so this outranks the page's own view.
  if (doctor?.advice) {
    return (
      <div className="piano-linkbanner piano-linkbanner--down" role="alert">
        <span className="piano-linkbanner__icon" aria-hidden>!</span>
        <span className="piano-linkbanner__text">{doctor.advice}</span>
      </div>
    );
  }
  const initialConnection = health.state === 'connecting' && !health.everReady && repair.state === 'idle';
  if (health.state === 'ready' || initialConnection) {
    if (!speaker.needsHelp) return null;
    return (
      <div className="piano-linkbanner piano-linkbanner--down" role="status">
        <span className="piano-linkbanner__icon" aria-hidden>!</span>
        <span className="piano-linkbanner__text">
          {speaker.told ? 'Speaker needs help — a grown-up has been told' : 'Speaker needs help — please tell a grown-up'}
        </span>
      </div>
    );
  }
  return (
    <div className="piano-linkbanner piano-linkbanner--down" role="alert">
      <span className="piano-linkbanner__icon" aria-hidden>!</span>
      <span className="piano-linkbanner__text">
        {health.everReady ? 'Piano connection lost. Your sound changes are saved.' : 'No piano connected.'}
        {repair.state === 'failed' && <small className="piano-linkbanner__detail"> {repair.message}</small>}
      </span>
      <button type="button" className="piano-linkbanner__reset" onClick={repairConnection} disabled={repair.state === 'working'}>
        {repair.state === 'working' ? (health.everReady ? 'Reconnecting…' : 'Connecting…') : (health.everReady ? 'Reconnect' : 'Connect')}
      </button>
    </div>
  );
}

export default PianoLinkBanner;
