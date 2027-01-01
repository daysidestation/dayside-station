import { useSchoolApi } from '../../runtime/useSchoolApi.js';
import { SchoolButton } from '../../portal/SchoolButton.jsx';
/**
 * FlashcardReviewsPanel — a grown-up's read of a learner's ordinary (not
 * card-ladder) flashcard decks: each study session, and in it every card the
 * learner rated, its two faces, and the rating they gave (Again / Hard /
 * Good / Easy).
 *
 * Reads `POST /flashcards/teacher-report` (teacher-gated on the picked
 * teacher's `actorId`), whose `sessions` come
 * from the append-only review events. Shown for every deck the learner is
 * enrolled in, and for any other deck they have reviewed.
 */
import { useState } from 'react';
import { SkeletonText } from '#frontend/lib/ui';

import { usePanelFetch } from "../usePanelFetch.js";
import { useTeacherProfileOptional } from "../TeacherProfileContext.jsx";
import { teacherLog } from "../teacherLog.js";
import PanelFrame from "./PanelFrame.jsx";
import { humanDateTime } from "../teacherDates.js";
import { clockOf, minutesOf } from "../cardLadderDayLog.js";

const PANEL = 'flashcard-reviews';
const RATING_LABEL = { again: 'Again', hard: 'Hard', good: 'Good', easy: 'Easy' };

/** A card face as text: its first readable block, or what kind of thing it shows. */
export function faceLabel(face) {
  const blocks = Array.isArray(face?.blocks) ? face.blocks : [];
  const readable = blocks.find((block) => ['text', 'tts'].includes(block?.type) && block.text)
    ?? blocks.find((block) => block?.type === 'image' && block.alt)
    ?? blocks.find((block) => ['audio', 'video'].includes(block?.type) && block.transcript);
  if (readable) return readable.text ?? readable.alt ?? readable.transcript;
  const kind = blocks.find((block) => block?.type)?.type;
  return kind ? `(${kind})` : null;
}

function FlashcardReviewsShape({ count = 1 }) {
  return Array.from({ length: count }, (_, deck) => (
    <section key={deck} className="teacher-flashcard-deck" aria-hidden="true">
      <h3 className="teacher-panel__subtitle"><SkeletonText width="12em" /></h3>
      <ol className="teacher-ladder-days">
        {[0, 1].map(row => (
          <li key={row} className="teacher-ladder-day">
            <div className="teacher-ladder-day__head">
              <span className="teacher-ladder-day__date"><SkeletonText width="10em" /></span>
              <span className="teacher-ladder-day__facts"><SkeletonText width="16em" /></span>
            </div>
          </li>
        ))}
      </ol>
    </section>
  ));
}

function Session({ session, onOpen }) {
  const [open, setOpen] = useState(false);
  const minutes = Number.isFinite(session.activeSeconds) ? minutesOf(session.activeSeconds * 1000) : null;
  const tally = session.reviews.reduce((counts, review) => ({ ...counts, [review.rating]: (counts[review.rating] ?? 0) + 1 }), {});
  return (
    <li className={`teacher-ladder-day${open ? ' is-open' : ''}`}>
      <SchoolButton variant="plain" type="button" className="teacher-ladder-day__head" aria-expanded={open} onClick={() => { if (!open) onOpen?.(session.sessionId); setOpen((value) => !value); }}>
        <span className="teacher-ladder-day__date">{humanDateTime(session.startedAt) ?? 'Unknown time'}</span>
        <span className="teacher-ladder-day__facts">
          {session.reviews.length} card{session.reviews.length === 1 ? '' : 's'}{minutes ? ` · ${minutes}` : ''}
          {' · '}{Object.keys(RATING_LABEL).filter((key) => tally[key]).map((key) => `${tally[key]} ${RATING_LABEL[key]}`).join(', ')}
        </span>
        <span className="teacher-ladder-day__chevron" aria-hidden>{open ? '▾' : '▸'}</span>
      </SchoolButton>
      {open && (
        <ol className="teacher-ladder-day__answers">
          {session.reviews.map((review, index) => {
            // The face the learner was shown first, then the one they recalled.
            const [shown, hidden] = review.direction === 'back_to_front' ? [review.back, review.front] : [review.front, review.back];
            return (
              <li key={`${review.at}:${index}`} className={`teacher-ladder-day__answer is-rating-${review.rating}`}>
                <span className="teacher-ladder-day__time">{clockOf(review.at) ?? ''}</span>
                <span className="teacher-ladder-day__word"><strong>{faceLabel(shown) ?? review.cardId}</strong>{faceLabel(hidden) && <small>{faceLabel(hidden)}</small>}</span>
                <span className="teacher-ladder-day__step">{review.mode === 'learn' ? 'Learn' : 'Review'}</span>
                <span className="teacher-ladder-day__given">{RATING_LABEL[review.rating] ?? review.rating ?? '—'}</span>
              </li>
            );
          })}
        </ol>
      )}
    </li>
  );
}

/**
 * @param {object} props
 * @param {string} props.learnerId
 * @param {string} [props.learnerName]
 * @param {string[]} [props.enrolledDeckIds] - the learner's ordinary flashcard
 *   enrollments; each is listed even before its first review
 */
export default function FlashcardReviewsPanel({ learnerId, learnerName = null, enrolledDeckIds = [], reserve = false }) {
  const schoolApi = useSchoolApi();
  const profile = useTeacherProfileOptional();
  const actorId = profile?.currentTeacher?.id ?? null;
  const enrolled = new Set(enrolledDeckIds);
  const record = usePanelFetch(() => (actorId
    ? schoolApi.flashcardTeacherReport({ learnerId, actorId })
    : Promise.resolve({ ok: true, status: 200, data: null })), {
    learnerId, deps: [actorId], panel: PANEL, notFoundAs: 'unavailable',
  });
  // Enrollment filters the report locally. Changes must not invalidate a known history.
  const decks = (record.data?.decks ?? []).filter(deck => enrolled.has(deck.id) || deck.sessions?.length);
  const state = record.state === 'ok' && !decks.length ? 'empty' : record.state;
  if (!actorId) return <p className="teacher-muted">Pick a teacher to read {learnerName ?? learnerId}’s flashcard reviews.</p>;
  // Historical sessions can exist even after the last enrollment ends.
  // In the learner stack one deck is visible at a time. Enrollment arrives
  // independently and can change while the review report stays mounted.
  const visibleDecks = reserve ? 1 : Math.max(1, enrolled.size);
  return (
    <PanelFrame componentId="FlashcardReviewsPanel" regionId="Flashcard-reviews" title="Flashcard reviews" state={state} resource={record}
      reserve={reserve} suppressEmpty={!enrolled.size} placeholder={FlashcardReviewsShape} count={visibleDecks}
      emptyCopy="No flashcard reviews yet."
      unavailableCopy="Flashcards are not available on this install.">
      {decks.map((deck) => (
        <section key={deck.id} className="teacher-flashcard-deck">
          <h3 className="teacher-panel__subtitle">{deck.title ?? deck.id}</h3>
          {(deck.sessions ?? []).length
            ? <ol className="teacher-ladder-days">
              {deck.sessions.map((session) => (
                <Session key={session.sessionId} session={session}
                  onOpen={(sessionId) => teacherLog.read('opened', { panel: PANEL, learnerId, deckId: deck.id, sessionId })} />
              ))}
            </ol>
            : <p className="teacher-panel__empty">No reviews yet.</p>}
        </section>
      ))}
    </PanelFrame>
  );
}
