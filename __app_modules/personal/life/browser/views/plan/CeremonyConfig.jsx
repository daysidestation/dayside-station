import { useRef, useState } from 'react';
import { Switch } from '@mantine/core';
import { Link, useInRouterContext } from 'react-router-dom';
import { useLifeFeatures } from '../../hooks/useLifeFeatures.js';
import { PlanReadSlot } from './PlanReadSlot.jsx';
import { CeremonyConfigShape } from './PlanShapes.jsx';
import './Plan.scss';
import { useCeremonyConfig } from "../../hooks/useLifePlan.js";
import { Button, Toast, ToastRegion } from '@/lib/ui';
import { LifePage } from "../../components/index.js";
import { formatPeriodLabel } from "../../lib/format.js";

const CEREMONY_TYPES = [
  { id: 'unit_intention', label: 'Unit Intention', description: 'Set intentions at the start of each unit' },
  { id: 'unit_capture', label: 'Daily Capture', description: 'Reflect on how the day went each evening' },
  { id: 'cycle_retro', label: 'Cycle Retrospective', description: 'Review progress at end of each cycle' },
  { id: 'phase_review', label: 'Phase Review', description: 'Deep review of goals and beliefs each phase' },
  { id: 'season_alignment', label: 'Season Alignment', description: 'Value alignment check each season' },
  { id: 'era_vision', label: 'Era Vision', description: 'Long-term purpose and direction review' },
];

function CeremonySwitch({ type, enabled, readingBack, save, onError }) {
  const control = useRef(null);
  const pending = useRef(false);
  const [saving, setSaving] = useState(false);

  const change = async event => {
    if (pending.current || readingBack) return;
    const input = event.currentTarget;
    pending.current = true;
    setSaving(true);
    try {
      await save(type.id, input.checked);
    } catch (err) {
      if (control.current === input) {
        onError(err.message);
      }
    } finally {
      pending.current = false;
      if (control.current === input) setSaving(false);
    }
  };

  return <Switch className="life-plan__switch" ref={control} aria-label={type.label} aria-disabled={saving || readingBack} checked={enabled} onChange={change} />;
}

export function CeremonyConfig({ username }) {
  const routed = useInRouterContext();
  const { enabled: visible } = useLifeFeatures();
  const { ceremonies, current, loading, readingBack, error, hasResult = !loading && !error, refetch, setCeremonyEnabled } = useCeremonyConfig(username);
  const [saveError, setSaveError] = useState(null);

  const periods = Object.entries(current || {}).filter(([, pos]) => pos)
    .map(([level, pos]) => formatPeriodLabel({ ...pos, level }));
  const content = (
    <div className="life-plan">
      {periods.length > 0 && <p className="life-plan__note">{periods.join(' · ')}</p>}
      {CEREMONY_TYPES.map(type => {
        const config = ceremonies[type.id] || {};
        const enabled = config.enabled === true;
        return (
          <section key={type.id} className="life-plan__entry life-plan__row">
            <div className="life-plan__name">
              <strong>{type.label}</strong>
              <p className="life-plan__note">{type.description}</p>
              {enabled && <small>{[
                config.streak > 0 && `${config.streak} streak`,
                config.adherence != null && `${Math.round(config.adherence * 100)}% adherence`,
              ].filter(Boolean).join(' · ')}</small>}
            </div>
            <div className="life-plan__tools">
              {routed && visible('ceremonies') && enabled && !error &&
                <Link className="life-action" to={'/life/ceremony/' + type.id} aria-label={'Start ' + type.label}>Start</Link>}
              <CeremonySwitch type={type} enabled={enabled} readingBack={readingBack || Boolean(error)}
                save={setCeremonyEnabled} onError={setSaveError} />
            </div>
          </section>
        );
      })}
    </div>
  );

  return (
    <LifePage title="Check-ins" scrollReady={hasResult}>
      <PlanReadSlot componentId="CeremonyConfig" regionId="CeremonyConfig" label="Ceremonies" data={hasResult ? ceremonies : null} loading={loading || readingBack}
        error={error} refetch={refetch} placeholder={CeremonyConfigShape} count={CEREMONY_TYPES.length}>
        {content}
      </PlanReadSlot>
      <ToastRegion>
        {saveError != null && (
          <Toast tone="error" autoCloseMs={8000} onAutoClose={() => setSaveError(null)}
            message={`Couldn't update ceremony: ${saveError}`}>
            <Button density="compact" variant="secondary" onClick={() => setSaveError(null)}>Dismiss</Button>
          </Toast>
        )}
      </ToastRegion>
    </LifePage>
  );
}
