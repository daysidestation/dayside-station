import React, { useEffect, useState } from 'react';
import { DaysideAPI } from '../../../../../frontend/src/lib/api.mjs';
import { controlsOf } from '../../../../../shared/contracts/device-activity/contexts.mjs';
import { uuid } from '../peek/RemoteSessionController.js';
import mediaLog from '../logging/mediaLog.js';
import { PlainButton } from '../shared/PlainButton.jsx';
import './Fleet.scss';

/** How long the words that a screen answered with stay. */
const SAID_MS = 30_000;

/**
 * What the app on a screen says may be done to it now, as it says it: this page knows no app and no control by name.
 * One that loses something asks first, in place. What the screen says of it stays a while, also when the app has gone.
 */
export function ActivityControls({ deviceId, activity }) {
  const entry = activity?.activities.find(row => row.primary);
  const [asked, setAsked] = useState(null);
  const [sending, setSending] = useState(null);
  const [failed, setFailed] = useState(null);
  const [said, setSaid] = useState(null);
  useEffect(() => {
    if (!said) return undefined;
    const id = setTimeout(() => setSaid(null), SAID_MS);
    return () => clearTimeout(id);
  }, [said]);
  const words = said?.of === deviceId && <span className="fleet-card-why" role="status">{said.words}</span>;
  const controls = controlsOf(entry);
  if (!controls.length || activity.status?.reachable === false) return words || null;
  const key = control => entry.id + ' ' + control.id;

  async function send(control) {
    setAsked(null);
    setFailed(null);
    setSaid(null);
    setSending(key(control));
    try {
      const answer = await DaysideAPI(`api/v1/device/${encodeURIComponent(deviceId)}/activity-control`, {
        commandId: uuid(), activityId: entry.id, action: control.id, ...(control.confirm && { confirmed: true }),
      }, 'POST');
      if (answer?.note) setSaid({ of: deviceId, words: answer.note });
    } catch (error) {
      mediaLog.fleetCommandFailed({ deviceId, action: control.id, error: error?.message ?? String(error) });
      setFailed({ of: entry.id, words: `${control.label} did not work` });
    } finally { setSending(null); }
  }

  const waiting = controls.find(control => control.confirm && control.available !== false && key(control) === asked);
  if (waiting) return <>
    {waiting.warning && <span className="fleet-card-why">{waiting.warning}</span>}
    <PlainButton className="fleet-act fleet-act--second" onClick={() => send(waiting)}>Yes, {waiting.label.toLowerCase()}</PlainButton>
    <PlainButton className="fleet-act" onClick={() => setAsked(null)}>Cancel</PlainButton>
  </>;
  return <>
    {controls.map(control => <PlainButton key={control.id} className="fleet-act" disabled={control.available === false || sending === key(control)}
      onClick={() => (control.confirm ? setAsked(key(control)) : send(control))}>{control.label}</PlainButton>)}
    {failed?.of === entry.id && <span className="fleet-card-why" role="status">{failed.words}</span>}
    {words}
  </>;
}
