/**
 * MixerHold: the way from an inline volume control to the full mixer. It
 * wraps the control without changing its look (`display: contents`); a
 * short tap still reaches the control exactly as before. Holding it opens
 * the compact ChannelMixerPanel on the control's channel:
 *
 * - touch or mouse: a press held HOLD_MS (≈600 ms);
 * - keyboard / remote: Enter held (auto-repeat) for HOLD_MS while the
 *   control has focus;
 * - gamepad: A held HOLD_MS while the control has focus.
 *
 * A press applies its level on release (the strip does that), so a hold
 * that opens the mixer applies nothing and has nothing to put back. Enter
 * is held back from the control until it is released: a short Enter then
 * activates the control on keyup, a held Enter opens the mixer instead.
 * Only a gamepad press, which a host loop may already have applied, is put
 * back. The hold is a shortcut only — a finger held on a strip moves it —
 * so a control also shows a MixerButton, the visible way in.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useAudioChannel } from '../runtime/useAudioChannel.js';
import { ChannelMixerPanel } from './ChannelMixerPanel.jsx';
import { getMixLogger as mixLog } from '../runtime/mixLog.js';

export const HOLD_MS = 600;
// A change this close before the press began is the press's own (a host's
// gamepad loop may click the control a frame before this one sees A held).
const PRESS_LEAD_MS = 120;
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

function sideOf(el) {
  if (!el || typeof window === 'undefined') return 'right';
  const target = el.firstElementChild || el;
  const rect = target.getBoundingClientRect?.();
  if (!rect || !(rect.width || rect.height)) return 'right';
  return rect.left + rect.width / 2 < (window.innerWidth || 0) / 2 ? 'left' : 'right';
}

export function MixerHold({ channel, children, holdMs = HOLD_MS, gamepad = true, onOpenChange = null, title = 'Sound' }) {
  const ch = useAudioChannel(channel);
  const rootRef = useRef(null);
  const [open, setOpen] = useState(false);
  const [side, setSide] = useState('right');
  const chRef = useRef(ch);
  chRef.current = ch;

  // When each value of the channel took effect, so a hold can undo its press.
  const historyRef = useRef([]);
  useEffect(() => {
    const h = historyRef.current;
    const last = h[h.length - 1];
    if (last && last.level === ch.level && last.muted === ch.muted) return;
    h.push({ t: now(), level: ch.level, muted: ch.muted });
    if (h.length > 8) h.shift();
  }, [ch.level, ch.muted]);

  const pressRef = useRef(null); // { t, firedAt? , source }
  const timerRef = useRef(null);
  const swallowClickRef = useRef(false);

  // Through a ref so `fire` stays the same function when a host passes an
  // inline onOpenChange: the gamepad poll below must outlive a re-render.
  const onOpenChangeRef = useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;
  const setOpenAndTell = useCallback((next) => {
    setOpen(next);
    onOpenChangeRef.current?.(next);
  }, []);

  const restoreBefore = useCallback((t) => {
    const before = [...historyRef.current].reverse().find((e) => e.t < t - PRESS_LEAD_MS) ?? null;
    const c = chRef.current;
    if (!before || before.level == null) return;
    if (before.level === c.level && before.muted === c.muted) return;
    const fail = (err) => mixLog().warn?.('audio-mix.hold.restore-failed', { channel, error: err?.message });
    // An absolute level unmutes, so a mute is put back after the level.
    const levelMoved = before.level !== c.level;
    const mutedAfterLevel = levelMoved ? false : c.muted;
    try {
      const pending = levelMoved ? c.set(before.level) : null;
      if (before.muted !== mutedAfterLevel) {
        Promise.resolve(pending).then(() => chRef.current.toggleMute()).catch(fail);
      } else if (pending) Promise.resolve(pending).catch(fail);
    } catch (err) { fail(err); }
  }, [channel]);

  const fire = useCallback((source) => {
    const press = pressRef.current;
    if (!press || press.fired) return;
    press.fired = true;
    clearTimeout(timerRef.current);
    if (source === 'gamepad') restoreBefore(press.t);
    setSide(sideOf(rootRef.current));
    mixLog().info?.('audio-mix.mixer.opened', { channel, via: source });
    setOpenAndTell(true);
  }, [channel, restoreBefore, setOpenAndTell]);

  const close = useCallback(() => setOpenAndTell(false), [setOpenAndTell]);

  // Touch and mouse.
  const onPointerDownCapture = (event) => {
    if (open || (event.button != null && event.button !== 0)) return;
    swallowClickRef.current = false;
    pressRef.current = { t: now(), source: 'press' };
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => fire('press'), holdMs);
  };
  const endPointer = (event) => {
    clearTimeout(timerRef.current);
    if (pressRef.current?.fired) {
      // No action on release, and the click that follows is swallowed too.
      event.preventDefault?.();
      event.stopPropagation?.();
      swallowClickRef.current = true;
    }
    pressRef.current = null;
  };
  const onClickCapture = (event) => {
    if (!swallowClickRef.current) return;
    swallowClickRef.current = false;
    event.preventDefault();
    event.stopPropagation();
  };
  const onContextMenuCapture = (event) => { event.preventDefault(); };

  // Keyboard / remote: Enter held repeats.
  const onKeyDownCapture = (event) => {
    if (event.key !== 'Enter' || open) return;
    // Held back from the control: it is activated on keyup, if not held long.
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) {
      pressRef.current = { t: now(), source: 'key', target: event.target };
      return;
    }
    const press = pressRef.current;
    if (press && !press.fired && now() - press.t >= holdMs) fire('key');
  };
  const onKeyUpCapture = (event) => {
    const press = pressRef.current;
    if (event.key !== 'Enter' || press?.source !== 'key') return;
    pressRef.current = null;
    event.preventDefault();
    event.stopPropagation();
    clearTimeout(timerRef.current);
    if (!press.fired) press.target?.click?.(); // detail 0: the control's keyboard path
  };

  // Gamepad A held while the control has focus.
  const [focused, setFocused] = useState(false);
  const onFocusCapture = () => setFocused(true);
  const onBlurCapture = (event) => {
    if (!rootRef.current?.contains(event.relatedTarget)) setFocused(false);
  };
  const padStateRef = useRef({ previous: null, heldSince: null });
  useEffect(() => {
    if (!focused) padStateRef.current = { previous: null, heldSince: null }; // fresh focus: wait for a new press
    if (!gamepad || !focused || open || typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') return undefined;
    let raf = null;
    let stopped = false;
    // Kept across a re-created effect, so a re-render mid-hold does not read A as already held.
    const st = padStateRef.current;
    let heldSince = st.heldSince;
    let previous = st.previous;
    const poll = () => {
      if (stopped) return;
      let pads = [];
      try { pads = [...navigator.getGamepads()].filter(Boolean); } catch (_) { pads = []; }
      const held = pads.some((p) => p?.buttons?.[0]?.pressed);
      if (previous === null) previous = held; // already held when focus came: wait for a new press
      else if (held && !previous) {
        heldSince = now();
        // A host loop may already have delivered this press as Enter keydown:
        // keep that one (it knows the target, and its keyup activates).
        if (!(pressRef.current?.source === 'key' && !pressRef.current.fired)) pressRef.current = { t: heldSince, source: 'gamepad' };
      } else if (!held) heldSince = null;
      previous = held;
      st.previous = previous;
      st.heldSince = heldSince;
      if (held && heldSince != null && now() - heldSince >= holdMs && pressRef.current && !pressRef.current.fired) {
        heldSince = null;
        st.heldSince = null;
        fire('gamepad');
      }
      if (!stopped) raf = requestAnimationFrame(poll);
    };
    raf = requestAnimationFrame(poll);
    return () => { stopped = true; if (raf !== null) cancelAnimationFrame(raf); };
  }, [gamepad, focused, open, holdMs, fire]);

  useEffect(() => () => clearTimeout(timerRef.current), []);

  return (
    <div
      ref={rootRef}
      className="mix-hold"
      style={{ display: 'contents' }}
      data-mix-hold={channel}
      data-activate-on-release=""
      onPointerDownCapture={onPointerDownCapture}
      onPointerUpCapture={endPointer}
      onPointerCancelCapture={endPointer}
      onClickCapture={onClickCapture}
      onContextMenuCapture={onContextMenuCapture}
      onKeyDownCapture={onKeyDownCapture}
      onKeyUpCapture={onKeyUpCapture}
      onFocusCapture={onFocusCapture}
      onBlurCapture={onBlurCapture}
    >
      {children}
      {open && typeof document !== 'undefined'
        ? createPortal(
          <ChannelMixerPanel open onClose={close} focusChannel={channel} side={side} gamepad={gamepad} title={title} />,
          document.body,
        )
        : null}
    </div>
  );
}

export default MixerHold;
