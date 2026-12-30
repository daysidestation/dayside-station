import { useLayoutEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Stack, Group, Button, Textarea, Alert } from '@mantine/core';
import { IconCheck, IconX } from '@tabler/icons-react';
import { Button as Action, SubmitButton, useSheetSubmission } from '@/lib/ui';
import { useLifePlan } from "../../hooks/useLifePlan.js";
import { LifePage, LoadingState, ErrorState } from "../../components/index.js";
import { formatDate, humanize } from "../../lib/format.js";

import { useLifeFeatures } from '../../hooks/useLifeFeatures.js';
import './Plan.scss';

export function PurposeView({ username }) {
  const navigate = useNavigate();
  const { enabled } = useLifeFeatures();
  const { plan, loading, error, refetch, setPurpose } = useLifePlan(username);
  const [editVisit, setEditVisit] = useState(null);
  const [draft, setDraft] = useState('');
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

  // Keep the focused editor mounted while a committed save refreshes the plan.
  if (loading && !editVisit) return <LoadingState />;
  if (error) return <LifePage title="Purpose" scrollReady={false}><ErrorState label="Purpose" error={error} onRetry={refetch} /></LifePage>;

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

  const actions = !editVisit && (
    <Action bare ref={editButton} className={purpose?.statement ? 'life-action' : 'life-primary'}
      aria-label="Edit purpose" data-testid="edit" onClick={startEdit}>
      {purpose?.statement ? 'Edit purpose' : 'Write a statement'}
    </Action>
  );
  const roots = [
    ...(enabled('beliefs') ? purpose?.grounded_in?.beliefs ?? [] : []),
    ...(enabled('values') ? purpose?.grounded_in?.values ?? [] : []),
  ];
  return (
    <LifePage title="Purpose" actions={actions}>
      <div className="life-plan">
        {editVisit ? (
          <Stack ref={editor} gap="sm">
            {saveError && (
              <Alert color="red" title="Couldn't save your purpose">{saveError.message}</Alert>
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
                as={Button}
                type="button"
                className="ds-touch-target"
                size="xs"
                leftSection={<IconCheck size={14} />}
                disabled={!validDraft}
                pending={pendingHere}
                blocked={saving && !pendingHere}
                onClick={saveEdit}
              >
                Save
              </SubmitButton>
              <Button className="ds-touch-target" size="xs" variant="subtle" leftSection={<IconX size={14} />} onClick={cancelEdit}>
                Cancel
              </Button>
            </Group>
          </Stack>
        ) : purpose?.statement ? (
          <p className="life-plan__statement">{purpose.statement}</p>
        ) : (
          <>
            <p className="life-muted">What do you want to devote your time to, and who would that help?</p>
            {enabled('coach') && <Action bare className="life-action" onClick={() => navigate('/life/coach')}>Talk to your coach</Action>}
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
    </LifePage>
  );
}
