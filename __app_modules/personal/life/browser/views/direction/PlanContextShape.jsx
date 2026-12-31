import { SkeletonText } from '@/lib/ui';

export function PlanContextShape({ count = 2 }) {
  return <div aria-hidden="true">
    {Array.from({ length: count }, (_, index) => (
      <div key={index}>
        <span className="life-action"><SkeletonText width="11ch" /></span>
        <p><SkeletonText width="90%" /></p>
        <p><SkeletonText width="66%" /></p>
      </div>
    ))}
  </div>;
}
