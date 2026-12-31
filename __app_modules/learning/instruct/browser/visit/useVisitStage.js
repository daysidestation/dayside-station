import { useMemo } from 'react';
import { useCall, useCallStage } from '../../../../../__capabilities/calling/browser/session.mjs';
import { readItem, readPlace } from '../../../../../__capabilities/calling/portable/providers.mjs';

/** Each page checks provider content on the way in and out. The station decides whose moves count. */
export function useVisitStage(activities) {
  const { end } = useCall();
  const { stage, change } = useCallStage();
  const activity = useMemo(() => stage.item?.opening ? readItem(activities, stage.item) : null, [activities, stage.item]);
  const at = useMemo(() => readPlace(activities, activity, stage.place) ?? readPlace(activities, activity, null),
    [activities, activity, stage.place]);
  const opening = activity?.opening;
  const open = item => {
    const next = readItem(activities, { ...item, opening: crypto.randomUUID() });
    return next && change({ do: 'open', item: next });
  };
  const go = next => {
    if (!activity || stage.lead !== end || next == null) return;
    const place = readPlace(activities, activity, next);
    if (place && JSON.stringify(place) !== JSON.stringify(at)) change({ do: 'place', opening, place });
  };
  const show = layout => change({ do: 'show', size: layout === 'faces' ? 'away' : layout });
  const handOver = () => change({ do: 'lead', opening, lead: stage.lead === 'caller' ? 'called' : 'caller' });
  const close = () => change({ do: 'close', opening });
  const layout = !activity || stage.size === 'away' ? 'faces' : stage.size;
  return { activity, at, lead: stage.lead, layout, go, open, show, handOver, close };
}
