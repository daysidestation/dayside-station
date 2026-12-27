import React, { useLayoutEffect, useState } from 'react';
import { usePianoOwnership } from '../../../../../__capabilities/screen-host/browser/piano.mjs';
import { PianoVisualizer } from '../../../../../__app_modules/learning/piano/browser/widget.mjs';

// A subscription, a command and a configured panel can name this widget in
// the same page. Keep the first mounted one in charge until it leaves.
const widgets = new WeakMap();
function GrantedPiano({ grant, isCurrent, props }) {
  const [selected, select] = useState(false);
  useLayoutEffect(() => {
    const queue = widgets.get(grant) ?? new Set();
    widgets.set(grant, queue);
    queue.add(select);
    select(queue.size === 1);
    return () => {
      queue.delete(select);
      if (isCurrent()) queue.values().next().value?.(true);
    };
  }, [grant, isCurrent]);
  return selected && isCurrent() ? <PianoVisualizer {...props} /> : null;
}

export default function OwnedPiano(props) {
  const { grant, isCurrent } = usePianoOwnership();
  if (!isCurrent()) return null;
  return grant
    ? <GrantedPiano key={grant.generation} grant={grant} isCurrent={isCurrent} props={props} />
    : <PianoVisualizer {...props} />;
}
