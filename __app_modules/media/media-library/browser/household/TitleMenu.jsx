// household/TitleMenu.jsx
// The menu of any title, where it is drawn: a right-click, a press and hold on touch, or the menu key (Shift+F10) on
// the focused title. One listener for the whole Library and one menu, which is the row's ⋯ (ItemMenu.jsx) opened at
// the pointer; titleAt.js says which title. With Shift held the browser's own menu opens. A tap still opens the page.
import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { usePlayingOn } from '../fleet/usePlayingOn.js';
import mediaLog from '../logging/mediaLog.js';
import { ItemMenu } from './ItemMenu.jsx';
import { titleAt } from './titleAt.js';
import { useFavourites } from './useHousehold.js';
import { useItemVerbs } from './useItemVerbs.jsx';
import './TitleMenu.scss';

const HOLD_MS = 500;
const SLOP_PX = 10;
const TYPED_IN = 'input, textarea, select, [contenteditable="true"]';
// A control that opens a list of its own when it is held (a ▶, search/PlayChoice.jsx).
const HAS_OWN = '[aria-haspopup]';

const OpenContext = createContext(false);
/** Whether a title's menu is open: an open search stays open under it. */
export const useTitleMenuOpen = () => useContext(OpenContext);

/** Calls `open({ title, at, via })` for each of the three ways. */
function useTitlePresses(open) {
  const latest = useRef(open);
  latest.current = open;
  useEffect(() => {
    let hold = null;
    let held = false;
    const drop = () => { clearTimeout(hold?.timer); hold = null; };
    const ask = (target, at, via) => {
      const title = target instanceof Element ? titleAt(target) : null;
      if (title) latest.current({ title, at, via });
      return !!title;
    };
    const onContextMenu = (event) => {
      if (event.defaultPrevented) return;
      // Android says a long press this way as well.
      if (held) { event.preventDefault(); return; }
      if (event.shiftKey || event.target.closest?.(TYPED_IN)) return;
      const touch = !!hold;
      drop();
      if (!ask(event.target, { x: event.clientX, y: event.clientY }, touch ? 'hold' : 'pointer')) return;
      event.preventDefault();
      held = touch;
    };
    const onKeyDown = (event) => {
      if (event.defaultPrevented || !(event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10'))) return;
      const target = document.activeElement;
      if (!target || target.closest(TYPED_IN)) return;
      const box = target.getBoundingClientRect();
      if (ask(target, { x: box.left + Math.min(24, box.width / 2), y: Math.min(box.bottom, window.innerHeight) }, 'key')) event.preventDefault();
    };
    const onPointerDown = (event) => {
      drop();
      held = false;
      if (event.pointerType !== 'touch' || !event.isPrimary || event.target.closest?.(`${TYPED_IN}, ${HAS_OWN}`)) return;
      const { target, clientX: x, clientY: y } = event;
      hold = { x, y, timer: setTimeout(() => { hold = null; held = ask(target, { x, y }, 'hold'); }, HOLD_MS) };
    };
    const onPointerMove = (event) => {
      if (hold && Math.hypot(event.clientX - hold.x, event.clientY - hold.y) > SLOP_PX) drop();
    };
    // The finger's release after a hold is no tap on the title.
    const onClick = (event) => {
      if (!held) return;
      held = false;
      event.preventDefault();
      event.stopPropagation();
    };
    const all = [['contextmenu', onContextMenu], ['keydown', onKeyDown], ['pointerdown', onPointerDown, true], ['pointermove', onPointerMove, true],
      ['pointerup', drop, true], ['pointercancel', drop, true], ['scroll', drop, true], ['click', onClick, true]];
    all.forEach((each) => document.addEventListener(...each));
    return () => { drop(); all.forEach((each) => document.removeEventListener(...each)); };
  }, []);
}

/** What a title offers that has no ⋯ beside it. */
function useOwnVerbs() {
  const { run, overlays } = useItemVerbs();
  const favourites = useFavourites();
  const { playingOnFor, open } = usePlayingOn();
  const menuFor = (item) => {
    const on = playingOnFor(item.id);
    return { item, favourite: favourites.has(item.id), playingOn: on, onVerb: (kind) => (kind === 'openScreen' && on ? open(on) : run(kind, item)) };
  };
  return { menuFor, overlays };
}

function TitleMenuHost({ opened, onClose, returnFocusRef }) {
  const { menuFor, overlays } = useOwnVerbs();
  const { title, at } = opened ?? {};
  return (
    <>
      {title && <ItemMenu {...menuFor(title.item)} {...title.menu} testId="title-menu" at={at} onClose={onClose} returnFocusRef={returnFocusRef} />}
      {overlays}
    </>
  );
}

export function TitleMenuProvider({ children }) {
  const [opened, setOpened] = useState(null);
  const from = useRef(null);
  useTitlePresses((next) => {
    // From one title straight to another: the focus still belongs where it was before the first.
    if (!opened) from.current = document.activeElement;
    mediaLog.titleMenuOpened({ via: next.via });
    setOpened(next);
  });
  const close = useMemo(() => () => {
    setOpened(null);
    from.current?.focus?.({ preventScroll: true });
  }, []);
  return (
    <OpenContext.Provider value={!!opened}>
      {children}
      <TitleMenuHost opened={opened} onClose={close} returnFocusRef={from} />
    </OpenContext.Provider>
  );
}
