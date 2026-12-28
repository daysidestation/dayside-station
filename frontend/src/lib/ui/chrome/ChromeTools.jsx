import { useRef } from 'react';
import { Button } from '../Button.jsx';
import { useDismissLayer } from '../dismiss/useDismissLayer.js';
import { useOverlayFocusReturn } from '../dismiss/useOverlayFocusReturn.js';

export function FocusModeControl({ active, onChange }) {
  const trigger = useRef(null);
  useDismissLayer(active, () => onChange(false), {
    isActive: () => !document.querySelector('[aria-modal="true"]'),
  });
  useOverlayFocusReturn(active, trigger);
  return <Button ref={trigger} variant="plain" density="compact" onClick={() => onChange(!active)}>
    {active ? 'Exit focus mode' : 'Enter focus mode'}
  </Button>;
}

export function ChromeTools({ tools = {}, children }) {
  const { date, search, capture, history, notifications, assistant, feedback, player } = tools;
  return <>
    {notifications}
    {(date || search || capture || history) && <div role="toolbar" aria-label="View tools">
      {date}{search}{capture}{history}
    </div>}
    {children}
    {assistant}
    {feedback}
    {player}
  </>;
}
