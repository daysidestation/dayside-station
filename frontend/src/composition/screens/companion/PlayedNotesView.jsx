import { NoteWaterfall, PianoKeyboard, useMidiSubscription } from '../../../../../__app_modules/learning/piano/browser/widget.mjs';
import './Companion.scss';

const FIRST = 21;
const LAST = 108;

/**
 * What is being played, as notes that leave the keyboard and drift left. It is the piano screen's own waterfall and
 * keyboard, laid on their side. It only listens: no note here opens, starts or answers anything.
 */
export function PlayedNotesView() {
  const { activeNotes, noteHistory } = useMidiSubscription();
  return (
    <div className="companion-roll" data-testid="companion-roll">
      <div className="companion-roll__turned">
        <NoteWaterfall noteHistory={noteHistory} startNote={FIRST} endNote={LAST} />
        <div className="companion-roll__keys"><PianoKeyboard activeNotes={activeNotes} startNote={FIRST} endNote={LAST} showLabels={false} /></div>
      </div>
    </div>
  );
}

/** By activity name. */
export const LIVE_VIEWS = Object.freeze({ piano: PlayedNotesView });
