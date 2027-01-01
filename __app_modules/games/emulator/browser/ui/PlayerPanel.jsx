/**
 * PlayerPanel — the "Player" section of the console's game menu: whose save
 * this game is running on, and (for a shared save game nobody has claimed yet)
 * who to continue as or how to start saving. Presentation-only; the host wires
 * load/claim/overwrite.
 *
 *   locked   — the game belongs to one person (save_owner); no actions.
 *   current  — the person whose save is loaded, or null (not saving).
 *   conflict — a person whose existing save a claim would replace; asks first.
 *   canIdentify — false off the garage kiosk: no fingerprint, so no Continue/Save.
 */
import { DataSlot } from '@/lib/ui/DataSlot.jsx';
import { dataOutcome } from '@/lib/ui/dataOutcome.js';
import { SkeletonText } from '@/lib/ui/Skeleton.jsx';
import React from 'react';
import { ShownPicture } from "./ShownPicture.jsx";
import "./PlayerPanel.scss";

function SaversShape() {
  return (
    <div className="emu-player-panel__savers" aria-hidden="true">
      <span className="emu-player-panel__hint"><SkeletonText width="9ch" /></span>
      <span className="emu-player-panel__btn emu-player-panel__saver emu-player-panel__placeholder" aria-hidden="true">
        <span className="emu-player-panel__avatar" /><SkeletonText width="7ch" />
      </span>
    </div>
  );
}

function Person({ person }) {
  return (
    <span className="emu-player-panel__person">
      <ShownPicture src={person.avatarSrc} className="emu-player-panel__avatar"
        fallback={<span className="emu-player-panel__avatar" aria-hidden="true" />} />
      <span>{person.name}</span>
    </span>
  );
}

export function PlayerPanel({
  current = null,
  locked = false,
  savers = [],
  saversError = false,
  onRetry,
  timing,
  message = null,
  conflict = null,
  onLoad = () => {},
  onClaim = () => {},
  onConfirmOverwrite = () => {},
  onCancelOverwrite = () => {},
  onJustPlay = null,
  // False off the garage kiosk: the fingerprint prompt does not exist there,
  // so Continue as / Save as me would wait for a scan nobody can give.
  canIdentify = true,
}) {
  return (
    <section className="emu-player-panel" aria-label="Player">
      <div className="emu-player-panel__label">Player</div>

      {current ? (
        <div className="emu-player-panel__current">
          <Person person={current} />
          <span className="emu-player-panel__status">
            {locked ? `${current.name}'s game · saving` : 'Saving'}
          </span>
        </div>
      ) : (
        <div className="emu-player-panel__current emu-player-panel__current--anon">
          <span className="emu-player-panel__status">Not saving</span>
        </div>
      )}

      {message && <div className="emu-player-panel__message" role="status">{message}</div>}

      {!current && !locked && conflict && (
        <div className="emu-player-panel__conflict" role="alert">
          <p>This replaces {conflict.name}&apos;s saved game.</p>
          <div className="emu-player-panel__actions">
            <button type="button" className="emu-player-panel__btn" onClick={onCancelOverwrite}>Cancel</button>
            <button type="button" className="emu-player-panel__btn emu-player-panel__btn--danger" onClick={() => onConfirmOverwrite(conflict.userId)}>
              Overwrite
            </button>
          </div>
        </div>
      )}

      {!current && !locked && !conflict && (
        <>
          {canIdentify ? (
            <>
              {/* Always present on the kiosk, at a fixed height, so the list
                  arriving after the menu opens does not shift the buttons.
                  savers === null means the list is still loading. */}
              <DataSlot timing={timing} name="saved games" placeholder={SaversShape}
                outcome={dataOutcome({ data: savers, error: saversError })} onRetry={onRetry}
                empty={<div className="emu-player-panel__savers">
                  <span className="emu-player-panel__hint">No saved games yet</span>
                  <span className="emu-player-panel__btn emu-player-panel__saver emu-player-panel__placeholder" aria-hidden="true"><span className="emu-player-panel__avatar" /></span>
                </div>}>
                <div className="emu-player-panel__savers">
                  <span className="emu-player-panel__hint">Continue as</span>
                  {savers?.map((s) => (
                    <button
                      key={s.userId}
                      type="button"
                      className="emu-player-panel__btn emu-player-panel__saver"
                      aria-label={`Continue as ${s.name}`}
                      onClick={() => onLoad(s.userId)}
                    >
                      <Person person={s} />
                    </button>
                  ))}
                </div>
              </DataSlot>
              <div className="emu-player-panel__choice">
                <button type="button" className="emu-player-panel__btn emu-player-panel__btn--primary" onClick={onClaim}>
                  Save as me
                </button>
                {onJustPlay && (
                  <button type="button" className="emu-player-panel__btn" data-autofocus onClick={onJustPlay}>Just play</button>
                )}
              </div>
            </>
          ) : (
            <div className="emu-player-panel__choice">
              <span className="emu-player-panel__offkiosk">Nobody is chosen, so this game is not saved</span>
              {onJustPlay && (
                <button type="button" className="emu-player-panel__btn" data-autofocus onClick={onJustPlay}>Just play</button>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}

export default PlayerPanel;
