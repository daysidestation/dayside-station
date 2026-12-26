import React, { useEffect, useRef, useState } from 'react';
import { UnstyledButton } from '@mantine/core';
import { ConfirmModal } from '@/lib/ui';
import { daysideApiResponse } from '../../../lib/api.mjs';
import { ACCESS_API } from './accessLinks.js';
import { useAccessRead } from './useAccessModel.js';
import { COMMON, LOG_NAME, MODE, OVERVIEW } from './words.js';

const MODE_PATH = `${ACCESS_API}/mode`;

// Switching to Warn takes nothing away, so its confirmation is plain. Switching to Off stops the log, so it is a caution.
const CONFIRM = { off: { ...MODE.confirm.off, color: 'yellow' }, warn: { ...MODE.confirm.warn, color: null } };

/**
 * The access mode: Off and Warn are switches, each behind a confirmation.
 * Enforce is a state with its checklist, never a switch.
 * `fallbackMode` is the mode the model reported, shown when the mode route cannot be read.
 */
export default function ModeControl({ fallbackMode, onChanged }) {
  const { data, error, reload } = useAccessRead(MODE_PATH, LOG_NAME.mode);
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
      if (response.ok) setNotice({ tone: 'done', text: MODE.switched(target === 'off' ? 'off' : 'warn') });
      else setNotice({ tone: 'problem', text: MODE.refusals[body?.code]
        ?? (response.status === 401 || response.status === 403 ? MODE.onlyAdminChanges : MODE.notChanged) });
    } catch {
      setNotice({ tone: 'problem', text: COMMON.unreachableUnchanged });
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

  return <div className="access-mode" role="group" aria-label={MODE.group}>
    <div className="access-mode__row">
      <span className="access-mode__label">{MODE.label}</span>
      <div className="access-mode__track">
        {part('off', MODE.name.off)}
        {part('warn', MODE.name.warn)}
        {mode === 'enforce' && <span className="access-mode__part access-mode__part--current" aria-current="true">{MODE.name.enforce}</span>}
      </div>
      <p className="access-mode__means">{mode ? MODE.means[mode] : MODE.unread}</p>
    </div>
    {error && <p className="access-mode__notice access-mode__notice--problem" role="alert">
      {error.status === 401 || error.status === 403 ? MODE.onlyAdminReads : MODE.switchUnread}</p>}
    {notice && <p className={`access-mode__notice access-mode__notice--${notice.tone}`} role={notice.tone === 'problem' ? 'alert' : 'status'}>{notice.text}</p>}
    {data && mode !== 'enforce' && <div className="access-mode__row">
      <span className="access-mode__label">{MODE.name.enforce}</span>
      {steps.length > 0 ? <div className="access-mode__enforce">
        <p className="access-mode__left">{OVERVIEW.stepsLeft(steps.length)}</p>
        <ol>{steps.map(item => <li key={item}>{item}</li>)}</ol>
        <p className="access-mode__runbook">{MODE.runbook}</p>
      </div> : <p className="access-mode__enforce">{MODE.ready} {MODE.runbook}</p>}
    </div>}
    <ConfirmModal opened={Boolean(asking)} onClose={() => setAsking(null)} onConfirm={change} loading={busy}
      title={CONFIRM[asking]?.title ?? MODE.switchMode} message={CONFIRM[asking]?.message}
      impact={CONFIRM[asking]?.impact} confirmColor={CONFIRM[asking]?.color ?? null}
      confirmLabel={CONFIRM[asking]?.title ?? MODE.switchWord} />
  </div>;
}
