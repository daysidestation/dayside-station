import { DataSlot } from '#frontend/lib/ui/DataSlot.jsx';
import { Skeleton, SkeletonText } from '#frontend/lib/ui/Skeleton.jsx';

function CardShape() {
  return <div aria-hidden="true">
    <div className="school-runner__progress"><SkeletonText width="14ch" /></div>
    <div className="school-card"><p className="school-card__prompt"><SkeletonText center width="65%" /></p></div>
  </div>;
}

function MapShape() {
  return <div aria-hidden="true">
    <div className="school-runner__progress"><SkeletonText width="16ch" /></div>
    <Skeleton style={{ aspectRatio: '2 / 1' }} />
  </div>;
}

function QuestionShape() {
  return <div aria-hidden="true">
    <div className="school-runner__progress"><SkeletonText width="16ch" /></div>
    <h2><SkeletonText width="70%" /></h2>
    {Array.from({ length: 4 }, (_, i) => <p key={i}><Skeleton height="2.5em" /></p>)}
  </div>;
}

const shapes = { cards: CardShape, map: MapShape, quiz: QuestionShape };

export function RunnerLoading({ mode }) {
  return <DataSlot componentId="SchoolRunner" regionId={mode} name="activity" role="status"
    aria-label="Loading activity" outcome="loading" placeholder={shapes[mode]} style={{ width: '100%' }} />;
}
