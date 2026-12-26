import React, { useEffect, useRef, useState } from 'react';
import { UnstyledButton } from '@mantine/core';
import { ConfirmModal } from '@/lib/ui';
import { daysideApiResponse } from '../../../lib/api.mjs';
import { ACCESS_API } from './accessLinks.js';
import { useAccessRead } from './useAccessModel.js';
import { OVERVIEW } from './words.js';

const MODE_PATH = `${ACCESS_API}/mode`;

const MEANS = {
  off: 'Requests are answered by the old checks. Nothing is logged.',
  warn: 'Requests are answered by the old checks. What the saved policy would refuse is logged as a warning.',
  enforce: 'The access rules decide. A request the policy does not allow is refused.',
};
// Switching to Warn takes nothing away, so its confirmation is plain. Switching to Off stops the log, so it is a caution.
const CONFIRM = {
  off: { title: 'Switch to Off', message: 'Warnings will stop being logged.', color: 'yellow',
    impact: 'While the station is in Off nothing records what the access rules would refuse, and the policy cannot be edited.' },
  warn: { title: 'Switch to Warn', message: 'Requests are checked against the policy and what it would refuse is logged. Nothing is refused.', color: null },
};
const REFUSALS = {
  administrator_required: 'This station lets the house network into Admin, and that is not enough to change the mode. Sign in as an administrator.',
  changed_concurrently: 'The mode was changed somewhere else at the same moment. This is the mode now.',
  enforce_active: 'The station is in Enforce. It is left only by the activation procedure.',
  enforce_needs_activation: 'Enforce is turned on by the activation procedure, not from here.',
  mode_unavailable: 'The switch record could not be read or saved. Nothing was changed.',
  invalid_mode: 'The server did not accept that mode. Nothing was changed.',
};

/**
 * The access mode: Off and Warn are switches, each behind a confirmation.
 * Enforce is a state with its checklist, never a switch.
 * `fallbackMode` is the mode the model reported, shown when the mode route cannot be read.
 */
export default function ModeControl({ fallbackMode, onChanged }) {
  const { data, error, reload } = useAccessRead(MODE_PATH, 'access mode');
  const [asking, setAsking] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);
  // The server keeps the model for five seconds, so the page is read again once that has passed.
  const later = useRef(null);
  useEffect(() => () => clearTimeout(later.current), []);
  const mode = data?.mode ?? fallbackMode ?? null;
  const readOnly = !data || mode === 'enforce';
  const missing = data?.enforce?.missing ?? [];

  async function change() {
    const target = asking;
    setBusy(true);
    setNotice(null);
    try {
      const response = await daysideApiResponse(MODE_PATH, { method: 'POST', data: { mode: target } });
      const body = await response.json().catch(() => null);
      if (response.ok) setNotice({ tone: 'done', text: `Switched to ${target === 'off' ? 'Off' : 'Warn'}. The running server follows within 15 seconds.` });
      else setNotice({ tone: 'problem', text: REFUSALS[body?.code]
        ?? (response.status === 401 || response.status === 403 ? 'Only an administrator can change the mode.' : 'The mode could not be changed. Nothing was changed.') });
    } catch {
      setNotice({ tone: 'problem', text: 'The server could not be reached. The mode was not changed.' });
    } finally {
      setBusy(false);
      setAsking(null);
      reload();
      onChanged?.();
      clearTimeout(later.current);
      later.current = setTimeout(() => onChanged?.(), 5500);
    }
  }

  const part = (name, label) => {
    const current = mode === name;
    return <UnstyledButton key={name} className={`access-mode__part${current ? ' access-mode__part--current' : ''}`}
      aria-pressed={current} disabled={readOnly || current || busy} onClick={() => setAsking(name)}>{label}</UnstyledButton>;
  };

  // The steps as the server words them, without the config key each ends in: those are in the runbook.
  const steps = missing.map(item => item.replace(/\s*\([^)]*\)(?=\.?$)/, ''));
  const RUNBOOK = 'Enforce is turned on by the activation procedure in the rollout runbook, not from here.';

  return <div className="access-mode" role="group" aria-label="Access mode">
    <div className="access-mode__row">
      <span className="access-mode__label">Mode</span>
      <div className="access-mode__track">
        {part('off', 'Off')}
        {part('warn', 'Warn')}
        {mode === 'enforce' && <span className="access-mode__part access-mode__part--current" aria-current="true">Enforce</span>}
      </div>
      <p className="access-mode__means">{mode ? MEANS[mode] : 'The mode could not be read.'}</p>
    </div>
    {error && <p className="access-mode__notice access-mode__notice--problem" role="alert">
      {error.status === 401 || error.status === 403 ? 'Only an administrator can read or change the mode.'
        : 'The mode switch could not be read just now, so it cannot be changed from here.'}</p>}
    {notice && <p className={`access-mode__notice access-mode__notice--${notice.tone}`} role={notice.tone === 'problem' ? 'alert' : 'status'}>{notice.text}</p>}
    {data && mode !== 'enforce' && <div className="access-mode__row">
      <span className="access-mode__label">Enforce</span>
      {steps.length > 0 ? <div className="access-mode__enforce">
        <p className="access-mode__left">{OVERVIEW.stepsLeft(steps.length)}</p>
        <ol>{steps.map(item => <li key={item}>{item}</li>)}</ol>
        <p className="access-mode__runbook">{RUNBOOK}</p>
      </div> : <p className="access-mode__enforce">Ready. {RUNBOOK}</p>}
    </div>}
    <ConfirmModal opened={Boolean(asking)} onClose={() => setAsking(null)} onConfirm={change} loading={busy}
      title={CONFIRM[asking]?.title ?? 'Switch mode'} message={CONFIRM[asking]?.message}
      impact={CONFIRM[asking]?.impact} confirmColor={CONFIRM[asking]?.color ?? null}
      confirmLabel={CONFIRM[asking]?.title ?? 'Switch'} />
  </div>;
}
