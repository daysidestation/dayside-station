import { useEffect } from 'react';
import { NoteRoll, PianoKeyboard, useMidiSubscription } from '../../../../../__app_modules/learning/piano/browser/widget.mjs';
import './Companion.scss';

const FIRST = 21;
const LAST = 108;
const DEFAULT_MINUTES = 5;
const MOST_MINUTES = 60;

/** `companion.piano.history_minutes` of the household's media config, as milliseconds. */
export function historyMs(options) {
  const minutes = Number(options?.history_minutes);
  return (minutes > 0 ? Math.min(MOST_MINUTES, minutes) : DEFAULT_MINUTES) * 60_000;
}

/** The notes the view had when it last closed. After a pause it goes on from them. */
let played = [];

/**
 * What is being played, as notes that leave the keyboard and drift left, ever more slowly: minutes of playing stay on
 * the page, and the view follows where the hands are. It is a piano roll laid on its side. It only listens: no note here opens, starts or answers anything.
 */
export function PlayedNotesView({ options = null }) {
  const keepMs = historyMs(options);
  const { activeNotes, noteHistory } = useMidiSubscription({ keepMs, before: played });
  useEffect(() => { played = noteHistory; }, [noteHistory]);
  return (
    <div className="companion-roll" data-testid="companion-roll">
      <div className="companion-roll__turned">
        <NoteRoll noteHistory={noteHistory} capMs={keepMs} startNote={FIRST} endNote={LAST}>
          <PianoKeyboard activeNotes={activeNotes} startNote={FIRST} endNote={LAST} showLabels={false} />
        </NoteRoll>
      </div>
    </div>
  );
}

/** By activity name. */
export const LIVE_VIEWS = Object.freeze({ piano: PlayedNotesView });
