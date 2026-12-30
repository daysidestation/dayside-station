import { useState } from 'react';
import { SimpleGrid, Stack, Text, Title } from '@mantine/core';
import { SectionCard } from "../../components/index.js";
import { CoverageList } from "./CoverageList.jsx";
import { FollowUpForm } from "./FollowUpForm.jsx";
import { DecisionGoal } from "./DecisionGoal.jsx";
import { MomentCard } from "./MomentCard.jsx";
import { reviewDates, DECISION_KINDS, FOLLOW_UP_QUESTIONS, WORTH_IT, refId, reviewOutcome } from "./reviewText.js";

const textsOf = (review, basis) => (review.responses ?? []).filter((response) => response.basis === basis);
const labelOf = (options, value) => options.find((option) => option.value === value)?.label ?? value;

function Answers({ title, items }) {
  if (!items.length) return null;
  return (
    <SectionCard title={title}>
      <Stack gap="xs">{items.map((item, index) => <Text key={index} style={{ whiteSpace: 'pre-wrap' }}>{item}</Text>)}</Stack>
    </SectionCard>
  );
}

/**
 * A sealed review. Everything is read-only except the follow-up, which is
 * answered once when it is due. `opened` is the body of the open call.
 */
export function SealedReview({ api, opened, onSignedOut }) {
  const [review, setReview] = useState(opened.review);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(null);
  const [notice, setNotice] = useState(null);
  const gone = new Set(opened.unavailable ?? []);
  const followUp = review.followUp ?? {};

  const outcome = reviewOutcome(review);
  const submit = async (answers) => {
    setBusy(true);
    setFailed(null);
    setNotice(null);
    try {
      setReview((await api.followUp(review.id, review.revision, answers)).review);
    } catch (error) {
      if (error?.kind === 'signin') onSignedOut?.();
      else if (error?.kind === 'stale' || error?.kind === 'refused') {
        // Answered on another device, or changed since this page loaded: show what is saved.
        try {
          setReview((await api.load(review.id)).review);
          // The server goes by the due date in the review's zone, whatever this page showed.
          if (error.code === 'not_due') setNotice('This follow-up is not open yet. Nothing was saved.');
        } catch {
          setFailed('Could not save your answers. They are still here. Try again.');
        }
      } else setFailed('Could not save your answers. They are still here. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Stack gap="md">
      <Title order={3}>{review.question}</Title>
      <Text size="sm" c="dimmed">{reviewDates(review.period)}. Sealed.</Text>

      <SimpleGrid cols={{ base: 1, sm: 2 }}>
        <Answers title="From memory" items={textsOf(review, 'memory').map((response) => response.text)} />
        <Answers title="What mattered" items={textsOf(review, 'evidence').map((response) => response.text)} />
      </SimpleGrid>
      {review.kept && <Text size="sm">
        Moments kept from question-based suggestions · {review.kept.model} · From random selection · {review.kept.spread}
      </Text>}

      <details>
        <summary>Moments and source coverage</summary>
        {(review.materials ?? []).length > 0 && (
          <Stack gap="xs" aria-label="Moments shown">
            <Text fw={600}>Moments shown</Text>
            {review.materials.map((material, index) => (
              <MomentCard key={refId(material.ref)} material={material} unavailable={gone.has(index)} readOnly />
            ))}
          </Stack>
        )}
        <CoverageList coverage={review.coverage} />
      </details>

      <Answers title="Moments you added" items={textsOf(review, 'added').map((response) => (
        response.occurredOn ? `${response.text} (${response.occurredOn})` : response.text
      ))} />
      <Answers title="Decisions" items={(review.decisions ?? []).map((decision) => (
        <>{labelOf(DECISION_KINDS, decision.kind)}: {decision.text}{decision.goalId && <> <DecisionGoal goalId={decision.goalId} /></>}</>
      ))} />
      {Number.isFinite(Date.parse(review.letter?.writtenAt)) && (
        <Text size="sm">Written {new Date(review.letter.writtenAt).toLocaleDateString(undefined, { timeZone: review.period.zone, dateStyle: 'long' })}</Text>
      )}
      <Answers title="Letter" items={review.letter?.text ? [review.letter.text] : []} />

      <SectionCard title="Follow-up">
        {outcome && <Text fw={600} mb="sm">{outcome}</Text>}
        {notice && <Text role="alert" size="sm" c="var(--ds-danger)" mb="xs">{notice}</Text>}
        {review.followUpState === 'complete' ? (
          <Stack gap="xs">
            <Text size="sm" c="dimmed">{FOLLOW_UP_QUESTIONS.saw}</Text>
            <Text style={{ whiteSpace: 'pre-wrap' }}>{followUp.saw || 'No answer.'}</Text>
            <Text size="sm" c="dimmed">{FOLLOW_UP_QUESTIONS.affectedDay}</Text>
            <Text style={{ whiteSpace: 'pre-wrap' }}>{followUp.affectedDay || 'No answer.'}</Text>
            <Text size="sm" c="dimmed">{FOLLOW_UP_QUESTIONS.worthIt}</Text>
            <Text>{`${labelOf(WORTH_IT, followUp.worthIt)}.${followUp.worthItNote ? ` ${followUp.worthItNote}` : ''}`}</Text>
            {review.noReturn && <Text size="sm" c="dimmed">Answered more than 30 days after it fell due.</Text>}
          </Stack>
        ) : review.followUpState === 'due' ? (
          <Stack gap="sm">
            {review.noReturn && <Text size="sm" c="dimmed">This follow-up is more than 30 days past its date. It can still be answered.</Text>}
            <FollowUpForm onSubmit={submit} busy={busy} error={failed} />
          </Stack>
        ) : (
          <Text>{`The follow-up opens on ${followUp.dueOn}.`}</Text>
        )}
      </SectionCard>
    </Stack>
  );
}
