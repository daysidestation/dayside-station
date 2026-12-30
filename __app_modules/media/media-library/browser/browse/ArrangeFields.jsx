// browse/ArrangeFields.jsx
// The settings of a tab or a display on Arrange. A choice is a change at once; words are
// one when the field is left or Enter is pressed. What is typed stays while the rest of the
// page is read again.
import React, { useEffect, useId, useRef, useState } from 'react';
import { Select } from '@/lib/ui/Select.jsx';
import { DAYS_IN, FEASTS, MONTHS, asAnchor, partsOf, someDays } from './arrangeDates.js';

/** A name beside its control. */
export function Field({ label, htmlFor, wide = false, children }) {
  return (
    <div className="arrange-field" data-wide={wide || undefined}>
      {htmlFor ? <label className="arrange-field__name" htmlFor={htmlFor}>{label}</label> : <span className="arrange-field__name">{label}</span>}
      <div className="arrange-field__held">{children}</div>
    </div>
  );
}

const NAME_MAX = 60;

export function NameField({ label, value, onSave }) {
  const id = useId();
  const [typed, setTyped] = useState(null);
  const name = typed?.trim();
  const save = () => {
    if (typed === null || !name) return;
    setTyped(null);
    if (name !== value) onSave(name);
  };
  // Left by Back or a menu, which takes the field away before it is left.
  const leaving = useRef(save);
  useEffect(() => { leaving.current = save; });
  useEffect(() => () => leaving.current(), []);
  // The app goes to the background, or the window closes.
  useEffect(() => {
    const hidden = () => { if (document.visibilityState === 'hidden') leaving.current(); };
    const closing = () => leaving.current();
    document.addEventListener('visibilitychange', hidden);
    window.addEventListener('pagehide', closing);
    return () => { document.removeEventListener('visibilitychange', hidden); window.removeEventListener('pagehide', closing); };
  }, []);
  const onKeyDown = (event) => {
    // The Enter or Escape of an input method is about a word not finished yet. Safari says 229 for it.
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === 'Enter') save();
    else if (event.key === 'Escape' && typed !== null) { event.stopPropagation(); setTyped(null); }
  };
  const none = typed !== null && !name;
  return (
    <Field label={label} htmlFor={id}>
      <input id={id} className="arrange-input" type="text" autoComplete="off" maxLength={NAME_MAX} value={typed ?? value} aria-invalid={none || undefined}
        aria-describedby={none ? `${id}-why` : undefined} onChange={(event) => setTyped(event.target.value)} onBlur={save} onKeyDown={onKeyDown} />
      {none && <span id={`${id}-why`} className="arrange-field__why">It needs a name</span>}
    </Field>
  );
}

export function ChoiceField({ label, value, choices, onSave }) {
  const id = useId();
  return (
    <Field label={label} htmlFor={id}>
      <Select id={id} density="compact" className="arrange-select" value={value} onChange={(event) => onSave(event.target.value)}>
        {choices.map(([key, words]) => <option key={key} value={key}>{words}</option>)}
      </Select>
    </Field>
  );
}

/** One end of the dates: a month and its day, or a feast. */
function DayField({ label, value, onSave }) {
  const { month, day, feast } = partsOf(value);
  const own = feast && !FEASTS.some(([key]) => key === feast);
  return (
    <span className="arrange-day" role="group" aria-label={label}>
      <span className="arrange-day__name" aria-hidden="true">{label}</span>
      {!feast && (
        <Select density="compact" className="arrange-select" aria-label="Day" value={day} onChange={(event) => onSave(asAnchor(month, Number(event.target.value)))}>
          {Array.from({ length: DAYS_IN[month - 1] }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}
        </Select>
      )}
      <Select density="compact" className="arrange-select" aria-label="Month" value={feast ?? month}
        onChange={({ target }) => onSave(/^\d+$/.test(target.value) ? asAnchor(Number(target.value), day) : target.value)}>
        <optgroup label="Months">{MONTHS.map((name, i) => <option key={name} value={i + 1}>{name}</option>)}</optgroup>
        <optgroup label="Feasts">
          {FEASTS.map(([key, name]) => <option key={key} value={key}>{name}</option>)}
          {own && <option value={feast}>{feast}</option>}
        </optgroup>
      </Select>
    </span>
  );
}

/** Always, on certain dates, or (a tab) hidden. `onSave({up, hidden?})`. */
export function ShownField({ up, hidden = false, mayHide = false, today, onSave }) {
  const now = hidden ? 'hidden' : up ? 'dates' : 'always';
  const save = (change) => onSave(mayHide ? { up, hidden: false, ...change } : { up, ...change });
  const choose = (choice) => {
    if (choice === 'hidden') save({ hidden: true });
    else save({ up: choice === 'always' ? null : up ?? someDays(today) });
  };
  return (
    <>
      <ChoiceField label="Shown" value={now} onSave={choose}
        choices={[['always', 'Always'], ['dates', 'On certain dates'], ...(mayHide ? [['hidden', 'Hidden']] : [])]} />
      {now === 'dates' && (
        <Field label="Dates">
          <DayField label="From" value={up.from} onSave={(from) => save({ up: { ...up, from } })} />
          <DayField label="to" value={up.to} onSave={(to) => save({ up: { ...up, to } })} />
        </Field>
      )}
    </>
  );
}
