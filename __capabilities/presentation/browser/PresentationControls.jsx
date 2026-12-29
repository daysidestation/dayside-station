import { useEffect, useState } from 'react';
import { Button } from '@/lib/ui';

// Inspecting is local to one controller. Follow live again when it catches up.
export function usePresentationPreview(items, current, identify) {
  const [inspected, inspect] = useState(null);
  const liveIndex = items.findIndex((item, i) => identify(item, i) === current);
  const selected = items.findIndex((item, i) => identify(item, i) === inspected);
  const index = selected >= 0 ? selected : Math.max(0, liveIndex);
  useEffect(() => {
    if (inspected !== null && (inspected === current || selected < 0)) inspect(null);
  }, [inspected, current, selected]);
  return { index, preview: items[index], live: items[liveIndex], inspect };
}

// Ordered actions always refer to the live item. Looking ahead never changes
// the action target. Consumers own their wording and tap acknowledgement.
export function PresentationControls({ preview, live, onCommand }) {
  const { now, next } = live;
  const advance = () => onCommand('next');
  return <>
    <div aria-live="polite">{now}</div>
    {preview}
    {next?.render ? next.render(advance) : next &&
      <Button density="compact" disabled={next.disabled} onClick={advance}>{next.label}</Button>}
  </>;
}
