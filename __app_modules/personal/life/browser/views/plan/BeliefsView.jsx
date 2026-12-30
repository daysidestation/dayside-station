import { useId, useState } from 'react';
import { localDateKey } from '@/lib/calendarDay.js';
import { Stack, Group, Progress, TextInput, Select } from '@mantine/core';
import './Plan.scss';
import { Button as FormButton, Sheet, StateMessage, SubmitButton, createAppLogger, useSheetSubmission } from '@/lib/ui';
import { useBeliefs } from "../../hooks/useLifePlan.js";
import { beliefConfidenceColor } from "../../theme/semantics.js";
import { LifePage, LoadingState, ErrorState } from "../../components/index.js";
import { formatDate } from "../../lib/format.js";
import { PlanCreateSheet } from "./PlanCreateSheet.jsx";

const logger = createAppLogger('life').child('belief-evidence');

function BeliefEvidenceSheet({ beliefId, onClose, addEvidence }) {
  const [type, setType] = useState('confirmation');
  const [note, setNote] = useState('');
  const { submit, saving, failure } = useSheetSubmission(onClose, error => {
    logger.warn('submit.failed', { beliefId, error: error?.message });
  });
  const save = () => addEvidence(beliefId, { type, note, date: localDateKey() });

  return (
    <Sheet open onClose={onClose} title="Add Evidence">
      <Stack component="form" aria-label="Add Evidence" gap="sm" onSubmit={event => submit(event, save, Boolean(type))}>
        {failure && (
          <StateMessage state="error" role="alert" title="Couldn't add evidence" detail={failure.message} />
        )}
        <Select
          label="Type"
          data={[
            { value: 'confirmation', label: 'Confirmation' },
            { value: 'disconfirmation', label: 'Disconfirmation' },
            { value: 'spurious', label: 'Spurious' },
          ]}
          value={type}
          onChange={setType}
          disabled={saving}
          allowDeselect={false}
          comboboxProps={{ withinPortal: false }}
          data-autofocus
        />
        <TextInput label="Note" value={note} onChange={event => setNote(event.currentTarget.value)} disabled={saving} />
        <Group justify="flex-end">
          <FormButton density="compact" variant="secondary" onClick={onClose}>Cancel</FormButton>
          <SubmitButton density="compact" pending={saving}>
            {saving ? 'Submitting…' : 'Submit'}
          </SubmitButton>
        </Group>
      </Stack>
    </Sheet>
  );
}

function EvidenceTimeline({ history = [] }) {
  if (history.length === 0) return <p className="life-plan__note">No evidence yet</p>;

  const older = history.slice(0, -5).reverse();
  const recent = history.slice(-5).reverse();
  const renderEntries = (entries, offset) => entries.map((e, i) => (
    <div className="life-plan__log" key={offset + i}>
      <strong>{e.type}</strong>
      <time className="life-plan__note">{formatDate(e.date) || 'Undated'}</time>
      {e.note && <p>{e.note}</p>}
    </div>
  ));

  return (
    <Stack gap={4}>
      {renderEntries(recent, older.length)}
      {older.length > 0 ? (
        <details>
          <summary>Show {older.length} older {older.length === 1 ? 'entry' : 'entries'}</summary>
          <Stack gap={4}>{renderEntries(older, 0)}</Stack>
        </details>
      ) : null}
    </Stack>
  );
}

function BeliefCreateSheet({ onClose, createBelief }) {
  const [ifHypothesis, setIfHypothesis] = useState('');
  const [thenOutcome, setThenOutcome] = useState('');
  const valid = Boolean(ifHypothesis.trim() && thenOutcome.trim());
  const save = () => createBelief({ if_hypothesis: ifHypothesis.trim(), then_outcome: thenOutcome.trim() });

  return (
    <PlanCreateSheet noun="belief" onClose={onClose} save={save} valid={valid}>
      <TextInput
        label="If I…"
        placeholder="practice piano every morning"
        required
        data-autofocus
        value={ifHypothesis}
        onChange={(e) => setIfHypothesis(e.currentTarget.value)}
      />
      <TextInput
        label="…then"
        placeholder="I'll be recital-ready by spring"
        required
        value={thenOutcome}
        onChange={(e) => setThenOutcome(e.currentTarget.value)}
      />
    </PlanCreateSheet>
  );
}

export function BeliefsView({ username }) {
  const { beliefs, loading, error, refetch, addEvidence, createBelief } = useBeliefs(username);
  const beliefDescriptionPrefix = useId();
  const [addingTo, setAddingTo] = useState(null);
  const [creating, setCreating] = useState(false);
  const close = () => setCreating(false);

  const hasBeliefs = beliefs.length > 0;
  const initialLoading = loading && !hasBeliefs;
  const readError = error && <ErrorState label="Beliefs" error={error} onRetry={refetch} />;
  const actions = (!initialLoading && !error) || creating
    ? <FormButton bare className="life-primary" onClick={() => setCreating(true)}>Add belief</FormButton> : undefined;
  let content;
  if (initialLoading) content = <LoadingState />;
  else if (error && !hasBeliefs) content = readError;
  else content = (
    <div className="life-plan">
      {readError}
      {!hasBeliefs && <p className="life-muted">No beliefs defined yet. What do you expect to happen when you change one habit?</p>}
      {beliefs.map(b => {
        const effectiveConf = b.effective_confidence ?? b.confidence ?? 0;
        const statementId = `${beliefDescriptionPrefix}-statement-${b.id}`;
        const outcomeId = `${beliefDescriptionPrefix}-outcome-${b.id}`;
        return (
          <article key={b.id} className="life-plan__entry">
            <div className="life-plan__row">
              <div className="life-plan__name">
                <strong id={statementId}>If {b.if}</strong>
                {b.then && <p id={outcomeId}>Then {b.then}</p>}
                <small className="life-muted">{[b.state, b.foundational && 'foundational'].filter(Boolean).join(' · ')}</small>
              </div>
              <div className="life-plan__measure">
                <small>Confidence {Math.round(effectiveConf * 100)}%</small>
                <Progress value={effectiveConf * 100} color={beliefConfidenceColor(effectiveConf)}
                  size="sm" aria-label={`Confidence for belief: If ${b.if}`} />
              </div>
            </div>
            <EvidenceTimeline history={b.evidence_history} />
            <FormButton bare className="life-action"
              aria-describedby={b.then ? `${statementId} ${outcomeId}` : statementId}
              onClick={() => setAddingTo(b.id)}>
              Add Evidence
            </FormButton>
          </article>
        );
      })}
    </div>
  );

  return (
    <>
      <LifePage title="Beliefs" actions={actions} scrollReady={hasBeliefs || (!initialLoading && !error)}>
        {content}
      </LifePage>
      {creating && <BeliefCreateSheet createBelief={createBelief} onClose={close} />}
      {addingTo && <BeliefEvidenceSheet beliefId={addingTo} addEvidence={addEvidence} onClose={() => setAddingTo(null)} />}
    </>
  );
}
