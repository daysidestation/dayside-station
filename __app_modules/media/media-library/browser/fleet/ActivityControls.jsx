import React, { useState } from 'react';
import { DaysideAPI } from '../../../../../frontend/src/lib/api.mjs';
import { controlsOf } from '../../../../../shared/contracts/device-activity/contexts.mjs';
import { uuid } from '../peek/RemoteSessionController.js';
import mediaLog from '../logging/mediaLog.js';
import { PlainButton } from '../shared/PlainButton.jsx';

/**
 * What the app on a screen says may be done to it now, as it says it: this page knows no app and no control by name.
 * One that loses something asks first, in place.
 */
export function ActivityControls({ deviceId, activity }) {
  const entry = activity?.activities.find(row => row.primary);
  const [asked, setAsked] = useState(null);
  const [sending, setSending] = useState(null);
  const [failed, setFailed] = useState(null);
  const controls = controlsOf(entry);
  if (!controls.length || activity.status?.reachable === false) return null;
  const key = control => entry.id + ' ' + control.id;

  async function send(control) {
    setAsked(null);
    setFailed(null);
    setSending(key(control));
    try {
      await DaysideAPI(`api/v1/device/${encodeURIComponent(deviceId)}/activity-control`, {
        commandId: uuid(), activityId: entry.id, action: control.id, ...(control.confirm && { confirmed: true }),
      }, 'POST');
    } catch (error) {
      mediaLog.fleetCommandFailed({ deviceId, action: control.id, error: error?.message ?? String(error) });
      setFailed({ of: entry.id, words: `${control.label} did not work` });
    } finally { setSending(null); }
  }

  const waiting = controls.find(control => control.confirm && control.available !== false && key(control) === asked);
  if (waiting) return <>
    <PlainButton className="fleet-act fleet-act--second" onClick={() => send(waiting)}>Yes, {waiting.label.toLowerCase()}</PlainButton>
    <PlainButton className="fleet-act" onClick={() => setAsked(null)}>Cancel</PlainButton>
  </>;
  return <>
    {controls.map(control => <PlainButton key={control.id} className="fleet-act" disabled={control.available === false || sending === key(control)}
      onClick={() => (control.confirm ? setAsked(key(control)) : send(control))}>{control.label}</PlainButton>)}
    {failed?.of === entry.id && <span className="fleet-card-why" role="status">{failed.words}</span>}
  </>;
}
