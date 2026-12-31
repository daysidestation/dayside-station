import { Suspense, useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { readItem, readPlace } from '../../portable/providers.mjs';
import { Stage } from './CallStage.jsx';
import { StageError, Unavailable } from './StageError.jsx';

function useNoConnection() { return undefined; }

function Activity({ provider, item: opened, end, place, ...props }) {
  const { View, useLive = useNoConnection } = provider;
  // Station snapshots repeat the same opening. Keep both subscription inputs stable until its key changes.
  const [item] = useState(opened);
  const options = useMemo(() => ({ end }), [end]);
  const live = useLive(item, options);
  // A bad place is recoverable. Hide the last good view without tearing down its state or connection.
  const [last, setLast] = useState(place);
  if (place != null && place !== last) setLast(place);
  const failed = place == null;
  return <>
    {failed && <Unavailable />}
    {last != null && <div hidden={failed} inert={failed ? '' : undefined} style={{ height: '100%' }}>
      <View item={item} place={last} live={live} {...props} />
    </div>}
  </>;
}

function checked(providers, stage) {
  if (!providers || !stage.item?.opening) return null;
  const item = readItem(providers, stage.item);
  if (!item) return null;
  try {
    const place = readPlace(providers, item, stage.place) ?? readPlace(providers, item, null);
    return { item, place };
  } catch { return { item, place: null }; }
}

/** The portal's target never changes. Move its DOM node between slots and park it when hidden. */
function StagePortal({ slot, children }) {
  const [target] = useState(() => {
    const element = document.createElement('div');
    element.style.height = '100%';
    return element;
  });
  const parked = useRef(null);
  useLayoutEffect(() => () => target.remove(), [target]);
  useLayoutEffect(() => {
    const destination = slot?.node ?? parked.current;
    target.toggleAttribute('inert', !slot);
    if (target.parentNode === destination) return;
    destination.appendChild(target);
    for (const video of target.querySelectorAll('video')) video.play()?.catch(() => {});
  }, [slot, target]);

  return <>
    <div hidden ref={parked} />
    {createPortal(children, target)}
  </>;
}

export function StageHost({ providers, stage, change, end, onStageMove, children }) {
  const [slots, setSlots] = useState([]);
  const register = useCallback((node, compact) => {
    const slot = { node, compact };
    setSlots(current => [...current, slot]);
    return () => setSlots(current => current.filter(entry => entry !== slot));
  }, []);
  // "Faces" is a choice for the called screen. The caller still has the controls.
  const slot = end === 'called' && stage.size === 'away' ? null : slots.at(-1);
  const { item = null, place = null } = useMemo(() => checked(providers, stage), [providers, stage]) ?? {};
  const leading = stage.lead === end && place != null;
  const move = useCallback(next => {
    if (!item || !leading || next == null) return;
    let value;
    try { value = readPlace(providers, item, next); } catch { return; }
    if (value && JSON.stringify(value) !== JSON.stringify(place)) {
      onStageMove?.();
      change({ do: 'place', opening: item.opening, place: value });
    }
  }, [change, item, leading, onStageMove, place, providers]);
  const value = useMemo(() => ({ stage, change, item, place, move, register }), [stage, change, item, place, move, register]);
  const provider = item && providers.get(item.provider);
  return <Stage.Provider value={value}>
    {children}
    {providers && stage.item?.opening && <StagePortal slot={slot}>
      <StageError key={stage.item.opening} provider={stage.item.provider}>
        <Suspense fallback={null}>
          {provider ? <Activity provider={provider} item={item} end={end} place={place}
            leading={Boolean(slot) && leading} onMove={move} compact={Boolean(slot?.compact && provider.compact)} />
            : <Unavailable />}
        </Suspense>
      </StageError>
    </StagePortal>}
  </Stage.Provider>;
}
