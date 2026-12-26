import React, { useEffect, useRef, useState } from 'react';
import { UnstyledButton } from '@mantine/core';
import { ConfirmModal } from '@/lib/ui';
import { daysideApiResponse } from '../../../lib/api.mjs';
import { ACCESS_API } from './accessLinks.js';
import { useAccessRead } from './useAccessModel.js';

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

  return <div className="access-mode" role="group" aria-label="Access mode">
    <div className="access-mode__track">
      {part('off', 'Off')}
      {part('warn', 'Warn')}
      <span className={`access-mode__part access-mode__part--state${mode === 'enforce' ? ' access-mode__part--current' : ''}`}
        aria-current={mode === 'enforce' ? 'true' : undefined}>
        Enforce{mode !== 'enforce' && data && <small>{data.enforce?.ready ? 'Ready to activate' : 'Needs activation'}</small>}
      </span>
    </div>
    <p className="access-mode__means">{mode ? MEANS[mode] : 'The mode could not be read.'}</p>
    {error && <p className="access-mode__notice access-mode__notice--problem" role="alert">
      {error.status === 401 || error.status === 403 ? 'Only an administrator can read or change the mode.'
        : 'The mode switch could not be read just now, so it cannot be changed from here.'}</p>}
    {notice && <p className={`access-mode__notice access-mode__notice--${notice.tone}`} role={notice.tone === 'problem' ? 'alert' : 'status'}>{notice.text}</p>}
    {data && mode !== 'enforce' && (missing.length > 0 ? <details className="access-mode__enforce">
      <summary>Enforce still needs {missing.length === 1 ? '1 thing' : `${missing.length} things`} before it can be activated</summary>
      <p>Enforce is not switched on from here. The activation procedure still needs:</p>
      <ul>{missing.map(item => <li key={item}>{item}</li>)}</ul>
      {data.enforce?.procedure && <p>Procedure: <span className="access__id">{data.enforce.procedure}</span></p>}
    </details> : <div className="access-mode__enforce">
      <p>Enforce is not switched on from here. Nothing is missing; the activation procedure turns it on.</p>
      {data.enforce?.procedure && <p>Procedure: <span className="access__id">{data.enforce.procedure}</span></p>}
    </div>)}
    <ConfirmModal opened={Boolean(asking)} onClose={() => setAsking(null)} onConfirm={change} loading={busy}
      title={CONFIRM[asking]?.title ?? 'Switch mode'} message={CONFIRM[asking]?.message}
      impact={CONFIRM[asking]?.impact} confirmColor={CONFIRM[asking]?.color ?? null}
      confirmLabel={CONFIRM[asking]?.title ?? 'Switch'} />
  </div>;
}
