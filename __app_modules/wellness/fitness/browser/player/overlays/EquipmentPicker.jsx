import React, { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { DaysideMediaPath } from '@/lib/api.mjs';
import { nextControl } from '../../hardware/focus.js';
import { useGamepadKeys } from '../../lib/useGamepadKeys.js';
import { isPerson, personName } from '../equipmentPeople.js';
import './EquipmentPicker.scss';

const NO_ONE = [];
const photoOf = (id) => DaysideMediaPath(`/static/img/users/${id || 'user'}`);

export function PersonPhoto({ id }) {
  return <img src={photoOf(id)} alt=""
    onError={(event) => {
      if (event.currentTarget.dataset.fallback) return;
      event.currentTarget.dataset.fallback = '1';
      event.currentTarget.src = photoOf(null);
    }} />;
}

/**
 * The dialog the equipment picker and the Equipment list share. It owns touch,
 * keys and gamepad while `active`; the list passes false under its picker.
 */
export function EquipmentDialog({ title, note = null, active = true, onClose, footer = null, children }) {
  const titleId = useId();
  const panelRef = useRef(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    const opener = document.activeElement;
    panelRef.current?.querySelector('button')?.focus({ preventScroll: true });
    return () => { if (opener?.isConnected) opener.focus?.({ preventScroll: true }); };
  }, []);

  const press = (key, backwards = false) => {
    const stops = [...(panelRef.current?.querySelectorAll('button:not(:disabled)') || [])];
    const at = stops.indexOf(document.activeElement);
    if (key === 'Escape') closeRef.current();
    else if (key === 'Tab') stops[(at + (backwards ? stops.length - 1 : 1) + (at < 0 ? 1 : 0)) % stops.length]?.focus();
    else if (key.startsWith('Arrow')) (at < 0 ? stops[0] : nextControl(stops[at], stops, key))?.focus();
    else return false;
    return true;
  };
  const pressRef = useRef(press);
  pressRef.current = press;
  useGamepadKeys(active, (key) => {
    if (key === 'Enter') { if (panelRef.current?.contains(document.activeElement)) document.activeElement.click(); }
    else pressRef.current(key);
  });
  useEffect(() => {
    if (!active) return undefined;
    const onKey = (event) => {
      if (!pressRef.current(event.key, event.shiftKey)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [active]);

  return createPortal(
    <div className="equipment-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId}
      onClick={(event) => { event.stopPropagation(); if (event.target === event.currentTarget) onClose(); }}>
      <div ref={panelRef} className="equipment-dialog__panel">
        <header>
          <div>
            <h2 id={titleId}>{title}</h2>
            {note && <p>{note}</p>}
          </div>
          <button type="button" className="equipment-dialog__close" onClick={onClose} aria-label="Close">✕</button>
        </header>
        <div className="equipment-dialog__body">{children}</div>
        {footer && <footer>{footer}</footer>}
      </div>
    </div>,
    document.body,
  );
}

/** Who is on this machine: pick somebody, or take whoever is on it off. */
export default function EquipmentPicker({
  title, groups = NO_ONE, currentUserId = null, onAssign, onClose, onRelease = null, releaseLabel = 'Release mat',
}) {
  const choose = (id) => { onAssign?.(id); onClose(); };
  const current = currentUserId ? String(currentUserId) : null;
  return (
    <EquipmentDialog title={title} onClose={onClose} footer={<>
      {onRelease && <button type="button" onClick={() => { onRelease(); onClose(); }}>{releaseLabel}</button>}
      {current && <button type="button" onClick={() => choose(null)}>Take {personName(groups, current) || current} off</button>}
      <button type="button" onClick={onClose}>Cancel</button>
    </>}>
      {groups.length === 0 && <p>Nobody is set up in this household yet.</p>}
      {groups.map(({ label, people }) => (
        <section key={label}>
          <h3>{label}</h3>
          <div className="equipment-picker__grid">
            {people.map((person) => (
              <button key={person.id} type="button" aria-pressed={isPerson(person, current)} onClick={() => choose(person.id)}>
                <PersonPhoto id={person.id} /><span>{person.name}</span>
              </button>
            ))}
          </div>
        </section>
      ))}
    </EquipmentDialog>
  );
}
