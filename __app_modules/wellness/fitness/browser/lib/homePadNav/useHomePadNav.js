// useHomePadNav — the garage home view by D-pad, stick or arrow keys.
//
// Arrows move real DOM focus between the view's targets (every enabled button,
// role="button", link and [data-pad-target] inside `rootRef`) in spatial order
// (spatialFocus.js); A / Enter presses the focused one; B / Escape is left
// alone. Gamepad input comes through useGamepadKeys, so it is the same pad
// reading the Rewards Board and the reward flow already use.
//
// - No ring until the pad or keyboard is first used: the first press only
//   lands focus (on what was last touched or focused, else the lowest
//   [data-pad-default] rank, else the top-left target) and shows the ring there.
// - A touch tap still works as before and moves focus to what was tapped.
// - Suspended whenever anything owns input over home: `active` false (the
//   player is up, another view is showing) or a BLOCKER is on screen (the
//   reward flow, the Rewards Board, the fingerprint UnlockPrompt, voice feedback,
//   the emergency overlay). Their own key handling is untouched; on the way
//   back focus returns to the target that opened them (or, if it is gone, to
//   the target nearest where it was).
// - A target that acts on pointerdown rather than click (the nav rail)
//   carries data-pad-activate="pointerdown"; a control whose
//   press must never be faked (a long-press reload) carries data-pad-skip.
import { useEffect, useRef, useState } from 'react';
import getLogger from '@/lib/logging/Logger.js';
import { useGamepadKeys } from '../useGamepadKeys.js';
import { keyDirection, nextInDirection, nearestTo } from './spatialFocus.js';
import './homePadNav.scss';

const TARGETS = 'button:not([disabled]), [role="button"]:not([aria-disabled="true"]), a[href], [data-pad-target]';
/**
 * Drawn on screen = something else owns the keys; home neither moves nor claims
 * one. Any dialog counts, modal or not: the workout coin ceremony is a plain
 * role="dialog" over home that takes Enter/Escape itself.
 */
export const PAD_BLOCKERS = '[role="dialog"], [role="alertdialog"], [aria-modal="true"], .emergency-overlay, .voice-memo-overlay';
const SKIP = '[aria-hidden="true"], [inert], [data-pad-skip], .is-placeholder';
const RING_ATTR = 'data-pad-focus';

let _logger;
const logger = () => (_logger ||= getLogger().child({ component: 'fitness-home-pad' }));

function isTarget(root, el) {
  return Boolean(root && el && el !== root && root.contains(el) && el.matches?.(TARGETS)
    && !el.closest(SKIP) && !el.closest(PAD_BLOCKERS) && drawn(el.getBoundingClientRect()));
}

const drawn = (r) => Boolean(r && r.width > 0 && r.height > 0);
const centreOf = (r) => ({ x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 });
const blockedNow = () => typeof document !== 'undefined'
  && [...document.querySelectorAll(PAD_BLOCKERS)].some((el) => drawn(el.getBoundingClientRect()));
const typing = (el) => Boolean(el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable));

/** The nearest ancestor (inside root) that clips its content: a scrolling list. */
function clipperOf(el, root) {
  for (let a = el.parentElement; a && a !== root; a = a.parentElement) {
    const cs = getComputedStyle(a);
    if (/auto|scroll|hidden/.test(`${cs.overflowX} ${cs.overflowY}`)) return a;
  }
  return null;
}

const overlaps = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 4
  && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 4;

// How far the outside ring reaches past a target (homePadNav.scss: offset 4 + width 6).
const RING_REACH = 10;

/** The outside ring fits where it is drawn; else it is drawn inside the target ('inset'), never cropped. */
function ringFits(el, root) {
  const clip = clipperOf(el, root);
  if (!clip) return true;
  const r = el.getBoundingClientRect();
  const c = clip.getBoundingClientRect();
  return r.left - RING_REACH >= c.left && r.top - RING_REACH >= c.top
    && r.right + RING_REACH <= c.right && r.bottom + RING_REACH <= c.bottom;
}

/**
 * Every target in `root` with where it is drawn. A target scrolled out of its
 * list's view counts only from inside that same list (`from`), so down from
 * the last visible session row scrolls the list, but nothing outside the list
 * ever jumps into its hidden rows.
 */
export function padTargets(root, from = null) {
  if (!root) return [];
  const out = [];
  for (const el of root.querySelectorAll(TARGETS)) {
    if (el.closest(SKIP) || el.closest(PAD_BLOCKERS)) continue;
    const rect = el.getBoundingClientRect();
    if (!drawn(rect)) continue;
    const clip = clipperOf(el, root);
    if (clip && !overlaps(rect, clip.getBoundingClientRect()) && !(from && clip.contains(from))) continue;
    out.push({ item: el, rect });
  }
  return out;
}

/** The nearest ancestor (inside root) that scrolls: overflow auto/scroll, never a merely clipping one. */
function scrollerOf(el, root) {
  for (let a = el.parentElement; a && a !== root; a = a.parentElement) {
    const cs = getComputedStyle(a);
    if (/auto|scroll/.test(`${cs.overflowX} ${cs.overflowY}`)) return a;
  }
  return null;
}

/**
 * Bring a target into its list's view by the least scroll. Only that one
 * scrolling list moves (no scrollIntoView, which would also shift
 * overflow:hidden panels and the page); a target already in view moves nothing.
 * The list's scroll-padding is what it covers at its edges (a sticky header, a fade).
 */
function reveal(el, root) {
  const list = scrollerOf(el, root);
  if (!list) return;
  const r = el.getBoundingClientRect();
  const c = list.getBoundingClientRect();
  const cs = getComputedStyle(list);
  const top = c.top + (parseFloat(cs.scrollPaddingTop) || 0);
  const bottom = c.bottom - (parseFloat(cs.scrollPaddingBottom) || 0);
  if (r.bottom > bottom) list.scrollTop += r.bottom - bottom;
  else if (r.top < top) list.scrollTop -= top - r.top;
  if (r.right > c.right) list.scrollLeft += r.right - c.right;
  else if (r.left < c.left) list.scrollLeft -= c.left - r.left;
}

// True while this module dispatches its own pointerdown (a pad press), which
// must not count as a touch.
let synthetic = false;

/** Press a target the way a tap would. */
export function activatePadTarget(el) {
  if (el.dataset?.padActivate === 'pointerdown') {
    const Ctor = typeof PointerEvent === 'function' ? PointerEvent : MouseEvent;
    synthetic = true;
    try {
      el.dispatchEvent(new Ctor('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerType: 'mouse', isPrimary: true }));
    } finally { synthetic = false; }
    return;
  }
  el.click();
}

/**
 * @param {{ rootRef: { current: HTMLElement|null }, active: boolean }} p
 */
export function useHomePadNav({ rootRef, active }) {
  const [blocked, setBlocked] = useState(false);
  const live = useRef({ active, blocked });
  live.current = { active, blocked };
  // ringOn: the pad/keyboard is in use (a touch turns it off). ringBefore: it
  // was on when home was suspended. last: the target focus returns to.
  const s = useRef({ ringOn: false, ringBefore: false, last: null, ringEl: null });

  const suspended = () => !live.current.active || live.current.blocked || blockedNow();

  const paint = () => {
    const st = s.current;
    const el = typeof document !== 'undefined' ? document.activeElement : null;
    const want = st.ringOn && !suspended() && isTarget(rootRef.current, el) ? el : null;
    if (st.ringEl && st.ringEl !== want) st.ringEl.removeAttribute(RING_ATTR);
    if (want) want.setAttribute(RING_ATTR, ringFits(want, rootRef.current) ? '' : 'inset');
    st.ringEl = want;
  };

  const remember = (el) => { s.current.last = { el, point: centreOf(el.getBoundingClientRect()) }; };

  const focusTarget = (el) => {
    el.focus({ preventScroll: true });
    reveal(el, rootRef.current);
    remember(el);
    paint();
  };

  /** Where the first press lands: the focused or last-touched target, else the view's default. */
  const landing = (root) => {
    const { last } = s.current;
    if (last?.el?.isConnected && isTarget(root, last.el)) return last.el;
    const targets = padTargets(root);
    if (last) return nearestTo(last.point, targets);
    // [data-pad-default="1"] before "2", then document order.
    const preferred = [...root.querySelectorAll('[data-pad-default]')]
      .map((el, i) => ({ el, rank: Number(el.getAttribute('data-pad-default')) || 9, i }))
      .sort((a, b) => (a.rank - b.rank) || (a.i - b.i))
      .find(({ el }) => isTarget(root, el));
    if (preferred) return preferred.el;
    targets.sort((a, b) => (a.rect.top - b.rect.top) || (a.rect.left - b.rect.left));
    return targets[0]?.item || null;
  };

  // true = the key was used here. Keyboard and pad both come through here.
  const handleKey = (key) => {
    const root = rootRef.current;
    if (!root || suspended()) return false;
    const dir = keyDirection(key);
    if (!dir && key !== 'Enter') return false; // B / Escape: nothing on home
    const el = document.activeElement;
    const lost = !el || el === document.body || !el.isConnected;
    if (!lost && (typing(el) || !root.contains(el))) return false; // typing, or focus is elsewhere
    const focused = isTarget(root, el) ? el : null;
    if (!focused && !lost) {
      // Focus sits on something on home that is not a stop (the footer's device
      // strip after a tap): an arrow reclaims it from there; Enter stays its own.
      if (!dir) return false;
      const next = nextInDirection(el.getBoundingClientRect(), padTargets(root, el), dir) || landing(root);
      if (!next) return false;
      s.current.ringOn = true;
      focusTarget(next);
      return true;
    }
    if (!s.current.ringOn || !focused) {
      const land = focused || landing(root);
      if (!land) return false;
      s.current.ringOn = true;
      focusTarget(land);
      return true;
    }
    if (key === 'Enter') {
      logger().info('home-pad.activate', { target: String(focused.className || focused.tagName).slice(0, 80) });
      remember(focused);
      activatePadTarget(focused);
      return true;
    }
    const next = nextInDirection(focused.getBoundingClientRect(), padTargets(root, focused).filter((c) => c.item !== focused), dir);
    if (next) focusTarget(next);
    return true; // an edge stops, and the page never scrolls under the ring
  };
  const handleKeyRef = useRef(handleKey);
  handleKeyRef.current = handleKey;

  useGamepadKeys(active && !blocked, (key) => handleKeyRef.current(key));

  // What owns input over home, re-read as the page changes.
  useEffect(() => {
    if (!active || typeof MutationObserver === 'undefined') { setBlocked(false); return undefined; }
    // Re-read at most once a frame: the body subtree changes often, the answer rarely.
    const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : (fn) => setTimeout(fn, 16);
    const unraf = typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame : clearTimeout;
    let pending = null;
    const check = () => { pending = null; setBlocked(blockedNow()); };
    check();
    const mo = new MutationObserver(() => { if (pending === null) pending = raf(check); });
    mo.observe(document.body, { childList: true, subtree: true });
    return () => { mo.disconnect(); if (pending !== null) unraf(pending); };
  }, [active]);

  // Keyboard (and the Bluetooth remote, which arrives as keys). Capture phase,
  // so a target's own Enter handler never presses it a second time.
  useEffect(() => {
    if (!active) return undefined;
    const onKeyDown = (e) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      // An activate-on-release control (a volume strip) owns its Enter: down starts the press, up applies it.
      if (e.key === 'Enter' && e.target?.closest?.('[data-activate-on-release]')) return;
      if (e.key === 'Enter' && e.repeat) {
        // A held Enter presses once: swallow the repeats on a home target.
        if (!suspended() && isTarget(rootRef.current, document.activeElement)) { e.preventDefault(); e.stopPropagation(); }
        return;
      }
      if (handleKeyRef.current(e.key)) { e.preventDefault(); e.stopPropagation(); }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [active, rootRef]);

  // A touch anywhere puts the ring away (the next key brings it back) and
  // focuses the target it hit; focus moving anywhere repaints the ring.
  useEffect(() => {
    const root = rootRef.current;
    if (!active || !root) return undefined;
    const onPointerDown = (e) => {
      if (synthetic) return;
      s.current.ringOn = false;
      s.current.ringBefore = false;
      const el = e.target?.closest?.(TARGETS);
      if (isTarget(root, el)) {
        if (document.activeElement !== el) el.focus({ preventScroll: true });
        remember(el);
      }
      paint();
    };
    const onFocusIn = (e) => { if (isTarget(root, e.target)) remember(e.target); paint(); };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', paint);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('focusout', paint);
    };
  }, [active, rootRef]);

  // Hand-back: when what owned input goes away, focus returns to the opener.
  // The ring comes back only if it was on when home was suspended.
  const wasSuspended = useRef(!active);
  useEffect(() => {
    const now = !active || blocked;
    if (now) {
      if (!wasSuspended.current) { s.current.ringBefore = s.current.ringOn; s.current.ringOn = false; }
      wasSuspended.current = true;
      paint();
      return;
    }
    if (!wasSuspended.current) return;
    wasSuspended.current = false;
    s.current.ringOn = s.current.ringBefore;
    s.current.ringBefore = false;
    const root = rootRef.current;
    if (!root) return;
    // Focus still on something real (a target, or a control the closing overlay
    // chose) stays put; only focus left on nothing (the body, a removed node) comes back.
    const el = document.activeElement;
    if (el && el !== document.body && el.isConnected) { paint(); return; }
    const { last } = s.current;
    const back = last?.el?.isConnected && isTarget(root, last.el)
      ? last.el
      : (last ? nearestTo(last.point, padTargets(root)) : null);
    if (back) back.focus({ preventScroll: true });
    paint();
  }, [active, blocked, rootRef]);
}
