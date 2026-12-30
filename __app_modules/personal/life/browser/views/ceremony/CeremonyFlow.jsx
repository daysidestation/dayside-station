import { useLifeFeatures } from '../../hooks/useLifeFeatures.js';
import { useMemo, useEffect, useRef } from 'react';
import { Stack, Paper, Title, Text, Group, Button, Alert, Anchor } from '@mantine/core';
import { Link } from 'react-router-dom';
import { IconCheck, IconArrowRight, IconArrowLeft, IconAlertCircle } from '@tabler/icons-react';
import { useCeremony } from "../../hooks/useCeremony.js";
import { UnitIntention } from "./UnitIntention.jsx";
import { UnitCapture } from "./UnitCapture.jsx";
import { CycleRetro } from "./CycleRetro.jsx";
import { EraVision, SeasonAlignment } from './LongReview.jsx';
import './CeremonyFlow.scss';
import { PhaseReview } from "./PhaseReview.jsx";
import { ErrorState, useRetryRegion } from '@/lib/ui';
import { LoadingState } from "../../components/index.js";
import getLogger from "../../../../../../frontend/src/lib/logging/Logger.js";

const CEREMONY_STEPS = {
  unit_intention: ['Context', 'Intentions', 'Confirm'],
  unit_capture: ['Review', 'Observations', 'Confirm'],
  cycle_retro: ['Progress', 'Reflection', 'Next Cycle'],
  phase_review: ['Overview', 'Deep Review', 'Adjustments'],
  season_alignment: ['Values', 'Drift Analysis', 'Realignment'],
  era_vision: ['Purpose', 'Direction', 'Vision'],
};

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
  const { regionProps, retry } = useRetryRegion(ceremony.reload, loading);
  const region = children => (
    <section aria-label="Life ceremony" {...regionProps}>
      {children}
    </section>
  );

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

  if (loading) return region(<LoadingState label="ceremony" />);
  if (error) {
    logger.warn('life.ceremony.error', { type, status: error.status, code: error.code, message: error.message });
    if (error.code === 'NO_PLAN') {
      return region(
        <Paper p="xl" withBorder>
          <Stack align="center" gap="md">
            <Title order={4}>You don&apos;t have a life plan yet</Title>
            <Text c="dimmed">Create a life plan to start your first check-in.</Text>
            {enabled('coach') && <Button component={Link} to="/life/coach">Talk to your coach</Button>}
            {enabled('purpose') && <Anchor component={Link} to="/life/plan" size="sm" c="dimmed">
              See the plan page
            </Anchor>}
          </Stack>
        </Paper>,
      );
    }
    return region(<ErrorState title="Ceremony unavailable" error={error} onRetry={retry} />);
  }

  if (completed) {
    return region(
      <Paper p="xl" withBorder>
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
      </Paper>,
    );
  }

  const isLastStep = step >= steps.length - 1;

  return region(
    <div className="life-ceremony">
      <div className="life-row">
        <h2>{type.split('_').map(part => part[0]?.toUpperCase() + part.slice(1)).join(' ')}</h2>
        {content?.periodId && <span className="life-muted">{content.periodId}</span>}
      </div>
      {implemented && (
        <ol className="life-ceremony__steps life-rule" aria-label="Check-in steps" aria-live="polite">
          {steps.map((label, i) => (
            <li key={label} aria-current={i === step ? 'step' : undefined}>{i + 1}. {label}</li>
          ))}
        </ol>
      )}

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
        <Group justify="space-between">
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
        </Group>
      )}
    </div>,
  );
}
