import { Suspense } from 'react';

const NAMES = name => ({ faces: 'Faces', beside: name + ' and faces', full: name + ' only' });
// eslint-disable-next-line react-refresh/only-export-components
export const layoutNames = offered => NAMES(offered.words.name);

/** What is open in a visit, drawn by this end from the shared facts. */
export function Material({ offered, activity, at, leading, onMove }) {
  const { Stage } = offered;
  return <div className="visit-stage"><Suspense fallback={null}><Stage key={activity.opening} activity={activity} at={at} leading={leading} onMove={onMove} /></Suspense></div>;
}
