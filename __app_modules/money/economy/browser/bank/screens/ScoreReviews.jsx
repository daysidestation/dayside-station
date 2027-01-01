import { Button } from '@/lib/ui/Button.jsx';

// Keep scores only in the authenticated sheet. Choosing a score replaces the
// whole list with a new intent, so going back or failing requires a fresh scan.
export default function ScoreReviews({ owner, nameOf, confirm }) {
  const describe = ({ learner, activity, score, unit }) =>
    `${nameOf(learner)} · ${activity} · ${score} ${unit || ''}`.trim();

  const decide = (review, action) => {
    const vouch = action === 'vouch';
    confirm({
      request: { owner, action: 'review-result', details: { id: review.id, context: 'earnings', action } },
      privateReview: true,
      title: vouch ? 'Vouch for this score?' : 'Does this score need a second look?',
      lines: [describe(review)],
      confirmLabel: vouch ? 'Yes, I trust it' : 'Yes, ask a grown-up',
      doneTitle: 'Review saved',
      nextStep: () => ({ text: 'Go back and check scores again for the latest list.' }),
    });
  };

  const show = () => confirm({
    request: { owner, action: 'review-list', details: { context: 'earnings' } },
    privateReview: true,
    title: 'Check someone else’s scores?',
    confirmLabel: 'Scan to see scores',
    doneTitle: 'Check scores',
    renderResult: (result) => {
      if (!Array.isArray(result?.reviews)) return <p>Couldn’t load scores. Please try again.</p>;
      const rows = result.reviews.filter(r => r?.id && r.learner && r.learner.toLowerCase() !== owner.toLowerCase());
      if (!rows.length) return <p>No scores to check right now.</p>;
      return (
        <>
          <p className="bank-sheet__line">Vouch for scores you trust. You can skip the rest.</p>
          <div className="bank-reviews">
            {rows.map(review => (
              <section key={review.id} aria-label={describe(review)}>
                <strong>{describe(review)}</strong>
                <div className="bank-sheet__actions">
                  <Button variant="secondary" onClick={() => decide(review, 'challenge')}>Ask a parent</Button>
                  <Button variant="primary" onClick={() => decide(review, 'vouch')}>Vouch</Button>
                </div>
              </section>
            ))}
          </div>
        </>
      );
    },
  });
  return <Button variant="secondary" className="bank-check" onClick={show}>Check scores</Button>;
}
