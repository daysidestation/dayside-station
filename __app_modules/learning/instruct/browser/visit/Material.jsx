import { SharedBook } from './SharedBook.jsx';
import { SharedWorkout } from './SharedWorkout.jsx';
import './sharedWorkout.scss';

/** Words each kind of material needs around it. */
// eslint-disable-next-line react-refresh/only-export-components
export const wording = {
  book: { name: 'Book', start: 'Read', give: 'Let them turn pages', take: 'Take back the pages', leading: 'You turn the pages', close: 'Close book' },
  workout: { name: 'Sets', start: 'Start', give: 'Let them count', take: 'Take back the count', leading: 'You count', close: 'Close set list' },
};
// eslint-disable-next-line react-refresh/only-export-components
export const layoutNames = activity => {
  const { name } = wording[activity.kind];
  return { faces: 'Faces', beside: name + ' and faces', full: name + ' only' };
};

/** What is open in a visit, drawn by this end from the shared facts. */
export function Material({ activity, at, leading, onMove }) {
  return activity.kind === 'book' ? <SharedBook activity={activity} page={at.page} leading={leading} onTurn={page => onMove({ page })} />
    : <SharedWorkout activity={activity} at={at} leading={leading} onMove={onMove} />;
}
