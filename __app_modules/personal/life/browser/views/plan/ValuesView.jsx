import { useState, useCallback, useMemo, useRef } from 'react';
import { TextInput } from '@mantine/core';
import { Button, Callout } from '@/lib/ui';
import { useLifeFeatures } from '../../hooks/useLifeFeatures.js';
import { PlanReadSlot } from './PlanReadSlot.jsx';
import { ValuesShape } from './PlanShapes.jsx';
import './Plan.scss';
import { IconArrowUp, IconArrowDown } from '@tabler/icons-react';
import { useLifePlan } from "../../hooks/useLifePlan.js";
import { LifePage } from "../../components/index.js";
import { humanize } from "../../lib/format.js";
import { PlanCreateSheet } from "./PlanCreateSheet.jsx";
import { useLifeUsername } from "../../hooks/useLifeUser.js";
import { useLifePlanSubmission } from "../../hooks/LifePlanSubmissionContext.jsx";


function ValueCreateSheet({ onClose, createValue, getFallbackFocusTarget }) {
  const [name, setName] = useState('');
  return (
    <PlanCreateSheet noun="value" onClose={onClose} save={() => createValue({ name: name.trim() })} valid={Boolean(name.trim())} getFallbackFocusTarget={getFallbackFocusTarget}>
      <TextInput
        label="Value"
        placeholder="What principle guides you?"
        required
        data-autofocus
        value={name}
        onChange={(e) => setName(e.currentTarget.value)}
      />
    </PlanCreateSheet>
  );
}

export function ValuesView({ username }) {
  const { enabled } = useLifeFeatures();
  const headingRef = useRef(null);
  const contextUsername = useLifeUsername();
  const { plan, loading, error, readError, refetch, reorderValue, createValue } = useLifePlan(username);
  const { pending, run } = useLifePlanSubmission();
  const submissionKey = `${username || contextUsername || ''}:values`;
  const valuesPending = pending.has(submissionKey);

  const values = useMemo(() => plan?.values || [], [plan?.values]);

  const [opened, setOpened] = useState(false);
  const close = () => setOpened(false);
  const saveValue = useCallback(value => run(submissionKey, () => createValue(value)), [createValue, run, submissionKey]);

  const moveValue = useCallback(async (index, direction) => {
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= values.length) return;

    try {
      await reorderValue({
        valueId: values[index].id,
        neighborId: values[targetIndex].id,
        direction: direction < 0 ? 'up' : 'down',
      });
    } catch {
      // The plan hook exposes the reorder error to this view.
    }
  }, [values, reorderValue]);

  const actions = plan || opened
    ? <Button density="compact" disabled={valuesPending} onClick={() => setOpened(true)}>Add value</Button> : undefined;
  const content = (
    <div className="life-plan">
      {error && !readError && <Callout tone="danger"><strong>Couldn’t reorder values</strong> {error}</Callout>}
      {valuesPending && <p role="status">Saving value changes…</p>}
      {!values.length && <p className="life-muted">No values defined yet. Which principle guides your hardest decisions?</p>}
      {values.map((v, i) => (
        <section key={v.id} className="life-plan__entry life-plan__row">
          <span className="life-plan__rank">{v.rank || i + 1}</span>
          <div className="life-plan__name">
            <strong>{v.name}</strong> {v.alignment && <small className="life-muted">{v.alignment}</small>}
            {v.description && <p>{v.description}</p>}
            {enabled('beliefs') && v.justified_by?.length > 0 && (
              <p className="life-plan__note">Supported by {v.justified_by.map(ref =>
                humanize(typeof ref === 'string' ? ref : ref?.belief)).join(' · ')}</p>
            )}
            {v.conflicts_with?.length > 0 && (
              <p className="life-plan__note">Conflicts with {v.conflicts_with.map(humanize).join(' · ')}</p>
            )}
          </div>
          <div className="life-plan__tools">
            <Button variant="plain" density="compact" aria-label={`Move ${v.name} up`}
              disabled={valuesPending || i === 0} onClick={() => run(submissionKey, () => moveValue(i, -1))}>
              <IconArrowUp size={18} />
            </Button>
            <Button variant="plain" density="compact" aria-label={`Move ${v.name} down`}
              disabled={valuesPending || i === values.length - 1} onClick={() => run(submissionKey, () => moveValue(i, 1))}>
              <IconArrowDown size={18} />
            </Button>
          </div>
        </section>
      ))}
    </div>
  );

  return (
    <>
      <LifePage title="Values" titleRef={headingRef} actions={actions} scrollReady={Boolean(plan)}>
        <PlanReadSlot componentId="ValuesView" regionId="Values" label="Values" data={plan} loading={loading} error={readError} refetch={refetch} placeholder={ValuesShape}>
          {content}
        </PlanReadSlot>
      </LifePage>
      {opened && <ValueCreateSheet createValue={saveValue} onClose={close} getFallbackFocusTarget={() => headingRef.current} />}
    </>
  );
}
