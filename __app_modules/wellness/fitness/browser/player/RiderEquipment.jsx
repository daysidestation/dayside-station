import React, { useEffect, useRef } from 'react';
import { StepMatGlyph, PunchingBallGlyph } from '../shared/EquipmentGlyph.jsx';
import './RiderEquipment.scss';

const count = value => Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0;

function Wheel({ rpm }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"
      className="equipment-reading__wheel" style={{ animationDuration: rpm ? `${270 / rpm}s` : '0s' }}>
      <circle cx="12" cy="12" r="10" />
      <path d="M2 12h20M12 2v20M5 5l14 14M5 19L19 5" strokeWidth="1" />
    </svg>
  );
}

export function EquipmentReading({ reading, mode = 'sidebar' }) {
  const { kind, name, snapshot, status } = reading;
  const bike = kind === 'bike';
  const mat = kind === 'mat';
  const sidebar = mode === 'sidebar';
  const rpm = count(snapshot.cadence);
  const hits = count(mat ? snapshot.sessionSteps : snapshot.sessionPunches);
  const previous = useRef(hits);
  const icon = useRef(null);
  useEffect(() => {
    if (hits > previous.current && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      icon.current?.animate?.([{ transform: 'scale(1.18)', color: 'white' }, { transform: 'scale(1)' }], 190);
    }
    previous.current = hits;
  }, [hits]);

  return (
    <span className={`equipment-reading equipment-reading--${mode}`} data-kind={kind}>
      <span className="equipment-reading__icon" ref={icon}>
        {bike ? <Wheel rpm={rpm} /> : mat ? <StepMatGlyph /> : <PunchingBallGlyph />}
      </span>
      {sidebar && bike && <span className="equipment-reading__name">{name}</span>}
      {sidebar && kind === 'ball' && <span className="equipment-reading__status">{status}</span>}
      <span><strong>{bike ? rpm : mat ? count(snapshot.stepsPerMinute) : hits}</strong> {bike ? 'RPM' : mat ? 'SPM' : 'punches'}</span>
      {sidebar && mat && <>
        <span><strong>{hits}</strong> steps</span>
        <span><strong>{count(snapshot.sessionStomps)}</strong> stomps</span>
      </>}
      {sidebar && kind === 'ball' && <>
        <span><strong>{count(snapshot.punchesPerMinute)}</strong> PPM</span>
        <span><strong>{Number.isFinite(snapshot.peakForce) ? count(snapshot.peakForce) : '–'}</strong> peak</span>
      </>}
    </span>
  );
}
