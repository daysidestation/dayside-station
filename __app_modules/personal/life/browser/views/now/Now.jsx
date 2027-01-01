import { useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button, DataSlot, dataOutcome, UiIcon, useRetryRegion } from '@/lib/ui';
import { canCapture, useLifeFeatures } from '../../hooks/useLifeFeatures.js';
import { useLifeUsername } from '../../hooks/useLifeUser.js';
import { useTriage } from '../../hooks/useTriage.js';
import { formatDate } from '../../lib/format.js';
import { FocusGoals } from './FocusGoals.jsx';
import { DecisionListShape, NOW_TITLES as TITLES, PREVIEW, QueueShape } from './NowShapes.jsx';
import { TriageLogin } from './triage/TriageLogin.jsx';
import { needsResolution, pendingDecision } from './triage/decisions.js';
import './Now.scss';

const SESSION = '/life/now/triage';

function DecisionList({ title, cards, owner, full = false }) {
  const [expanded, setExpanded] = useState(false);
  const id = useId();
  return <section aria-label={title}>
    <div className="life-row">
      {!full && <h4>{title}</h4>}
      <small>{cards.length} pending</small>
    </div>
    <div id={id}>
      {(full || expanded ? cards : cards.slice(0, PREVIEW)).map(card => {
        const item = card.display ?? {};
        const due = Number.isFinite(item.due?.at)
          ? new Date(item.due.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
          : formatDate(item.due?.date);
        const source = item.from?.name || item.from?.address || item.source || card.source;
        const detail = [needsResolution(card) && 'Check outcome', card.urgent && 'Urgent', due && 'Due ' + due,
          source, card.draftBody && 'Reply drafted'].filter(Boolean).join(' · ');
        return <Link key={card.cardId} to={SESSION} state={{ triage: { owner, cardId: card.cardId } }}
          className="life-decision">
          <span>
            <span>{item.title || (card.kind === 'email' ? 'No subject' : 'Untitled to-do')}</span>
            {detail && <small>{detail}</small>}
          </span>
          <UiIcon name="forward" />
        </Link>;
      })}
    </div>
    {!full && cards.length > PREVIEW && <Button variant="plain" density="compact" aria-controls={id}
      aria-label={`${expanded ? 'Show fewer' : 'Show all ' + cards.length} ${title.toLowerCase()}`}
      aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      {expanded ? 'Show fewer' : 'Show all ' + cards.length}
    </Button>}
  </section>;
}

function RunTriage({ summary, run, loading, stale, onRefresh }) {
  const [running, setRunning] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const id = useId();
  const dry = summary.mode === 'dryRun';
  const when = summary.lastPassAt ? new Date(summary.lastPassAt) : null;
  async function start() {
    setRunning(true);
    setFeedback(null);
    try {
      const result = await run();
      if (result?.skipped === 'already_running') setFeedback({ text: 'Triage is already running.', refresh: true });
      else if (result?.skipped) setFeedback({ text: 'Triage didn’t run for this account.', refresh: true });
      else setFeedback({ text: dry ? 'Dry run complete.' : 'Triage complete.' });
    } catch (err) {
      if (!err.signInReason) setFeedback({ text: 'Couldn’t confirm the result. Refresh before running triage again.', refresh: true });
    } finally {
      setRunning(false);
    }
  }
  const counts = dry ? summary.wouldHave : summary.preDone;
  return <div className="life-now-run">
    <div className="life-row">
      <small id={id}>{dry
        ? 'Dry run previews automatic changes. Your decisions in triage still take effect.'
        : 'Running triage can archive email, save drafts and close stale to-dos automatically.'}</small>
      <Button variant="secondary" density="compact" busy={running} disabled={loading || stale}
        aria-describedby={id} onClick={start}>{running ? 'Running…' : 'Run triage'}</Button>
    </div>
    <div role="status">{running ? 'Checking mail and to-dos…' : feedback?.text}</div>
    {feedback?.refresh && <Button variant="plain" density="compact" busy={loading}
      onClick={() => { setFeedback(null); onRefresh(); }}>Refresh queue</Button>}
    {when && <small>Last run {when.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}
      {counts && (dry
        ? ` · Would archive ${counts.archived ?? 0} and close ${counts.closed ?? 0}`
        : ` · ${counts.archived ?? 0} archived · ${counts.closed ?? 0} closed`)}
    </small>}
  </div>;
}

function QueueContent({ t, owner, retry, section }) {
  const { summary, session, loading } = t;
  const cards = session.cards ?? [];
  const pending = cards.filter(pendingDecision);
  const inbox = pending.filter(card => card.kind === 'email');
  const todos = pending.filter(card => card.kind === 'todo');
  const reconnect = summary.mailbox === 'reconnect_needed' && <p role="status" className="life-now-reconnect">
    Reconnect {summary.mailboxName || 'your mailbox'} to archive email.
  </p>;
  if (section !== 'today') {
    const mail = section === 'inbox';
    const list = mail ? inbox : todos;
    return <>
      {mail && reconnect}
      {list.length ? <DecisionList title={TITLES[section]} cards={list} owner={owner} full />
        : <p className="life-muted">No pending {mail ? 'email' : 'to-do'} decisions.</p>}
    </>;
  }
  return <>
    {reconnect}
    {pending.length > 0 ? <div className="life-now-lists">
      <DecisionList title={TITLES.inbox} cards={inbox} owner={owner} />
      <DecisionList title={TITLES.todos} cards={todos} owner={owner} />
    </div> : <p className="life-muted">No pending decisions.{cards.length > 0 && ' You can still review the last run.'}</p>}
    <RunTriage summary={summary} run={t.run} loading={loading} stale={!!t.error} onRefresh={retry} />
  </>;
}

function TriageQueue({ owner, section }) {
  const t = useTriage({ withSession: true });
  const { regionProps, retry } = useRetryRegion(t.refetch, t.loading);
  const enrolled = t.summary?.enrolled;
  const outcome = dataOutcome({
    data: enrolled === false ? false : t.session,
    loading: t.loading,
    error: t.error || !t.session,
    isEmpty: data => data === false,
  });
  return <section aria-label="Triage" className="life-now-queue" {...regionProps}>
    {section === 'today' && <div className="life-row">
      <h3>Triage</h3>
      {!t.needsLogin && t.session?.cards?.length > 0 &&
        <Link className="ds-touch ds-touch--primary" data-density="compact" to={SESSION}>
          Start triage <UiIcon name="forward" />
        </Link>}
    </div>}
    {t.needsLogin ? <TriageLogin signInReason={t.signInReason} onLogin={retry} /> :
      <DataSlot componentId="TriageQueue" regionId="content" name="triage" className="life-now-queue" outcome={outcome}
        placeholder={section === 'today' ? QueueShape : DecisionListShape}
        empty={<p className="life-muted">Triage isn’t set up for this account.</p>}
        refreshFailed={!!t.error}
        refused={<><span>{t.session ? 'Couldn’t refresh triage.' : 'Triage unavailable.'}</span>
          <Button density="compact" variant="plain" onClick={retry}>Retry</Button></>}>
        <QueueContent t={t} owner={owner} retry={retry} section={section} />
      </DataSlot>}
  </section>;
}

export function Now({ onCapture, onCustomize, section = 'today' }) {
  const { enabled } = useLifeFeatures();
  const owner = useLifeUsername();
  const triage = section !== 'focus' && enabled('triage');
  const focus = (section === 'today' || section === 'focus') && enabled('focus') && enabled('goals');
  return <div className="life-now">
    <header className="life-row">
      <h2>{TITLES[section]}</h2>
      {canCapture(enabled) && <Button variant="secondary" density="compact" wrapLabel={false} onClick={onCapture}>
        <UiIcon name="edit" /> Capture
      </Button>}
    </header>
    {triage && <TriageQueue key={owner} owner={owner} section={section} />}
    {focus && <FocusGoals />}
    {!triage && !focus && <section>
      <p>Choose Triage or In focus to see your decisions or goals here.</p>
      <Button density="compact" onClick={onCustomize}>Customize Life</Button>
    </section>}
  </div>;
}
