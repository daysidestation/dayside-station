import { useSchoolApi } from '../runtime/useSchoolApi.js';
/**
 * "What is waiting on a grown-up" — counted ONCE, for the rail badge, the
 * phone tab bar and the dashboard strip alike. They used to count three
 * different things (audit 2026-10-21 §0.4) and none refreshed when the
 * teacher acted. Answer-sheet pairing is not counted: its list read is
 * itself teacher-gated, so a console with nobody picked cannot know it.
 */
import { useCallback, useEffect, useRef, useState } from 'react';

import { teacherLog } from "./teacherLog.js";

const countOf = (response, pick) => (response.ok ? pick(response.data) : null);
// A 404 is an install without that feature — absent, not broken.
const broken = (response) => !response.ok && response.status !== 404;
const STALE_AFTER_MS = 2_000;

export function useBacklog({ pollMs = 60_000 } = {}) {
  const schoolApi = useSchoolApi();
  const [counts, setCounts] = useState({ review: null, prints: null, quizzes: null, total: 0, failed: false, pending: true, settled: false });
  const alive = useRef(true);
  // The 60s poll and an onChanged refresh can overlap; only the latest read
  // may land, or a slow older answer puts back a count the teacher cleared.
  const seq = useRef(0);
  // When the last read STARTED — `refreshIfStale` skips a read that young.
  const startedAt = useRef(0);

  const refresh = useCallback(async () => {
    // A hidden tab polls nothing; visibilitychange below catches up on return.
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    const mine = ++seq.current;
    startedAt.current = Date.now();
    setCounts(current => current.pending ? current : { ...current, pending: true });
    let review; let prints; let quizzes;
    try {
      [review, prints, quizzes] = await Promise.all([
        schoolApi.lifecycleReview(), schoolApi.printPending(), schoolApi.quizRequests(),
      ]);
    } catch (error) {
      // A read that throws (offline) flags the strip and keeps the last counts.
      if (!alive.current || mine !== seq.current) return;
      teacherLog.fetch('backlog-failed', { error: error?.message ?? String(error) });
      setCounts((current) => ({ ...current, pending: false, failed: true }));
      return;
    }
    if (!alive.current || mine !== seq.current) return;
    const next = {
      review: countOf(review, (d) => (d?.items ?? []).length),
      prints: countOf(prints, (d) => (Array.isArray(d) ? d.length : 0)),
      // Arrays only: QuizRequestBacklog renders nothing else, and the badge
      // must not count rows the queue will not show.
      quizzes: countOf(quizzes, (d) => (Array.isArray(d) ? d.length : 0)),
    };
    const failed = [review, prints, quizzes].some(broken);
    if (failed) teacherLog.fetch('backlog-failed', { reviewStatus: review.status, printStatus: prints.status, quizStatus: quizzes.status });
    setCounts(current => {
      // Each source may fail independently. Keep the last answer for that
      // source while still accepting successful updates (including zero).
      const counts = {
        review: broken(review) ? current.review : next.review,
        prints: broken(prints) ? current.prints : next.prints,
        quizzes: broken(quizzes) ? current.quizzes : next.quizzes,
      };
      const total = (counts.review ?? 0) + (counts.prints ?? 0) + (counts.quizzes ?? 0);
      return { ...counts, total, failed, pending: false, settled: current.settled || !failed || total > 0 };
    });
  }, [schoolApi]);

  useEffect(() => {
    alive.current = true;
    // A child's effects run before this one: on a cold load the dashboard has
    // usually just asked already, so the shell's own first read skips.
    if (Date.now() - startedAt.current >= STALE_AFTER_MS) refresh();
    const timer = pollMs > 0 ? setInterval(refresh, pollMs) : null;
    const onVisible = () => { if (document.visibilityState === 'visible') refresh(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { alive.current = false; if (timer) clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); };
  }, [refresh, pollMs]);

  // For a VISIT (the dashboard mounting), not an action: a cold load mounts
  // the dashboard in the same moment the shell reads, and re-reading then was
  // three duplicate GETs. An action calls `refresh`, which always reads.
  const refreshIfStale = useCallback((maxAgeMs = STALE_AFTER_MS) => (
    Date.now() - startedAt.current < maxAgeMs ? Promise.resolve() : refresh()
  ), [refresh]);

  return { ...counts, refresh, refreshIfStale };
}
