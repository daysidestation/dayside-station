import { useLifeFeatures } from '../../../hooks/useLifeFeatures.js';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Group, Text } from '@mantine/core';
import { Link, useLocation } from 'react-router-dom';
import { IconAlertCircle, IconCircleCheck } from '@tabler/icons-react';
import { Button, DataSlot, dataOutcome, useRetryRegion } from '@/lib/ui';
import { useTriage } from "../../../hooks/useTriage.js";
import { useLifeUsername } from "../../../hooks/useLifeUser.js";
import { TriageCardShape } from '../NowShapes.jsx';
import { TriageLogin } from './TriageLogin.jsx';
import { pendingDecision } from './decisions.js';
import getLogger from "../../../../../../../frontend/src/lib/logging/Logger.js";
import { StepStrip } from "./StepStrip.jsx";
import { TriageCard, DRY_RUN_NOTE } from "./TriageCard.jsx";

const BUSY_LINE = 'Triage is updating — try again in a moment.';
const FAILED_REASONS = {
  mailbox_permission_missing: 'The mailbox needs reconnecting before this can be done.',
  mailbox_unavailable: "The mailbox isn't reachable right now.",
  task_destination_unavailable: "There's no single list to put the new todo in.",
};

// A preview may pick the first decision, never supply its content. Keep the
// selected step together so the progress strip still counts every open card.
function startWith(session, cardId) {
  const cards = session?.cards ?? [];
  const steps = session?.steps ?? [];
  const urgent = steps.some(step => step.id === 'urgent');
  const stepOf = card => card.kind === 'recap' ? 'recap' : urgent && card.urgent ? 'urgent' : card.step;
  const pick = cardId && cards.find(card => card.cardId === cardId && pendingDecision(card));
  if (!pick || pick === cards[0]) return { cards, steps, stepOf, missing: cardId && !pick };
  const first = stepOf(pick);
  return {
    cards: [pick, ...cards.filter(card => card !== pick && stepOf(card) === first),
      ...cards.filter(card => stepOf(card) !== first)],
    steps: [...steps.filter(step => step.id === first), ...steps.filter(step => step.id !== first)],
    stepOf,
  };
}

/**
 * The guided triage session at /life/now/triage: one card at a time, a step strip and
 * progress bar, choices with the suggested one marked, a reply copilot, free text + voice,
 * the recap with its action log and undo, and the owner's resolve for in-doubt cards.
 */
export function TriageSessionView() {
  const owner = useLifeUsername();
  const pick = useLocation().state?.triage;
  return <Session key={owner} cardId={owner && owner === pick?.owner ? pick.cardId : null} />;
}

function Session({ cardId }) {
  const { home } = useLifeFeatures();
  const logger = useMemo(() => getLogger().child({ component: 'triage-session' }), []);
  const t = useTriage({ withSession: true });
  const { session, summary, needsLogin, signInReason } = t;
  const queue = useMemo(() => startWith(session, cardId), [session, cardId]);
  const { regionProps, retry } = useRetryRegion(t.refetch, t.loading);

  const [cards, setCards] = useState([]);
  const [idx, setIdx] = useState(0);
  const [tally, setTally] = useState({ answered: 0, skipped: 0 });
  const [notice, setNotice] = useState(null); // { text, retry?, retryChoice?, tone? }
  const [text, setText] = useState('');
  const [pending, setPending] = useState(null); // a choice waiting for the owner's text (shrink)
  const [focusKey, setFocusKey] = useState(null);
  const [highlightSend, setHighlightSend] = useState(false);
  const [busy, setBusy] = useState(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    logger.info('triage.session.mounted');
    return () => { mounted.current = false; logger.debug('triage.session.unmounted'); };
  }, [logger]);

  useEffect(() => {
    if (needsLogin) logger.info('triage.login.required');
  }, [needsLogin, logger]);

  // A fresh session (first load, or after signing in) restarts the walk through its cards.
  useLayoutEffect(() => {
    if (!session) return;
    setCards(queue.cards);
    setIdx(0);
    setTally({ answered: 0, skipped: 0 });
    setNotice(queue.missing ? { text: 'The selected item is no longer pending.' } : null);
    logger.debug('triage.session.loaded', { cards: session.cards?.length ?? 0, total: session.total, done: session.done });
  }, [session, queue, logger]);

  const card = cards[idx] ?? null;
  const resetAnswer = () => { setText(''); setPending(null); setFocusKey(null); setHighlightSend(false); };

  const advance = (counted) => {
    resetAnswer();
    setTally((s) => (counted ? { ...s, answered: s.answered + 1 } : { ...s, skipped: s.skipped + 1 }));
    setIdx((i) => i + 1);
  };
  const replaceCard = (next) => {
    if (!next) return;
    setCards((list) => list.map((c) => (c.cardId === next.cardId ? { ...c, ...next } : c)));
  };

  const handleError = (err, retry, current, choice) => {
    const code = err?.code ?? null;
    logger.warn('triage.card.error', { cardId: current?.cardId ?? null, code, status: err?.status ?? null });
    if (err?.signInReason) return; // the login screen takes the card's place
    if (code === 'pass_running' || code === 'busy') { setNotice({ text: BUSY_LINE, retry, retryChoice: choice }); return; }
    if (code === 'answer_in_doubt') { replaceCard({ ...current, status: 'applying', applying: true }); return; }
    if (code === 'card_not_open' || code === 'card_not_found') {
      advance(false);
      setNotice({ text: 'Already handled elsewhere — moved on.' });
      return;
    }
    setNotice({ text: "That didn't go through — the card is still here.", retry, retryChoice: choice, tone: 'error' });
  };

  const handleOutcome = (r, current, choice) => {
    const outcome = r?.outcome ?? 'failed';
    if (outcome === 'skipped_by_owner') {
      logger.info('triage.card.skipped', { kind: current.kind });
      advance(false);
      return;
    }
    logger.info('triage.card.answered', { kind: current.kind, choice: choice ?? null, outcome });
    if (outcome === 'applied') { advance(true); return; }
    if (outcome === 'conflict') { advance(true); setNotice({ text: 'This changed since — skipped' }); return; }
    if (outcome === 'draft_updated') {
      replaceCard(r.card);
      resetAnswer();
      setNotice({ text: 'Draft updated — check it, then Send.' });
      return;
    }
    if (outcome === 'reopened') { replaceCard({ ...(r.card ?? current), applying: false, status: 'open' }); return; }
    if (outcome === 'skipped') {
      if (r.interpreted === 'send') { setHighlightSend(true); return; }
      if (r.needsText) {
        setPending('shrink');
        setFocusKey(`${current.cardId}:${Date.now()}`);
        return;
      }
      setNotice({ text: "Didn't catch that — tap a choice or say it another way." });
      return;
    }
    if (r?.inDoubt) { replaceCard({ ...current, ...(r.card ?? {}), status: 'applying', applying: true }); return; }
    setNotice({ text: FAILED_REASONS[r?.reason] ?? "That didn't go through — the card is still here.", tone: 'error' });
  };

  const perform = useCallback(async (current, choice, fn) => {
    const attempt = async () => {
      setBusy(true);
      setNotice(null);
      try {
        const r = await fn();
        if (mounted.current) handleOutcome(r, current, choice);
      } catch (err) {
        if (mounted.current) handleError(err, attempt, current, choice);
      } finally {
        if (mounted.current) setBusy(false);
      }
    };
    return attempt();
  // handleOutcome/handleError only touch state setters and the logger
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [logger]);

  if (needsLogin) {
    return (
      <SessionLayout regionProps={regionProps}>
        <TriageLogin signInReason={signInReason} onLogin={() => t.refetch()} />
      </SessionLayout>
    );
  }
  const outcome = dataOutcome({
    data: summary?.enrolled === false ? false : session,
    loading: t.loading, error: t.error || !session, isEmpty: data => data === false,
  });

  const { steps, stepOf } = queue;
  const total = session?.total ?? cards.length;
  const position = (session?.done ?? 0) + idx + 1;
  const stepId = card ? stepOf(card) : null;
  const stepPos = card ? idx - cards.findIndex((c) => stepOf(c) === stepId) + 1 : 0;

  const onChoice = (choice) => perform(card, choice, () => t.answer(card.cardId, { choice }));
  const onSend = (body) => perform(card, 'send', () => t.answer(card.cardId, body ? { choice: 'send', draft: { body } } : { choice: 'send' }));
  const onDraftChange = () => setNotice((current) => current?.retryChoice === 'send' ? null : current);
  const onSubmitText = (said) => {
    const body = pending ? { choice: pending, text: said } : { text: said };
    return perform(card, pending ?? null, () => t.answer(card.cardId, body));
  };
  const onSkip = () => perform(card, 'skip', async () => {
    await t.skip(card.cardId);
    return { outcome: 'skipped_by_owner' };
  });
  const onResolve = (happened) => perform(card, happened ? 'resolve_yes' : 'resolve_no', () => t.resolve(card.cardId, happened));

  return (
    <SessionLayout regionProps={regionProps}>
      <DataSlot componentId="TriageSessionView.Session" regionId="TriageCard" name="triage session" className="life-triage__progress" outcome={outcome}
        placeholder={TriageCardShape} refreshFailed={!!t.error}
        empty={<Text c="var(--ds-text-mid)">Triage isn&apos;t set up for this person.</Text>}
        refused={<Group gap="var(--ds-space-sm)">
          <IconAlertCircle size={16} color="var(--ds-text-mid)" />
          <Text fz="var(--ds-type-detail)" c="var(--ds-text-mid)">
            {session ? 'Couldn’t refresh triage.' : 'Triage unavailable'}
          </Text>
          <Button variant="plain" density="compact" onClick={retry}>retry</Button>
        </Group>}>
        {summary?.mode === 'dryRun' && card && card.kind !== 'recap' && <Text fz="var(--ds-type-label)" c="var(--ds-text-mid)">{DRY_RUN_NOTE}</Text>}
        <StepStrip steps={steps} currentStep={card ? stepId : null} stepPos={stepPos} position={card ? position : total} total={total} />
        {notice && (
          <Group gap="var(--ds-space-sm)" justify="space-between" wrap="nowrap" className={`life-triage__notice${notice.tone === 'error' ? ' life-triage__notice--error' : ''}`} role="status">
            <Text fz="var(--ds-type-detail)">{notice.text}</Text>
            {notice.retry && <Button variant="plain" density="compact" className="life-triage__retry" onClick={notice.retry} disabled={busy}>Try again</Button>}
          </Group>
        )}
        {card ? (
          <TriageCard
            key={card.cardId}
            card={card}
            mode={summary?.mode}
            busy={busy}
            text={text}
            onTextChange={setText}
            onSubmitText={onSubmitText}
            prompt={pending === 'shrink' ? "What's the smaller next step?" : null}
            focusKey={focusKey}
            highlightSend={highlightSend}
            onChoice={onChoice}
            onSend={onSend}
            onDraftChange={onDraftChange}
            onSkip={onSkip}
            onResolve={onResolve}
            onUndo={(entryId) => t.undo(entryId)}
            onLoadLog={(options) => t.log(7, options)}
            wouldHave={summary?.wouldHave ?? null}
          />
        ) : (
          <article className="life-triage__card life-triage__card--end">
            <Group gap="var(--ds-space-sm)"><IconCircleCheck size={20} color="var(--ds-success)" /><Text fw={600}>All done for now.</Text></Group>
            <Text fz="var(--ds-type-detail)" c="var(--ds-text-mid)">
              {tally.answered} answered{tally.skipped ? ` · ${tally.skipped} skipped for later` : ''}
            </Text>
            <Link to={home === '/life/now/triage' ? '/' : home}
              className="life-action life-triage__end-action ds-touch-target">{home === '/life/now' ? 'Back to Now' : home === '/life/now/triage' ? 'Done' : 'Back to Life'}</Link>
          </article>
        )}
      </DataSlot>
    </SessionLayout>
  );
}

function SessionLayout({ regionProps, children }) {
  return (
    <section className="life-triage" aria-label="Triage session" {...regionProps}>
      <SessionHeader />
      {children}
    </section>
  );
}

function SessionHeader() {
  const { home } = useLifeFeatures();
  const day = new Date().toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  return (
    <Group justify="space-between" align="center" wrap="nowrap">
      <div>
        <h2>Triage</h2>
        <Text fz="var(--ds-type-label)" c="var(--ds-text-mid)">{day}</Text>
      </div>
      <Link to={home === '/life/now/triage' ? '/' : home} className="life-action ds-touch-target">Stop for now</Link>
    </Group>
  );
}

export default TriageSessionView;
