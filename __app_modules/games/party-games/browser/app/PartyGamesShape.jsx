import { SkeletonText } from '@/lib/ui/Skeleton.jsx';
import TitleCard from '../../../../../__capabilities/gaming/browser/platform/ui/TitleCard.jsx';
import './PartyGamesApp.scss';

export function PartyGamesShape({ count = 4 }) {
  return (
    <div className="party-games__sets" aria-hidden="true">
      <TitleCard title="Party Games" subtitle={<SkeletonText width="10ch" center />} />
      {Array.from({ length: count }, (_, i) => (
        <div className="party-games__set-card" key={i}>
          <strong><SkeletonText width="9ch" /></strong>
          <SkeletonText width="85%" />
          <SkeletonText width="50%" />
        </div>
      ))}
    </div>
  );
}
