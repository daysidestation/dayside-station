/**
 * Today's jobs on Home: what each pays, and one button that says it is done.
 * Shown only when the household has set up jobs for this child (`bank.chores`).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { IconCheck, IconClockHour4 } from '@tabler/icons-react';
import getLogger from '@/lib/logging/Logger.js';
import { Button } from '@/lib/ui/Button.jsx';
import { marketApi } from '../../market/marketApi.js';
import { Amount } from '../components.jsx';
import { currencyName } from '../bankFormat.js';

/** How often a waiting job looks for the grown-up's answer. */
export const WAITING_POLL_MS = 10000;

/** What a job's row says once it is marked. */
function stateText(c) {
  if (c.state === 'waiting') return c.needsApproval ? 'Waiting for a grown-up' : 'Being paid';
  if (c.state === 'approved') return c.paid > 0 ? 'Done and paid' : 'Done';
  return null;
}

const dayText = (day) => new Date(`${day}T12:00:00`).toLocaleDateString(undefined, { weekday: 'long' });

export default function Jobs({ bank, onChanged }) {
  const logger = useMemo(() => getLogger().child({ component: 'economy-bank-jobs' }), []);
  const [busy, setBusy] = useState(null);
  const [problem, setProblem] = useState(null);
  const { mode, day, items } = bank.chores;
  const waiting = items.some((c) => c.state === 'waiting');
  const changed = useRef(onChanged);
  changed.current = onChanged;

  useEffect(() => {
    if (!waiting) return undefined;
    const t = setInterval(() => changed.current?.(), WAITING_POLL_MS);
    return () => clearInterval(t);
  }, [waiting]);

  const done = async (c) => {
    setBusy(c.id); setProblem(null);
    const r = await marketApi.choreDone(bank.person, c.id, c.day);
    logger.info('bank.job.done', { person: bank.person, chore: c.id, ok: r.ok, code: r.ok ? null : r.code });
    if (!r.ok) setProblem(r.message);
    await changed.current?.();
    setBusy(null);
  };

  return (
    <section className="bank-jobs" aria-label="Today's jobs">
      <h3 className="bank-jobs__title">Today&rsquo;s jobs</h3>
      {mode === 'dry-run' && <p className="bank-jobs__practice">Practice only: jobs do not pay coins yet.</p>}
      {problem && <p className="bank-preview is-refused" role="status">{problem}</p>}
      <ul className="bank-jobs__list">
        {items.map((c) => (
          <li key={`${c.id}-${c.day}`} className={`bank-jobs__item is-${c.state}`} data-chore={c.id}>
            <span className="bank-jobs__what">
              <span className="bank-jobs__name">{c.title}</span>
              {c.day !== day && <span className="bank-jobs__note">From {dayText(c.day)}</span>}
              {c.state === 'sent-back' && <span className="bank-jobs__note">{c.note ? `Not yet: ${c.note}` : 'Not yet. Have another look.'}</span>}
            </span>
            <Amount currency="silver" n={c.coins} name={currencyName(bank, 'silver')} />
            {c.state === 'to-do' || c.state === 'sent-back' ? (
              <Button variant="primary" busy={busy === c.id} disabled={!!busy} aria-label={`${c.title}: I did it`} onClick={() => done(c)}>I did it</Button>
            ) : (
              <span className="bank-jobs__state">
                {c.state === 'approved' ? <IconCheck aria-hidden="true" stroke={2.5} /> : <IconClockHour4 aria-hidden="true" stroke={2} />}
                {stateText(c)}
              </span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
