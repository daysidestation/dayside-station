import { Suspense } from 'react';

const NAMES = name => ({ faces: 'Faces', beside: name + ' and faces', full: name + ' only' });
// eslint-disable-next-line react-refresh/only-export-components
export const layoutNames = offered => NAMES(offered.words.name);

/** What is open in a visit, drawn by this end from the shared facts. */
export function Material({ offered, item, place, leading, onMove, compact = false }) {
  const { View } = offered;
  return <div className="visit-stage"><Suspense fallback={null}><View key={item.opening} item={item} place={place} compact={compact} leading={leading} onMove={onMove} /></Suspense></div>;
}
