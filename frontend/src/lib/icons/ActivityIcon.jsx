/**
 * The one icon for each thing a reward can be about, drawn with the art its own
 * app uses: School's subject set, the Piano's game set, the gold ring, the
 * sheet-music medals. The files stay with their owners; nothing is copied here.
 */
import { IconBallTennis, IconBike, IconDeviceGamepad2, IconMedal, IconMicrophone, IconPlane, IconArrowBigUpFilled } from '@tabler/icons-react';
import RingIcon from './RingIcon.jsx';
import MedallionIcon from './MedallionIcon.jsx';
import * as school from '../../../../__app_modules/learning/school/browser/activity-art.mjs';
import * as piano from '../../../../__app_modules/learning/piano/browser/activity-art.mjs';
import './ActivityIcon.scss';

const ART = {
  'week-met': school.schoolDay, 'section-week': school.schoolDay, 'book-finished': school.books,
  'card-goal': school.flashcards, 'story-read': school.audio, 'cards-mastered': school.words,
  'piano-practice': school.piano, 'piano-whole-piece': piano.sheetMusic, 'chess-level': piano.chess,
  'checkers-level': piano.checkers, 'connect-four-level': piano.connectFour,
  'tiles-2048-score': piano.tiles, 'tetris-score': piano.tetris, 'invaders-score': piano.invaders,
};
const DRAWN = { race: IconBike, 'glider-score': IconPlane, 'reflex-streak': IconBallTennis,
  'debrief-week': IconMicrophone, 'piano-certifications': IconMedal };

export default function ActivityIcon({ activity }) {
  if (activity === 'rings') return <RingIcon size="1.15em" />;
  if (activity === 'ring-improved') {
    return <span className="activity-icon activity-icon--up" aria-hidden="true"><RingIcon size="1.15em" /><IconArrowBigUpFilled /></span>;
  }
  if (activity?.startsWith('medallions-')) return <MedallionIcon metal={activity.slice(11)} size="1.25em" />;
  if (ART[activity]) return <span className="activity-icon" aria-hidden="true" dangerouslySetInnerHTML={{ __html: ART[activity] }} />;
  const Drawn = DRAWN[activity] ?? IconDeviceGamepad2;
  return <Drawn size="1em" aria-hidden="true" />;
}
