import { useState } from 'react';
import { Button, NativeSelect } from '@mantine/core';
import { DaysideAPI } from "../../../../../frontend/src/lib/api.mjs";
import { createAppLogger } from "../../../../../frontend/src/lib/ui/createAppLogger.js";

import { isISODate } from '../../portable/contracts/health/isoDate.mjs';
import { isCountedRow } from '../../portable/contracts/nutrition/countedRows.mjs';
import { isReconstructedRow } from '../../portable/contracts/nutrition/reconstruction.mjs';
import { isProvisionalRow } from '../healthResources.js';
import { entryId, entryLabel } from './entryCommands.js';
import { bucketLabel } from './mealBuckets.js';
import './observationMatch.scss';

const logger = createAppLogger('health').child('observation-row');

/**
 * Human sentence for one raw scale signal.
 *
 * Exported and pure so the wording is testable without rendering, and so the day view
 * and the edit sheet's Measurements list cannot describe the same row two ways.
 *
 * A `weight` reads as the measurement it is ("82 g on the kitchen scale"); the other
 * three kinds are scans, and are described by what was scanned rather than by a bare
 * number, because "3 on the kitchen scale" would read as a weight.
 */
export function observationLabel(o) {
  const at = typeof o?.at === 'string' && o.at.length >= 16 ? o.at.slice(11, 16) : null;
  const when = at ? ` at ${at}` : '';
  switch (o?.kind) {
    case 'weight':
      return `${o.value} ${o.unit || 'g'} on the kitchen scale${when}`;
    case 'density':
      return `Density level ${o.value} scanned${when}`;
    case 'container':
      return `Container "${o.value}" scanned${when}`;
    case 'upc':
      return `Barcode ${o.value} scanned${when}`;
    default:
      return `Scale signal${when}`;
  }
}

/**
 * One kitchen-scale observation, rendered compactly.
 *
 * In Follow-ups the user can choose a food or dismiss this one signal.
 * In the entry editor the food is already known.
 *
 * Both actions carry the row's own description in their accessible name: a screenful of
 * buttons all called "Dismiss" is unusable without sight of the row they sit on.
 *
 * `blocked` is a reason this measurement cannot be attached here (it already backs another
 * entry). It disables the action AND renders the reason, so the person reads why before
 * tapping instead of collecting a refusal afterwards.
 */
export function ObservationRow({ observation, onDismissed, onMatch, choosing, onPair, pairing = false, attached = false, blocked = null }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const label = observationLabel(observation);

  const dismiss = async () => {
    setBusy(true); setError(null);
    try {
      await DaysideAPI(`api/v1/health/nutrition/observations/${observation.id}/dismiss`, {}, 'POST');
      logger.info('observation.dismiss', { id: observation.id, kind: observation.kind });
      onDismissed?.(observation);
    } catch (err) {
      logger.error('observation.dismiss_failed', { id: observation.id, error: err?.message });
      setError(err);
    } finally { setBusy(false); }
  };

  return (
    <div className="health-obs__row">
      <span className="health-obs__label">{label}</span>
      {onPair || onMatch ? null : <span className="health-obs__tag">Unmatched</span>}
      {/* Why this one cannot be attached, shown BEFORE the tap rather than as a refusal
          afterwards. Plain text, so it is perceivable without seeing the disabled state. */}
      {blocked ? <span className="health-obs__tag">{blocked}</span> : null}
      {error ? <p className="health-obs__error">{error.message} — try again.</p> : null}
      <div className="health-obs__actions">
        {onPair ? (
          <Button className="health-obs__btn" size="xs" variant="light"
            loading={pairing} disabled={pairing || attached || Boolean(blocked)}
            aria-label={`Pair ${label} to this entry`}
            onClick={() => onPair(observation)}>
            {attached ? 'Attached' : 'Pair to this entry'}
          </Button>
        ) : (
          <>
            {onMatch && <Button className="health-obs__btn" size="xs" variant="light"
              disabled={busy || pairing} aria-expanded={choosing} aria-label={`${choosing ? 'Cancel matching' : 'Match to food'} · ${label}`}
              onClick={onMatch}>{choosing ? 'Cancel' : 'Match to food'}</Button>}
            {!choosing && <Button className="health-obs__btn" size="xs" variant="subtle"
              loading={busy} disabled={busy || pairing}
              aria-label={`Dismiss ${label}`}
              onClick={dismiss}>
              Dismiss
            </Button>}
          </>
        )}
      </div>
    </div>
  );
}

const readingDate = (row, fallback) => [row.date, row.at?.slice(0, 10), fallback].find(isISODate);
const displayDate = date => new Date(date + 'T12:00:00').toLocaleDateString('en-US',
  { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });

function foodOption(row) {
  const label = [bucketLabel(row.mealTime), entryLabel(row),
    Number.isFinite(row.grams) ? Math.round(row.grams) + ' g' : null,
    Number.isFinite(row.calories) ? Math.round(row.calories) + ' kcal' : null].filter(Boolean).join(' · ');
  return { value: String(entryId(row)), label };
}

function MatchFood({ observation, entries, date, loading, pairing, onPair }) {
  const [selected, setSelected] = useState('');
  const day = readingDate(observation, date);
  if (loading) return <p role="status">Loading foods…</p>;
  if (!day || day !== date) return <p>Open the food log for {day ? displayDate(day) : 'this reading'} to match it.</p>;
  const foods = entries.filter(row => entryId(row) && (!row.date || row.date === day)
    && row.kind !== 'group' && isCountedRow(row) && !isProvisionalRow(row) && !isReconstructedRow(row));
  if (!foods.length) return <p>Log a food for {displayDate(day)}, then return here to match it.</p>;
  const food = foods.find(row => String(entryId(row)) === selected);
  return (
    <div className="health-obs-match">
      <NativeSelect aria-label="Food to match" value={food ? selected : ''} disabled={pairing}
        data={[{ value: '', label: 'Choose a logged food' }, ...foods.map(foodOption)]}
        onChange={event => setSelected(event.currentTarget.value)} />
      <Button className="health-obs__btn" size="xs" disabled={!food || pairing} loading={pairing}
        onClick={() => onPair(food)}>Attach</Button>
      {observation.kind !== 'upc' && <p>Includes open weights, containers and density scans on this scale within 15 minutes.
        A linked weight can update grams. With a density scan it can also update calories and macros.</p>}
    </div>
  );
}

export function ObservationsSection({ observations = [], onChanged, date, entries = [], loading, onPaired }) {
  const [target, setTarget] = useState(null);
  const [pairing, setPairing] = useState(false);
  const [error, setError] = useState(null);
  if (!observations?.length) return null;
  const day = readingDate(observations[0], date);
  const sameDay = day && observations.every(row => readingDate(row, date) === day);

  const pair = async (observation, food) => {
    if (pairing || !food) return;
    setPairing(true);
    setError(null);
    try {
      const result = await DaysideAPI(`api/v1/health/nutrition/observations/${observation.id}/pair`,
        { entryUuid: String(entryId(food)) }, 'POST');
      setTarget(null);
      onPaired?.(food, result);
      onChanged?.(observation);
    } catch (err) {
      logger.error('observation.pair_failed', { id: observation.id, error: err?.message });
      setError(err.body?.error || err.message || 'Could not attach this reading. Please try again.');
    } finally {
      setPairing(false);
    }
  };

  return (
    <section className="health-obs health-obs--followup" aria-label="Unmatched scale measurements">
      <div className="health-obs__heading">
        <span>ON THE SCALE</span>
        {sameDay && <time dateTime={day}>{displayDate(day)}</time>}
      </div>
      {observations.map(o => {
        const choosing = target === o.id;
        const observed = readingDate(o, date);
        return <div key={o.id} className="health-obs__reading">
          {!sameDay && observed && <time dateTime={observed}>{displayDate(observed)}</time>}
          <ObservationRow observation={o} onDismissed={onChanged} choosing={choosing} pairing={pairing}
            onMatch={() => { setTarget(choosing ? null : o.id); setError(null); }} />
          {choosing && <MatchFood observation={o} entries={entries} date={date} loading={loading}
            pairing={pairing} onPair={food => pair(o, food)} />}
          {choosing && error && <p role="alert" className="health-obs__error">{error}</p>}
        </div>;
      })}
    </section>
  );
}

export default ObservationRow;
