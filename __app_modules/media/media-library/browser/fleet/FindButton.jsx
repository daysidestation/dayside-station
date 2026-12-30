// The magnifier at the end of a device on Devices: it opens the one search, for one pick on that device
// (search/pickFor.js). A device that can take nothing has none.
import React, { useMemo } from 'react';
import { IconSearch } from '@tabler/icons-react';
import { useFleetContext } from './useFleetContext.js';
import { canPlayOn, deviceWords } from '../habits/playDestination.js';
import { useSearchLauncher } from '../shell/SearchLauncherContext.js';
import { PlainButton } from '../shared/PlainButton.jsx';

/** Can anything at all be sent to this device? */
export function takesSomething(device, screens) {
  const words = deviceWords(device, screens);
  return ['video', 'audio', 'document'].some((kind) => canPlayOn(device, kind, words));
}

export function FindButton({ device, name }) {
  const { registry } = useFleetContext();
  const launcher = useSearchLauncher();
  const { id } = device;
  // The page can be drawn anew while the search is open, so the way back is looked up, not held.
  const returnFocusRef = useMemo(() => ({
    get current() { return document.querySelector(`[data-find-for="${CSS.escape(id)}"]`); },
  }), [id]);
  if (!device.isLocal && !takesSomething(device, registry?.byId)) return null;
  const label = `Find something to play on ${name}`;
  return (
    <PlainButton
      data-testid={`fleet-find-${id}`}
      data-find-for={id}
      className="fleet-find"
      aria-label={label}
      title={label}
      onClick={() => launcher?.openSearchFor?.({ deviceId: device.sourceId ?? id, name, returnFocusRef })}
    >
      <IconSearch size={20} aria-hidden />
    </PlainButton>
  );
}
