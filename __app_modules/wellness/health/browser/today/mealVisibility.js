import { BUCKETS } from './mealBuckets.js';

export function mealColumns({ byBucket, keep, hideEmpty, columns }) {
  const ids = BUCKETS.map(bucket => bucket.id)
    .filter(id => !hideEmpty || byBucket.get(id)?.length || keep.has(id));
  if (!ids.length) return [];
  if (columns === 1 || ids.length === 1) return [ids];
  const split = Math.ceil(ids.length / 2);
  return [ids.slice(0, split), ids.slice(split)];
}
