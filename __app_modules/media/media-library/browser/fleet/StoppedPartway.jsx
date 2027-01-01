// Devices, from 900 px: what was stopped before its end, each with the device it was on and one button that carries on there.
// It waits, fails and is empty by itself (loading-shapes.md): the list of devices never waits for it.
import { findDevice } from './findDevice.js';
import React, { useEffect, useMemo, useState } from 'react';
import { IconPlayerPlayFilled } from '@tabler/icons-react';
import { useMediaQuery } from '@mantine/hooks';
import { DS_TOKENS } from '@/lib/theme/tokens.mjs';
import { dataOutcome } from '@/lib/ui/dataOutcome.js';
import { useApiResource } from '../../../../../frontend/src/lib/hooks/useApiResource.js';
import { browserPreference } from '../../../../../frontend/src/lib/browserPreference.js';
import { canPlayOn, deviceWords } from '../habits/playDestination.js';
import { itemKind } from '../habits/mediaHabits.js';
import { HOUSEHOLD_PATHS } from '../household/householdApi.js';
import { toItem } from '../household/householdModel.js';
import { lastPlayedBy, stoppedPartway } from '../household/stoppedPartway.js';
import { householdResourceLogger } from '../household/useHousehold.js';
import { useItemVerbs } from '../household/useItemVerbs.jsx';
import { useRetryDegradedResource } from '../household/useRetryDegradedResource.js';
import { ArtCollection } from '../shared/ArtCollection.jsx';
import { ArtFrame } from '../shared/ArtFrame.jsx';
import { PlainButton } from '../shared/PlainButton.jsx';
import { verbsOf } from '../shared/itemVerbs.js';
import { useEnded } from '../shared/waits.jsx';
import { canonicalFleetId } from './browserLiveness.js';
import { CardShape, shownName } from './DeviceCards.jsx';
import { thisPage } from './thisPage.js';
import { ReadSlot } from '../shared/ReadSlot.jsx';

export const PARTWAY_LIMIT = 3;
const tablet = `(min-width: ${DS_TOKENS.breakpoints.md}px) and (max-width: ${DS_TOKENS.breakpoints.lg - 1}px)`;
// How many there were on the last visit: the room held for them while they are read.
const lastCount = browserPreference('media.devices.stopped-partway', 1, Number);

/**
 * The household's own reads for this page. `last`: what each device last played, by its id.
 * Nothing is read while `enabled` is false (a phone shows neither).
 */
export function useHousePast(devices, registry, enabled) {
  const read = { swr: true, logger: householdResourceLogger };
  const carryOn = useApiResource(enabled ? HOUSEHOLD_PATHS.carryOn : null, { ...read, label: 'media-carry-on' });
  const recent = useApiResource(enabled ? HOUSEHOLD_PATHS.recent : null, { ...read, label: 'media-recent' });
  useRetryDegradedResource(carryOn, null);
  const byId = registry?.byId;
  const deviceFor = useMemo(() => (id) => {
    return findDevice(devices, canonicalFleetId(id, byId)) ?? findDevice(devices, id);
  }, [devices, byId]);
  const last = useMemo(() => lastPlayedBy(recent.data?.items, { deviceFor }), [recent.data, deviceFor]);
  return { carryOn, deviceFor, last };
}

function PartwayShape({ count = 1 }) {
  return (
    <>
      <h2 className="fleet-heading">Stopped partway</h2>
      <ul className="fleet-cards">{Array.from({ length: count }, (_, i) => <CardShape key={i} stopped />)}</ul>
    </>
  );
}

function PartwayCards({ found, playing }) {
  const { run, overlays } = useItemVerbs();
  return (
    <>
      <h2 className="fleet-heading">Stopped partway</h2>
      <ArtCollection as="ul" className="fleet-cards" frame="square" items={found.map(({ entry }) => entry)}>
        {found.map(({ entry, resume, device, title, line }, position) => {
          const lead = position === 0 && !playing;
          return (
            <li key={`${entry.contentId}:${device.id}`} className="fleet-card fleet-card--stopped" data-lead={lead || undefined} data-testid={`fleet-partway-${entry.contentId}`}>
              <ArtFrame item={entry} iconSize={28} className="fleet-cover" />
              <div className="fleet-card-head">
                <span className="fleet-titles">
                  <span className="fleet-item-title" title={title}>{title}</span>
                  <span className="fleet-status">{line}</span>
                </span>
              </div>
              <div className="fleet-card-actions">
                <PlainButton className={`fleet-act ${lead ? 'fleet-act--main' : 'fleet-act--second'}`}
                  onClick={() => run('playNow', toItem(entry), {
                    entry: resume, targetIds: device.isLocal ? [] : [device.sourceId ?? device.id],
                    entryPoint: { point: 'devices', section: 'stopped-partway', position },
                  })}>
                  <IconPlayerPlayFilled size={16} aria-hidden />
                  <span>{verbsOf(toItem(entry)).resumeVerb} {device.isLocal ? thisPage().here : `on ${shownName(device)}`}</span>
                </PlainButton>
              </div>
            </li>
          );
        })}
      </ArtCollection>
      {overlays}
    </>
  );
}

/** @param {{ room: number, playing: boolean }} props `room`: how many cards still fit beside what is playing */
export function StoppedPartway({ carryOn, deviceFor, now, screens, room, playing }) {
  const [expected] = useState(() => lastCount.read());
  const found = stoppedPartway(carryOn.data?.items, {
    deviceFor, isOn: (device) => now.get(device.id)?.sure === true, limit: PARTWAY_LIMIT,
    takes: (device, entry) => device.isLocal || canPlayOn(device, itemKind(toItem(entry)), deviceWords(device, screens)),
  });
  useEffect(() => { if (carryOn.data) lastCount.write(String(found.length)); }, [carryOn.data, found.length]);
  const shown = found.slice(0, Math.max(0, room));
  const { outcome, retry } = useEnded(dataOutcome({ ...carryOn, isEmpty: () => shown.length === 0 }), carryOn.reload);
  // On tablets the device list follows this row. Keep its position if the row
  // was already on screen before an empty response arrived.
  const stacked = useMediaQuery(tablet, false, { getInitialValueInEffect: false });
  const reserve = outcome !== 'empty' || carryOn.revalidating;
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (!stacked || room < 1) setHeld(false);
    else if (reserve) setHeld(true);
  }, [stacked, room, reserve]);
  if (room < 1) return null;
  return (
    <ReadSlot componentId="StoppedPartway" regionId="Partway" name="what was stopped partway" error={carryOn.error} className="fleet-partway" data-testid="fleet-partway" outcome={outcome}
      style={{ '--fleet-partway-columns': Math.min(room, PARTWAY_LIMIT) }}
      empty={stacked && (reserve || held) ? 'reserve' : null}
      placeholder={PartwayShape} count={Math.max(1, Math.min(room, expected || 1))} onRetry={retry}>
      <PartwayCards found={shown} playing={playing} />
    </ReadSlot>
  );
}
