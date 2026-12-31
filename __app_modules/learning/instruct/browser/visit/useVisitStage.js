import { useCallStage } from '../../../../../__capabilities/calling/browser/session.mjs';
import { readItem } from '../../../../../__capabilities/calling/portable/providers.mjs';

export function layoutNames(offered) {
  const name = offered?.words?.name ?? 'Activity';
  return { faces: 'Faces', beside: name + ' and faces', full: name + ' only' };
}

/** The visit controls show the station's choices, including the option to close an unavailable activity. */
export function useVisitStage(activities) {
  const { stage, change, item: activity, place: at, move: go } = useCallStage();
  const opening = stage.item?.opening;
  const open = item => {
    const next = readItem(activities, { ...item, opening: (activities.get(item.provider)?.inCallOnly && item.opening) || crypto.randomUUID() });
    return Boolean(next) && change({ do: 'open', item: next });
  };
  const show = layout => change({ do: 'show', size: layout === 'faces' ? 'away' : layout });
  const handOver = () => change({ do: 'lead', opening, lead: stage.lead === 'caller' ? 'called' : 'caller' });
  const close = () => {
    if (activity) activities.get(activity.provider)?.onClose?.(activity);
    return change({ do: 'close', opening });
  };
  const layout = !opening || stage.size === 'away' ? 'faces' : stage.size;
  return { activity, at, opening, lead: stage.lead, layout, go, open, show, handOver, close };
}
