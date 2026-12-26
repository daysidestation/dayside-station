/**
 * ContentTrimList: under a channel's row in the mixer, the content trims that
 * apply to what is playing on it (the bound source's content selectors that
 * hold a trim, most specific first; the first is the one in effect), each
 * by name with how it was saved ("saved much quieter") and a Clear. A volume
 * control of what is playing saves these; this says so and undoes it. The
 * selector and the dB are the row's tooltip. A trim of 0 is not listed.
 * Renders nothing when nothing playing on the channel has a trim.
 */
import React, { useCallback, useSyncExternalStore } from 'react';
import { clampTrimDb } from '../../../../shared/contracts/audio-mix/levels.mjs';
import { useMix } from '../runtime/MixProvider.jsx';
import { controlledContent, subscribeSources } from '../runtime/bindSource.js';
import { getMixLogger } from '../runtime/mixLog.js';

const ORIGIN = 'local-touch';

const formatDb = (db) => {
  const r = Math.round(db * 10) / 10;
  if (r === 0) return '0 dB';
  return `${r > 0 ? '+' : '−'}${Math.abs(r)} dB`;
};

/** How a saved level reads to a person. */
export const describeTrim = (db) => {
  if (db <= -12) return 'saved much quieter';
  if (db < 0) return 'saved a little quieter';
  if (db >= 12) return 'saved much louder';
  return 'saved a little louder';
};

export function ContentTrimList({ channel }) {
  const { view, setContentTrim } = useMix();
  const read = useCallback(() => controlledContent(channel), [channel]);
  const content = useSyncExternalStore(subscribeSources, read, read);
  const trims = view?.contentTrims ?? {};
  const applying = (content?.contentSelectors ?? [])
    .filter((sel) => Object.prototype.hasOwnProperty.call(trims, sel) && Number.isFinite(Number(trims[sel])))
    .map((sel) => ({ selector: sel, db: clampTrimDb(Number(trims[sel])) }))
    .filter(({ db }) => Math.abs(db) >= 0.05);
  const nameOf = (selector) => {
    if (!content?.label) return selector;
    return selector === content.trimSelector ? content.label : `${content.label}, this one`;
  };
  if (!applying.length) return null;

  const reset = (selector, db) => {
    getMixLogger().info('audio-mix.content-trim.reset', { channel, selector, previous: db, via: 'mixer' });
    void setContentTrim(selector, 0, ORIGIN);
  };

  return (
    <ul className="mix-trims" data-testid={`mix-trims-${channel}`} aria-label={`Trims of what is playing on ${channel}`}>
      {applying.map(({ selector, db }, i) => (
        <li key={selector} className={`mix-trims__item${i === 0 ? ' is-in-effect' : ''}`} data-selector={selector}
          title={`${selector} ${formatDb(db)}`}>
          <span className="mix-trims__selector">{nameOf(selector)}</span>
          <span className="mix-trims__db">{describeTrim(db)}</span>
          <button
            type="button"
            className="mix-trims__reset"
            aria-label={`Clear the saved level of ${nameOf(selector)}`}
            onClick={() => reset(selector, db)}
          >
            Clear
          </button>
        </li>
      ))}
    </ul>
  );
}

export default ContentTrimList;
