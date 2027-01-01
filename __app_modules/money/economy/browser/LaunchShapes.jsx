import { Skeleton, SkeletonText } from '#frontend/lib/ui/Skeleton.jsx';

export function BankShape({ count = 4 }) {
  return (
    <div className="bank-door" aria-hidden="true" style={{ width: '100%', textAlign: 'center' }}>
      <h1 className="bank-door__title"><SkeletonText width="60%" center /></h1>
      <div className="bank-door__faces" style={{ display: 'flex', justifyContent: 'center', gap: '1em' }}>
        {Array.from({ length: count }, (_, i) => <Skeleton key={i} circle height="4em" />)}
      </div>
    </div>
  );
}
