import { useEffect, useRef } from 'react';

const TURNS = ['ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown'];

/**
 * A television remote has arrows, one button and Back. The arrows go round the buttons, and Back finds the last of them,
 * which leaves: the first press shows the way out and the second takes it.
 *
 * @param {object} root ref to the element whose buttons take part
 * @param {object} options
 * @param {boolean} options.on
 * @param {boolean} options.stageArrows what is on the stage turns with left and right now, so only up and down go round,
 *   past the buttons inside `stage`
 * @param {string} options.stage selector of the stage
 * @param {boolean} [options.asleep] the buttons are out of sight. The key that brings them back presses none of them
 * @param {() => void} [options.onWake] a key that is meant for the buttons
 */
export function useRemoteKeys(root, options) {
  const latest = useRef(options); latest.current = options;
  const { on } = options;
  useEffect(() => {
    if (!on) return undefined;
    const onKey = event => {
      const { stageArrows, stage, asleep, onWake } = latest.current;
      const { key } = event;
      if (stageArrows && TURNS.includes(key)) return;
      const focused = document.activeElement, press = key === 'Enter' || key === ' ';
      if (press && stage && focused?.closest(stage)) return;
      const take = () => { event.preventDefault(); event.stopImmediatePropagation(); };
      onWake?.();
      if (asleep && (press || key === 'Escape')) { take(); return; }
      const buttons = [...root.current?.querySelectorAll('button:not(:disabled)') ?? []].filter(button => !button.closest(stageArrows ? stage : '[inert]'));
      if (!buttons.length) return;
      const now = buttons.indexOf(focused);
      const go = index => { take(); buttons[(index + buttons.length) % buttons.length].focus(); };
      const sideways = !stageArrows && focused?.type !== 'range';
      // A gamepad's or a phone's press arrives as a made-up key, which no browser turns into a click.
      if (key === 'Enter' && event.__gamepadSynthetic && now >= 0) { take(); buttons[now].click(); }
      else if (key === 'Escape') {
        if (now !== buttons.length - 1) { go(-1); return; }
        take();
        buttons[now].click();
      } else if (key === 'ArrowDown' || (sideways && key === 'ArrowRight')) go(now + 1);
      else if (key === 'ArrowUp' || (sideways && key === 'ArrowLeft')) go(now < 0 ? -1 : now - 1);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [on, root]);
}
