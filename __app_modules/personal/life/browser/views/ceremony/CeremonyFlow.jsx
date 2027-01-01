import { useLifeFeatures } from '../../hooks/useLifeFeatures.js';
import { useMemo, useEffect, useRef } from 'react';
import { Stack, Paper, Title, Text, Button, Alert, Anchor } from '@mantine/core';
import { Link } from 'react-router-dom';
import { IconCheck, IconArrowRight, IconArrowLeft, IconAlertCircle } from '@tabler/icons-react';
import { useCeremony } from "../../hooks/useCeremony.js";
import { UnitIntention } from "./UnitIntention.jsx";
import { UnitCapture } from "./UnitCapture.jsx";
import { CycleRetro } from "./CycleRetro.jsx";
import { EraVision, SeasonAlignment } from './LongReview.jsx';
import { PhaseReview } from "./PhaseReview.jsx";
import { PlanReadSlot } from '../plan/PlanReadSlot.jsx';
import { CeremonyFrame, CEREMONY_STEPS } from './CeremonyFrame.jsx';
import { CeremonyStepShape } from './CeremonyFlowShape.jsx';
import getLogger from "../../../../../../frontend/src/lib/logging/Logger.js";

const CEREMONY_COMPONENTS = {
  unit_intention: UnitIntention,
  unit_capture: UnitCapture,
  cycle_retro: CycleRetro,
  phase_review: PhaseReview,
  season_alignment: SeasonAlignment,
  era_vision: EraVision,
};

export function CeremonyFlow({ type, username, onComplete }) {
  const { enabled } = useLifeFeatures();
  const logger = useMemo(() => getLogger().child({ component: 'ceremony-flow' }), []);
  const ceremony = useCeremony(type, username);
  const { content, loading, error, submitError, step, nextStep, prevStep, submit, submitting, completed } = ceremony;
  const steps = useMemo(() => CEREMONY_STEPS[type] || ['Step 1', 'Step 2', 'Confirm'], [type]);
  const implemented = Object.hasOwn(CEREMONY_COMPONENTS, type);
  const CeremonyComponent = implemented && CEREMONY_COMPONENTS[type];

  // `completed` is read through a ref in the cleanup rather than listed as a
  // dependency: this effect must log 'started' exactly once per mount, and
  // adding `completed` to the deps would re-fire it every time the ceremony
  // completes. The ref keeps the exit log accurate without that re-fire.
  const completedRef = useRef(completed);
  completedRef.current = completed;
  useEffect(() => {
    logger.info('life.ceremony.started', { type, username });
    return () => logger.info('life.ceremony.exited', { type, completed: completedRef.current });
  }, [type, username, logger]);

  useEffect(() => {
    if (!implemented) return;
    logger.info('life.ceremony.step', { type, step, stepLabel: steps[step] });
  }, [implemented, step, type, logger, steps]);

  useEffect(() => {
    if (completed) {
      logger.info('life.ceremony.completed', { type, periodId: content?.periodId });
    }
  }, [completed, type, content, logger]);

  useEffect(() => {
    if (error) logger.warn('life.ceremony.error', { type, status: error.status, code: error.code, message: error.message });
  }, [error, logger, type]);

  const noPlan = error?.code === 'NO_PLAN';
  const onboarding = (
    <Paper p="xl" withBorder>
      <Stack align="center" gap="md">
        <Title order={4}>You don&apos;t have a life plan yet</Title>
        <Text c="dimmed">Create a life plan to start your first check-in.</Text>
        {enabled('coach') && <Button component={Link} to="/life/coach">Talk to your coach</Button>}
        {enabled('purpose') && <Anchor component={Link} to="/life/plan" size="sm" c="dimmed">
          See the plan page
        </Anchor>}
      </Stack>
    </Paper>
  );

  if (completed) {
    return (
      <Paper component="section" aria-label="Life ceremony" p="xl" withBorder>
        <Stack align="center" gap="md">
          <IconCheck size={48} color="var(--ds-success)" />
          <Title order={4}>Ceremony Complete</Title>
          <Text c="dimmed">
            {type.replace(/_/g, ' ')} recorded for period {content?.periodId}
          </Text>
          {onComplete && (
            <Button onClick={onComplete}>Done</Button>
          )}
        </Stack>
      </Paper>
    );
  }

  const isLastStep = step >= steps.length - 1;

  return (
    <CeremonyFrame type={type} step={step} steps={implemented && !noPlan ? steps : null} periodId={content?.periodId}>
      <PlanReadSlot componentId="CeremonyFlow" regionId="content" label="Ceremony" regionLabel="Life ceremony" failureTitle="Ceremony unavailable"
        data={noPlan ? [] : content} loading={loading} error={noPlan ? null : error}
        refetch={ceremony.reload} empty={onboarding}
        placeholder={() => <CeremonyStepShape type={type} goals={enabled('goals')} />}>
        <div className="life-ceremony__body">
          <fieldset disabled={submitting} aria-label={steps[step]}>
            {CeremonyComponent ? (
              <CeremonyComponent
                step={step}
                content={content}
                responses={ceremony.responses}
                setResponse={ceremony.setResponse}
              />
            ) : (
              <Text c="dimmed">This check-in is unavailable.</Text>
            )}
          </fieldset>

          {/* Submit failures stay inline so the form (and the user's typed
              responses) remain mounted and Complete can simply be retried. */}
          {implemented && submitError && (
            <Alert color="var(--ds-danger)" title="Couldn't save your responses — try again." icon={<IconAlertCircle size={16} />}>
              {submitError.message}
            </Alert>
          )}

          {implemented && (
            <div className="life-ceremony__controls">
              <Button
                variant="subtle"
                leftSection={<IconArrowLeft size={16} />}
                onClick={prevStep}
                disabled={step === 0 || submitting}
              >
                Back
              </Button>

              {isLastStep ? (
                <Button
                  leftSection={<IconCheck size={16} />}
                  onClick={submit}
                  loading={submitting}
                >
                  Complete
                </Button>
              ) : (
                <Button
                  rightSection={<IconArrowRight size={16} />}
                  onClick={nextStep}
                  disabled={submitting}
                >
                  Next
                </Button>
              )}
            </div>
          )}
        </div>
      </PlanReadSlot>
    </CeremonyFrame>
  );
}
