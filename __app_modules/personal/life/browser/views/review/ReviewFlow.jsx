import { useEffect, useState } from 'react';
import { Button, Group, NativeSelect, Stack, Text, TextInput, Textarea, Title } from '@mantine/core';
import { CoverageList } from "./CoverageList.jsx";
import { DecisionGoal } from "./DecisionGoal.jsx";
import { MomentCard } from "./MomentCard.jsx";
import { reviewDates, DECISION_KINDS, NOTES_REASONS, STEPS, refId } from "./reviewText.js";

const decisionFields = ({ kind, text, goalId }) => ({ kind, text, ...(goalId ? { goalId } : {}) });
const textsOf = (review, basis) => (review.responses ?? []).filter((response) => response.basis === basis);
const clampStep = (cursor) => (Number.isInteger(cursor) && cursor >= 1 && cursor <= STEPS.length ? cursor : 1);

/** The editable text of a review, taken from what the server holds. */
function draftOf(review) {
  return {
    memory: textsOf(review, 'memory').map((response) => response.text).join('\n\n'),
    evidence: textsOf(review, 'evidence').map((response) => response.text).join('\n\n'),
    added: textsOf(review, 'added').map((response) => ({ text: response.text, occurredOn: response.occurredOn ?? '' })),
    decisions: (review.decisions ?? []).map(decisionFields),
    letter: review.letter?.text ?? '',
    rulings: {},
  };
}

/** One save: every section the review may accept right now, and the step to resume at. */
function patchOf(review, draft, cursor) {
  const materials = review.materials ?? [];
  const frozen = materials.length > 0;
  const memory = draft.memory.trim();
  const patch = { cursor };
  // Memory is sent only while it can still change: before any moment is shown.
  if (!frozen) patch.memory = memory ? [memory] : [];
  if (frozen || memory) {
    patch.materials = materials.map((material) => {
      const ruling = draft.rulings[refId(material.ref)];
      return { ref: material.ref, kept: ruling?.kept ?? material.kept, correction: (ruling?.correction ?? material.correction ?? '').trim() };
    });
    const evidence = draft.evidence.trim();
    patch.evidence = evidence ? [{ text: evidence }] : [];
    patch.added = draft.added.filter((item) => item.text.trim()).map((item) => ({
      text: item.text.trim(), ...(item.occurredOn.trim() ? { occurredOn: item.occurredOn.trim() } : {}),
    }));
  }
  patch.decisions = draft.decisions.filter((item) => item.text.trim()).map((item) => decisionFields({ ...item, text: item.text.trim() }));
  const letter = draft.letter.trim();
  patch.letter = letter ? { text: letter } : null;
  return patch;
}

/**
 * Steps 1 to 4 of a draft review. Every step change saves, so the review can
 * be left at any step and picked up on any device. `opened` is the body of the
 * open call: { review, unavailable, notes }.
 */
export function ReviewFlow({ api, opened, onSealed, onClose, onSignedOut }) {
  const [review, setReview] = useState(opened.review);
  const [unavailable, setUnavailable] = useState(opened.unavailable ?? []);
  const [notes, setNotes] = useState(opened.notes ?? null);
  const [draft, setDraft] = useState(() => draftOf(opened.review));
  const [step, setStep] = useState(() => clampStep(opened.review.cursor));
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);
  const [failed, setFailed] = useState(null);

  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event) => {
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const edit = (changes) => {
    setDirty(true);
    setDraft((current) => ({ ...current, ...changes }));
  };
  const editItem = (list, index, changes) => edit({ [list]: draft[list].map((item, i) => (i === index ? { ...item, ...changes } : item)) });
  const removeItem = (list, index) => edit({ [list]: draft[list].filter((_, i) => i !== index) });

  const adopt = (fresh) => {
    setDirty(false);
    setReview(fresh.review);
    setUnavailable(fresh.unavailable ?? []);
    setNotes(fresh.notes ?? null);
    setDraft(draftOf(fresh.review));
    setStep(clampStep(fresh.review.cursor));
  };

  const run = async (action) => {
    setBusy(true);
    setNotice(null);
    setFailed(null);
    try {
      await action();
    } catch (error) {
      if (error?.kind === 'signin') onSignedOut?.();
      else if (error?.kind === 'stale') {
        try {
          adopt(await api.load(review.id));
          setNotice('This review was changed on another device. The saved version is shown.');
        } catch {
          setFailed('This review was changed on another device and could not be reloaded. Go back to the list and open it again.');
        }
      } else if (error?.code === 'load_limit') setFailed('This review has loaded moments 20 times, which is the limit. The moments already shown are still here.');
      else if (error?.kind === 'refused') setFailed('That change was not accepted. Your text is still here.');
      else if (error?.during === 'moments') setFailed('Moments could not be loaded. Your answer is saved. Try again.');
      else setFailed('Could not save. Your text is still here. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const save = async (cursor) => {
    const saved = (await api.save(review.id, review.revision, patchOf(review, draft, cursor))).review;
    setDirty(false);
    setReview(saved);
    return saved;
  };
  const showMoments = async (current) => {
    let result;
    try {
      result = await api.moments(current.id, current.revision);
    } catch (error) {
      // The save before this call went through, so the message must not say it failed.
      if (error?.kind === 'failed') error.during = 'moments';
      throw error;
    }
    setReview(result.review);
    setNotes(result.notes ?? null);
  };

  const goTo = (next) => run(async () => {
    const saved = await save(next);
    // Moments load once on the way into step 2. After that, more are shown on request.
    if (next === 2 && (saved.materials ?? []).length === 0 && (saved.loads ?? []).length === 0) await showMoments(saved);
    setStep(next);
  });
  const more = () => run(async () => { await showMoments(await save(2)); });
  const leave = () => run(async () => { await save(step); onClose?.(); });
  const seal = () => run(async () => {
    const saved = await save(STEPS.length);
    onSealed((await api.seal(saved.id, saved.revision)).review);
  });

  const materials = review.materials ?? [];
  const frozen = materials.length > 0;
  const gone = new Set(unavailable);
  const canContinue = step !== 1 || frozen || Boolean(draft.memory.trim());

  return (
    <Stack gap="md">
      <Title order={3}>{review.question}</Title>
      <Text size="sm" c="dimmed">{reviewDates(review.period)}</Text>
      <Text fw={600}>{`Step ${step} of ${STEPS.length}: ${STEPS[step - 1]}`}</Text>
      {notice && <Text role="status" size="sm">{notice}</Text>}
      {failed && <Text role="alert" size="sm" c="var(--ds-danger)">{failed}</Text>}

      <fieldset disabled={busy} style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}>
        {step === 1 && (
          <Textarea label="Your answer from memory" rows={8} readOnly={frozen} value={draft.memory}
            description={frozen
              ? 'This answer is kept as you wrote it, because moments have been shown since.'
              : 'Answer before looking at anything. No moments are shown until this is saved.'}
            onChange={(event) => edit({ memory: event.currentTarget.value })} />
        )}

        {step === 2 && (
          <Stack gap="md">
            <CoverageList coverage={review.coverage} />
            {notes && notes.offered === false && <Text size="sm" c="dimmed">{NOTES_REASONS[notes.reason] ?? NOTES_REASONS.unavailable}</Text>}
            {materials.length === 0 && <Text size="sm">No moments could be shown for this period.</Text>}
            {materials.map((material, index) => (
              <MomentCard key={refId(material.ref)} material={material} ruling={draft.rulings[refId(material.ref)]}
                unavailable={gone.has(index)}
                onChange={(ruling) => edit({ rulings: { ...draft.rulings, [refId(material.ref)]: ruling } })} />
            ))}
            <Group><Button variant="default" disabled={busy} onClick={more}>Show more moments</Button></Group>
            <Textarea label="What mattered" rows={5} value={draft.evidence}
              onChange={(event) => edit({ evidence: event.currentTarget.value })} />
            {draft.added.map((item, index) => (
              <Group key={index} align="flex-end" wrap="wrap">
                <Textarea label={`Missing moment ${index + 1}`} rows={2} style={{ flex: 1, minWidth: 240 }} value={item.text}
                  onChange={(event) => editItem('added', index, { text: event.currentTarget.value })} />
                <TextInput label={`About when ${index + 1}`} value={item.occurredOn}
                  onChange={(event) => editItem('added', index, { occurredOn: event.currentTarget.value })} />
                <Button variant="subtle" aria-label={`Remove missing moment ${index + 1}`} onClick={() => removeItem('added', index)}>Remove</Button>
              </Group>
            ))}
            <Group><Button variant="default" onClick={() => edit({ added: [...draft.added, { text: '', occurredOn: '' }] })}>Add a missing moment</Button></Group>
          </Stack>
        )}

        {step === 3 && (
          <Stack gap="md">
            <Text size="sm" c="dimmed">Keep, change, release or remember something, or continue without a decision. Linking a goal leaves your plan unchanged and creates no tasks.</Text>
            {draft.decisions.map((item, index) => (
              <Group key={index} align="flex-end" wrap="wrap">
                <NativeSelect label={`Kind ${index + 1}`} data={DECISION_KINDS} value={item.kind}
                  onChange={(event) => editItem('decisions', index, { kind: event.currentTarget.value })} />
                <Textarea label={`Decision ${index + 1}`} rows={2} style={{ flex: 1, minWidth: 240 }} value={item.text}
                  onChange={(event) => editItem('decisions', index, { text: event.currentTarget.value })} />
                <Button variant="subtle" aria-label={`Remove decision ${index + 1}`} onClick={() => removeItem('decisions', index)}>Remove</Button>
                {item.text.trim() && <DecisionGoal goalId={item.goalId}
                  onChange={goalId => editItem('decisions', index, { goalId })} />}
              </Group>
            ))}
            <Group><Button variant="default" onClick={() => edit({ decisions: [...draft.decisions, { kind: 'keep', text: '' }] })}>Add a decision</Button></Group>
          </Stack>
        )}

        {step === 4 && (
          <Stack gap="md">
            <Textarea label="Letter (optional)" rows={8} value={draft.letter}
              description="What brought you here? Where do you stand today? What do you want to carry forward?"
              onChange={(event) => edit({ letter: event.currentTarget.value })} />
            <Text size="sm" c="dimmed">Sealing makes the review read-only. A follow-up opens 30 days later.</Text>
            <Group><Button disabled={busy} onClick={seal}>Seal review</Button></Group>
          </Stack>
        )}

      </fieldset>
      {dirty && <Text size="sm" c="dimmed">Save before leaving this tab. Changing steps also saves your work.</Text>}
      <Group justify="space-between">
        <Group gap="xs">
          {step > 1 && <Button variant="default" disabled={busy} onClick={() => goTo(step - 1)}>Back</Button>}
          {step < STEPS.length && <Button disabled={busy || !canContinue} onClick={() => goTo(step + 1)}>Continue</Button>}
        </Group>
        <Button variant="subtle" disabled={busy} onClick={leave}>Save and close</Button>
      </Group>
    </Stack>
  );
}
