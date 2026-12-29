import React, { useEffect, useMemo, useState } from 'react';
import { EquipmentReading } from "../../RiderEquipment.jsx";
import PropTypes from 'prop-types';
import { BaseRealtimeCard } from "./BaseRealtimeCard.jsx";
import { UserPicker } from "./StepMatCard.jsx";
import getLogger from '@/lib/logging/Logger.js';
import { DaysideMediaPath } from '@/lib/api.mjs';
import { PunchingBallGlyph } from "../../../shared/EquipmentGlyph.jsx";
import "./PunchingBallCard.scss";

/**
 * Punching-ball roster card: a sibling of StepMatCard, laid out for what the
 * ball reports.
 *
 *   [ball]  Punching Ball
 *   [face]  ● PUNCHING
 *           42       18     671
 *           PUNCHES  PPM    PEAK
 *   LAST  [██████████░░░░░░|░░]  603      <- last force; the tick marks the peak
 *   [      Who's punching? Tap to pick   ]  (until a rider is picked)
 *
 * A ball that drops its link (it sleeps a few seconds after the last punch)
 * is not an error: the state reads "Asleep" in the neutral colour and every
 * number stays as it was.
 */

const STATES = {
  punching: 'Punching',
  ready: 'Ready',
  asleep: 'Asleep',
  waiting: 'Waiting',
};

const count = (value) => (Number.isFinite(Number(value)) ? Math.max(0, Math.round(Number(value))) : 0);

/** Full scale of the force bar: 1000, or the peak rounded up to the next 250. */
export const forceScale = (peak) => Math.max(1000, Math.ceil((Number(peak) || 0) / 250) * 250);

function BallFace({ src, state }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => { setFailed(false); }, [src]);
  return (
    <div className="punching-ball-card__face" data-state={state}>
      {src && !failed ? (
        <img className="punching-ball-card__photo" src={src} alt="" onError={() => setFailed(true)} />
      ) : (
        <PunchingBallGlyph className="punching-ball-card__glyph" />
      )}
    </div>
  );
}

BallFace.propTypes = { src: PropTypes.string, state: PropTypes.string };

function ForceBar({ last, peak }) {
  const scale = forceScale(peak);
  const lastPct = last == null ? 0 : Math.min(100, (last / scale) * 100);
  const peakPct = peak == null ? null : Math.min(100, (peak / scale) * 100);
  return (
    <div className="punching-ball-card__force" aria-hidden="true">
      <span className="punching-ball-card__force-label">Last</span>
      <div className="punching-ball-card__force-track">
        <div className="punching-ball-card__force-fill" style={{ width: `${lastPct}%` }} />
        {peakPct == null ? null : <div className="punching-ball-card__force-peak" style={{ left: `${peakPct}%` }} />}
      </div>
      <span className="punching-ball-card__force-value">{last == null ? '–' : count(last)}</span>
    </div>
  );
}

ForceBar.propTypes = { last: PropTypes.number, peak: PropTypes.number };

export function PunchingBallCard({ compact = false, equipment, snapshot, participants = [], assignedUserId, onAssign }) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const name = equipment?.name || snapshot.deviceName || 'Punching Ball';
  const device = { deviceId: snapshot.equipmentId, lastSeen: snapshot.lastSeenAt };
  const logger = useMemo(
    () => getLogger().child({ component: 'fitness-punching-ball-card', equipmentId: snapshot.equipmentId }),
    [snapshot.equipmentId]
  );

  useEffect(() => {
    logger.info('mounted');
    return () => logger.info('unmounted');
  }, [logger]);

  const state = snapshot.linkState === 'connected'
    ? (snapshot.active ? 'punching' : 'ready')
    : (snapshot.linkState === 'asleep' ? 'asleep' : 'waiting');
  const status = STATES[state];
  const punches = count(snapshot.sessionPunches);
  const rate = count(snapshot.punchesPerMinute);
  const peak = Number.isFinite(snapshot.peakForce) ? snapshot.peakForce : null;
  const last = Number.isFinite(snapshot.lastForce) ? snapshot.lastForce : null;
  const faceSrc = assignedUserId ? DaysideMediaPath(`/static/img/users/${assignedUserId}`) : null;
  const tapHint = assignedUserId ? `Punching: ${assignedUserId}. Tap to change` : "Who's punching? Tap to pick";

  const openPicker = () => {
    logger.info('assignment-picker-opened', { assignedUserId: assignedUserId || null });
    setPickerOpen(true);
  };
  const closePicker = React.useCallback(() => setPickerOpen(false), []);

  const ariaLabel = `${name}: ${punches} punches, ${rate} punches per minute, last force ${last ?? 'none'}, peak ${peak ?? 'none'}. ${status}. ${tapHint}.`;
  return (
    <>
      {compact ? (
        <button type="button" className="rider-equipment__control" data-equipment-control={snapshot.equipmentId} aria-label={ariaLabel} onClick={openPicker}>
          <EquipmentReading reading={{ kind: 'ball', name, snapshot, status }} />
        </button>
      ) : (
        <BaseRealtimeCard
          device={device}
          deviceName={name}
          className={`punching-ball-card punching-ball-card--${state}${assignedUserId ? '' : ' punching-ball-card--unpicked'}`}
          isInactive={!snapshot.active}
          isClickable
          onClick={openPicker}
          avatar={<BallFace src={faceSrc} state={state} />}
          progressBar={assignedUserId ? (
            <ForceBar last={last} peak={peak} />
          ) : (
            // One row, never both: until someone is picked the row asks who is punching.
            <div className="punching-ball-card__who">
              <span className="punching-ball-card__who-text">Who's punching?</span>
              <span className="punching-ball-card__who-hint">Tap to pick</span>
            </div>
          )}
          ariaLabel={ariaLabel}
        >
          <div className="punching-ball-card__state" data-state={state}>
            <span className="punching-ball-card__state-dot" aria-hidden="true" />
            {status}
          </div>
          <div className="punching-ball-card__stats">
            <span className="punching-ball-card__stat"><strong>{punches}</strong><em>Punches</em></span>
            <span className="punching-ball-card__stat punching-ball-card__stat--rate"><strong>{rate}</strong><em>PPM</em></span>
            <span className="punching-ball-card__stat"><strong>{peak == null ? '–' : count(peak)}</strong><em>Peak</em></span>
          </div>
        </BaseRealtimeCard>
      )}
      <UserPicker
        open={pickerOpen}
        participants={participants}
        currentUserId={assignedUserId}
        onAssign={(userId) => {
          logger.info('assignment-changed', { fromUserId: assignedUserId || null, toUserId: userId || null });
          onAssign?.(userId);
        }}
        onClose={closePicker}
        title="Who is punching?"
        dialogLabel="Choose who is punching"
      />
    </>
  );
}

PunchingBallCard.propTypes = {
  compact: PropTypes.bool,
  equipment: PropTypes.object,
  snapshot: PropTypes.object.isRequired,
  participants: PropTypes.array,
  assignedUserId: PropTypes.string,
  onAssign: PropTypes.func,
};

export default PunchingBallCard;
