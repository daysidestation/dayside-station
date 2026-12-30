import { lazy, Suspense } from 'react';
import { StudentVideo } from './StudentVideo.jsx';

const StudentScore = lazy(() => import('./StudentScore.jsx'));

/** What the learner has open, drawn again from what their page says. `documents` are the scores it has sent, by name; `at` is
 * when the view came. `onVideo` asks something of their video. */
export function StudentView({ view, documents, at, onVideo }) {
  if (!view) return null;
  const musicXml = view.score ? documents.get(view.score) : null;
  return <section className="student-view" aria-label="What they see">
    <header>
      <span>On their screen</span>
      <strong>{view.title ?? 'Sheet music'}</strong>
      {(view.label || view.score) && <span>{view.label ?? (view.from === view.to ? `Bar ${view.from + 1}` : `Bars ${view.from + 1} to ${view.to + 1}`)}</span>}
    </header>
    {view.kind === 'video' && <StudentVideo key={view.contentId} view={view} at={at} onAsk={onVideo} />}
    {view.score && (musicXml ? <Suspense fallback={<p role="status">Drawing the music</p>}><StudentScore view={view} musicXml={musicXml} /></Suspense>
      : <p role="status">Getting the music</p>)}
  </section>;
}
