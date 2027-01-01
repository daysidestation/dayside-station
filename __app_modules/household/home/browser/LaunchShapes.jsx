import { SkeletonText } from '#frontend/lib/ui/Skeleton.jsx';

export function PowerOffShape() {
  return <div className="ds-state" aria-hidden="true"><SkeletonText width="20ch" center /></div>;
}
