import './CeremonyFlow.scss';

export const CEREMONY_STEPS = {
  unit_intention: ['Context', 'Intentions', 'Confirm'],
  unit_capture: ['Review', 'Observations', 'Confirm'],
  cycle_retro: ['Progress', 'Reflection', 'Next Cycle'],
  phase_review: ['Overview', 'Deep Review', 'Adjustments'],
  season_alignment: ['Values', 'Drift Analysis', 'Realignment'],
  era_vision: ['Purpose', 'Direction', 'Vision'],
};

export function CeremonyFrame({ type, step = 0, steps, periodId, hidden, children }) {
  return (
    <div className="life-ceremony" aria-hidden={hidden}>
      <div className="life-row">
        <h2>{type.split('_').map(part => part[0]?.toUpperCase() + part.slice(1)).join(' ')}</h2>
        {periodId && <span className="life-muted">{periodId}</span>}
      </div>
      {steps && (
        <ol className="life-ceremony__steps life-rule" aria-label="Check-in steps" aria-live="polite">
          {steps.map((label, i) => (
            <li key={label} aria-current={i === step ? 'step' : undefined}>{i + 1}. {label}</li>
          ))}
        </ol>
      )}
      {children}
    </div>
  );
}
