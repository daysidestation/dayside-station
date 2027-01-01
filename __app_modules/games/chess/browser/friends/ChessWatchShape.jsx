import { Skeleton, SkeletonText } from '../../../../../frontend/src/lib/ui/Skeleton.jsx';
import './WatchedBoard.scss';

/** The screen while the watching app's code arrives: the board and a line of words, in their places. */
export function ChessWatchShape() {
  return (
    <div className="watched-chess" aria-hidden="true">
      <div className="watched-chess__stage">
        <div className="watched-chess__board watched-chess__board--shape"><Skeleton height="100%" radius={0} /></div>
        <div className="watched-chess__words"><p className="watched-chess__headline"><SkeletonText width="8ch" /></p></div>
      </div>
    </div>
  );
}
