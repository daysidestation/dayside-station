import { useLayoutEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Stack, Group, Textarea } from '@mantine/core';
import { Button, Callout, SubmitButton, useSheetSubmission } from '@/lib/ui';
import { useLifePlan } from "../../hooks/useLifePlan.js";
import { LifePage } from "../../components/index.js";
import { formatDate, humanize } from "../../lib/format.js";

import { useLifeFeatures } from '../../hooks/useLifeFeatures.js';
import { PlanReadSlot } from './PlanReadSlot.jsx';
import { PurposeShape } from './PlanShapes.jsx';
import './Plan.scss';

export function PurposeView({ username }) {
  const navigate = useNavigate();
  const { enabled } = useLifeFeatures();
  const { plan, loading, error, refetch, setPurpose } = useLifePlan(username);
  const [editVisit, setEditVisit] = useState(null);
  const [draft, setDraft] = useState('');
  // A read refusal also withdraws the statement copied into the editor.
  if (!plan && editVisit) {
    setEditVisit(null);
    setDraft('');
  }
  const validDraft = Boolean(draft.trim());
  const [submittedVisit, setSubmittedVisit] = useState(null);
  const { run: submit, saving, failure } = useSheetSubmission(null);
  const pendingHere = saving && submittedVisit === editVisit;
  const saveError = submittedVisit === editVisit ? failure : null;
  const editButton = useRef(null);
  const editor = useRef(null);
  const returnFocus = useRef(false);

  useLayoutEffect(() => {
    if (editVisit || loading || !returnFocus.current) return;
    returnFocus.current = false;
    const button = editButton.current;
    if (button && button.ownerDocument.activeElement === button.ownerDocument.body) button.focus();
  }, [editVisit, loading]);

  const purpose = plan?.purpose;

  const startEdit = () => {
    setDraft(purpose?.statement || '');
    setEditVisit({});
  };

  const cancelEdit = () => {
    returnFocus.current = true;
    setEditVisit(null);
  };

  const saveEdit = () => {
    const submittedEditor = editor.current;
    return submit(() => {
      setSubmittedVisit(editVisit);
      return setPurpose(draft.trim());
    }, {
      valid: Boolean(submittedEditor) && validDraft,
      onSuccess: () => {
        if (editor.current === submittedEditor) {
          returnFocus.current = submittedEditor.contains(submittedEditor.ownerDocument.activeElement);
        }
        setEditVisit(current => current === editVisit ? null : current);
      },
    });
  };

  const actions = !editVisit && plan && (
    <Button ref={editButton} density="compact" variant={purpose?.statement ? 'plain' : 'primary'}
      aria-label="Edit purpose" data-testid="edit" onClick={startEdit}>
      {purpose?.statement ? 'Edit purpose' : 'Write a statement'}
    </Button>
  );
  const roots = [
    ...(enabled('beliefs') ? purpose?.grounded_in?.beliefs ?? [] : []),
    ...(enabled('values') ? purpose?.grounded_in?.values ?? [] : []),
  ];
  return (
    <LifePage title="Purpose" actions={actions} scrollReady={Boolean(plan)}>
      <PlanReadSlot componentId="PurposeView" regionId="Purpose" label="Purpose" data={plan} loading={loading} error={error} refetch={refetch} placeholder={PurposeShape}>
        <div className="life-plan">
          {editVisit ? (
            <Stack ref={editor} gap="sm">
              {saveError && (
                <Callout tone="danger"><strong>Couldn't save your purpose</strong> {saveError.message}</Callout>
              )}
              <Textarea
                aria-label="Purpose statement"
                required
                autoFocus
                readOnly={pendingHere}
                value={draft}
                onChange={(e) => setDraft(e.currentTarget.value)}
                autosize
                minRows={4}
                label="What do you want to devote your time to?"
              />
              <Group>
                <SubmitButton
                  type="button"
                  density="compact"
                  disabled={!validDraft}
                  pending={pendingHere}
                  blocked={saving && !pendingHere}
                  onClick={saveEdit}
                >
                  Save
                </SubmitButton>
                <Button variant="plain" density="compact" onClick={cancelEdit}>
                  Cancel
                </Button>
              </Group>
            </Stack>
          ) : purpose?.statement ? (
            <p className="life-plan__statement">{purpose.statement}</p>
          ) : (
            <>
              <p className="life-muted">What do you want to devote your time to, and who would that help?</p>
              {enabled('coach') && <Button variant="plain" density="compact" onClick={() => navigate('/life/coach')}>Talk to your coach</Button>}
            </>
          )}
          {roots.length > 0 && <section className="life-plan__section">
            <h3>Grounded in</h3>
            <p>{roots.map(humanize).join(' · ')}</p>
          </section>}
          {purpose?.last_reviewed && (
            <p className="life-plan__note">Last reviewed {formatDate(purpose.last_reviewed)}</p>
          )}
        </div>
      </PlanReadSlot>
    </LifePage>
  );
}
