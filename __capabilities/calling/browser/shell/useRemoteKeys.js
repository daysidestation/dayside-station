import { useEffect } from 'react';

/**
 * A television remote has arrows, one button and Back. The arrows go round the buttons, and Back finds the last of them,
 * which leaves: the first press shows the way out and the second takes it.
 *
 * @param {object} root ref to the element whose buttons take part
 * @param {{ on: boolean, stageArrows: boolean, stage: string }} options `stageArrows`: what is on the stage turns with
 *   left and right now, so only up and down go round, past the buttons inside `stage`
 */
export function useRemoteKeys(root, { on, stageArrows, stage }) {
  useEffect(() => {
    if (!on) return undefined;
    const onKey = event => {
      const buttons = [...root.current?.querySelectorAll('button:not(:disabled)') ?? []].filter(button => !button.closest(stageArrows ? stage : '[inert]'));
      if (!buttons.length) return;
      const now = buttons.indexOf(document.activeElement);
      const go = index => { event.preventDefault(); event.stopImmediatePropagation(); buttons[(index + buttons.length) % buttons.length].focus(); };
      const back = now < 0 ? -1 : now - 1;
      const sideways = !stageArrows && document.activeElement?.type !== 'range';
      if (event.key === 'Escape') {
        if (now !== buttons.length - 1) { go(-1); return; }
        event.preventDefault(); event.stopImmediatePropagation();
        buttons[now].click();
      } else if (event.key === 'ArrowDown' || (sideways && event.key === 'ArrowRight')) go(now + 1);
      else if (event.key === 'ArrowUp' || (sideways && event.key === 'ArrowLeft')) go(back);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [on, root, stage, stageArrows]);
}
