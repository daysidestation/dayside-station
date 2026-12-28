import { useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { isUnavailable, subscribe } from '../../backendAvailability.mjs';
import { Toast, ToastRegion } from '../Toast.jsx';
import { Button } from '../Button.jsx';

function StatusMessage({ anchor, children }) {
  const label = useRef(null);
  useLayoutEffect(() => {
    const main = anchor.current.closest('main');
    if (!children || !main || typeof ResizeObserver === 'undefined') return;
    const toast = label.current.closest('.ds-toasts');
    function position() {
      const pane = main.getBoundingClientRect();
      const focus = document.activeElement;
      if (toast.contains(focus)) return;
      const control = focus.getBoundingClientRect();
      const bottom = pane.bottom - 8;
      const overlaps = main.contains(focus) && control.bottom > bottom - toast.offsetHeight - 4;
      toast.style.top = overlaps ? `${pane.top + 8}px` : '';
      toast.style.bottom = overlaps ? 'auto' : `${innerHeight - bottom}px`;
      toast.style.right = `${innerWidth - pane.right}px`;
      toast.style.maxWidth = `${pane.width}px`;
    }
    const observer = new ResizeObserver(position);
    observer.observe(main);
    observer.observe(toast);
    document.addEventListener('focusin', position);
    document.addEventListener('scroll', position, true);
    position();
    return () => {
      observer.disconnect();
      document.removeEventListener('focusin', position);
      document.removeEventListener('scroll', position, true);
    };
  }, [anchor, children]);

  return <span ref={label} className="ds-chrome-status">{children}</span>;
}

export function ChromeStatus({ status: { pending, dirty, failed, retry, update } }) {
  const unavailable = useSyncExternalStore(subscribe, isUnavailable);
  let message;
  let action;
  if (failed) {
    message = failed;
    if (retry) action = <Button onClick={retry}>Retry</Button>;
  } else if (unavailable) message = 'Reconnecting';
  else if (pending > 0) message = 'Saving';
  else if (update) {
    message = 'Update available';
    if (pending === 0 && !dirty) action = <Button onClick={update}>Reload</Button>;
  }
  const anchor = useRef(null);

  return <>
    <span ref={anchor} hidden />
    <ToastRegion label="App status">
      <Toast role="status" tone={failed ? 'error' : 'info'}
        message={<StatusMessage anchor={anchor}>{message}</StatusMessage>}>
        {action}
      </Toast>
    </ToastRegion>
  </>;
}
