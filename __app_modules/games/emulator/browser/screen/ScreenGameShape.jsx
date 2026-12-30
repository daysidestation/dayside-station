import { Skeleton, SkeletonText } from '@/lib/ui/Skeleton.jsx';
import './ScreenGame.scss';

/** A game about to open, before the library says which: its cover over its title. */
export function OpeningShape() {
  return (
    <div className="screen-game__opening" aria-hidden="true">
      <div className="screen-game__cover"><Skeleton height="100%" radius={0} /></div>
      <h1><SkeletonText width="10ch" center /></h1>
    </div>
  );
}

/** The whole screen while the game player's code arrives. */
export function ScreenGameShape() {
  return <div className="screen-game" aria-hidden="true"><OpeningShape /></div>;
}
