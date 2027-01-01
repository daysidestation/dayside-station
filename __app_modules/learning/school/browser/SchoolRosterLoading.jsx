import { DataSlot } from '#frontend/lib/ui/DataSlot.jsx';
import { Skeleton, SkeletonText } from '#frontend/lib/ui/Skeleton.jsx';

// The lock decision can still be pending. Reserve the two-column learner list
// without exposing any identity or mounting the browsable home.
export function SchoolRosterShape({ count = 4 }) {
  return (
    <div className="school-rail__faces" aria-hidden="true">
      {Array.from({ length: count }, (_, i) => (
        <div className="school-rail__face" style={{ cursor: 'default' }} key={i}>
          <Skeleton circle height="4rem" animate={false} />
          <SkeletonText width="60%" center animate={false} />
        </div>
      ))}
    </div>
  );
}

export function SchoolRosterLoading({ timing }) {
  return <DataSlot timing={timing} name="learners" outcome="loading" placeholder={SchoolRosterShape} style={{ width: '100%' }} />;
}
