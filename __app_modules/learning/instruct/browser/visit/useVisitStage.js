import { useMemo } from 'react';
import { useCall, useCallStage } from '../../../../../__capabilities/calling/browser/session.mjs';
import { visitRules } from '../../portable/visit.mjs';

/** Each page checks provider content on the way in and out. The station decides whose moves count. */
export function useVisitStage(activities) {
  const { end } = useCall();
  const { stage, change } = useCallStage();
  const rules = useMemo(() => visitRules(activities), [activities]);
  const shared = useMemo(() => rules.readStage(stage), [rules, stage]);
  const opening = shared.activity?.key;
  const open = item => {
    const next = rules.stageItem(item, crypto.randomUUID());
    return next && change({ do: 'open', item: next });
  };
  const go = next => {
    const moved = rules.move(shared, end === 'caller' ? 'teacher' : 'learner', opening, next);
    if (moved !== shared) change({ do: 'place', opening, place: moved.at });
  };
  const show = layout => change({ do: 'show', size: layout === 'faces' ? 'away' : layout });
  const handOver = () => change({ do: 'lead', opening, lead: stage.lead === 'caller' ? 'called' : 'caller' });
  const close = () => change({ do: 'close', opening });
  return { ...shared, go, open, show, handOver, close };
}
