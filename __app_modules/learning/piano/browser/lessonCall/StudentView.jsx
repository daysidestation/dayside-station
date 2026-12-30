import { lazy, Suspense } from 'react';

const StudentScore = lazy(() => import('./StudentScore.jsx'));

/** What the learner has open, drawn again from what their page says. `documents` are the scores it has sent, by name. */
export function StudentView({ view, documents }) {
  if (!view) return null;
  const musicXml = view.score ? documents.get(view.score) : null;
  return <section className="student-view" aria-label="What they see">
    <header>
      <span>On their screen</span>
      <strong>{view.title ?? 'Sheet music'}</strong>
      {(view.label || view.score) && <span>{view.label ?? (view.from === view.to ? `Bar ${view.from + 1}` : `Bars ${view.from + 1} to ${view.to + 1}`)}</span>}
    </header>
    {view.score && (musicXml ? <Suspense fallback={<p role="status">Drawing the music</p>}><StudentScore view={view} musicXml={musicXml} /></Suspense>
      : <p role="status">Getting the music</p>)}
  </section>;
}
