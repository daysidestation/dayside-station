import { usePanelFetch } from '../usePanelFetch.js';

const completed = new Set(['written', 'oral', 'reported']);
const place = ({ book, page, exercise, part }) =>
  [book, 'page ' + page, 'exercise ' + exercise, 'part ' + part].join(' · ');

export default function GuidedLessonProgress({ learnerId, courseId }) {
  const report = usePanelFetch(
    async () => {
      const path = [learnerId, courseId].map(encodeURIComponent).join('/');
      const response = await fetch('/api/v1/school/guided-lesson/staff/' + path, { cache: 'no-store' });
      return {
        ok: response.ok,
        status: response.status,
        data: response.ok ? await response.json() : null,
      };
    },
    { panel: 'guided-lesson', learnerId, deps: [courseId] },
  );
  if (!report.data)
    return <p>{report.state === 'loading' ? 'Loading lesson…' : 'Lesson report unavailable'}</p>;
  const { issues, targets = [], skills = {}, evidence = [], flags } = report.data;
  const pending = targets.filter((t) => !completed.has(t.status));
  const hints = evidence.filter((e) => e.type === 'hint').length;
  const mistakes = evidence.filter((e) => e.mistake);
  return (
    <section aria-label="Guided lesson progress">
      {issues.map((issue) => (
        <p role="alert" key={issue}>
          {issue}
        </p>
      ))}
      {pending.some((t) => t.mission === 'teacher') && <strong>Teacher assignment pending</strong>}
      {Array.from(new Set(pending.map((t) => t.pendingMedia).filter(Boolean))).map((track) => (
        <p key={track}>Missing recording · {track}</p>
      ))}
      <p>
        {pending.length} pending · {targets.filter((t) => t.reported).length} reported finished · {hints}{' '}
        hints
      </p>
      <details>
        <summary>Paper work by location</summary>
        <ul>
          {targets.map((t) => (
            <li key={t.id}>
              {place(t.location)} · {t.mission === 'teacher' && 'Teacher assignment · '}
              {t.status}
              {t.assisted && ' · assisted'}
              {t.credit === 'try' && ' · credit for trying'}
              {t.misses > 0 && ' · ' + t.misses + ' misses'}
            </li>
          ))}
        </ul>
      </details>
      <details>
        <summary>Skill mastery and review</summary>
        <ul>
          {Object.entries(skills).map(([id, skill]) => (
            <li key={id}>
              {id} · {skill.rung} · {skill.independentPasses} independent passes
              {skill.dueDay && ' · due ' + skill.dueDay}
            </li>
          ))}
        </ul>
        <ul>
          {mistakes.map((e, i) => (
            <li key={i}>
              {e.day} · {e.skill ?? e.targetId} · {e.mistake} ·{' '}
              {e.correct ? 'accepted' : e.neutral ? 'unscored' : 'miss'}
            </li>
          ))}
        </ul>
      </details>
      {flags.length > 0 && (
        <details>
          <summary>Restrictions ({flags.length})</summary>
          <ul>
            {flags.map(({ reason, action, time, expiry }, i) => (
              <li key={i}>
                {reason} · {action} · {new Date(time).toLocaleString()} until{' '}
                {new Date(expiry).toLocaleString()}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
