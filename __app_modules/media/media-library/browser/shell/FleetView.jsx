// Devices: what is playing first, with its controls, then every device with a way to find something for it
// (fleet/DeviceCards.jsx). From 900 px, what was stopped partway follows what is playing (fleet/StoppedPartway.jsx). What is
// "on" is houseNow.js's to say, the same for this page, the header and the phone's Devices button.
import React, { useEffect, useMemo, useReducer, useState } from 'react';
import { Title } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { IconPlugConnectedX } from '@tabler/icons-react';
import { Button as UiButton } from '@/lib/ui/Button.jsx';
import { Callout } from '@/lib/ui/Callout.jsx';
import { DataSlot } from '@/lib/ui/DataSlot.jsx';
import { dataOutcome } from '@/lib/ui/dataOutcome.js';
import { useFocusAfterRemoval } from '@/lib/ui/useRetryRegion.js';
import { StateMessage } from '@/lib/ui/states.jsx';
import { CardShape, coverOf, DeviceRow, PlayingCard, RowShape, shownName } from '../fleet/DeviceCards.jsx';
import { ChangesSaid } from '../fleet/ChangesSaid.jsx';
import { groupDevices } from '../fleet/deviceGroups.js';
import { PARTWAY_LIMIT, StoppedPartway, useHousePast } from '../fleet/StoppedPartway.jsx';
import { registeredAs } from '../fleet/fleetStatus.js';
import { stateOf, UNKNOWN_WORDS } from '../fleet/houseNow.js';
import { thisPage } from '../fleet/thisPage.js';
import { useFleetContext } from '../fleet/useFleetContext.js';
import { useFleetSummary } from '../fleet/useFleetSummary.js';
import { HouseQuietBar } from '../house/HouseQuietControls.jsx';
import { useStartStatuses, useStartedByAll } from '../house/useHouseSignals.js';
import { ArtCollection } from '../shared/ArtCollection.jsx';
import { SignInModal } from '../shared/SignInModal.jsx';
import '../house/House.scss';
import '../fleet/Fleet.scss';

const AGE_TICK_MS = 30_000;

/** The page before anything is known: its own headings, a card and a house's usual number of devices. */
function FleetShape({ count }) {
  const total = count || 10;
  const screens = Math.ceil(total / 2);
  const group = (title, rows) => (
    <div className="fleet-column">
      <section>
        <h3 className="fleet-group-name">{title}</h3>
        <ul className="fleet-list">{Array.from({ length: rows }, (_, i) => <RowShape key={i} />)}</ul>
      </section>
    </div>
  );
  return (
    <div className="fleet-page" data-testid="fleet-loading">
      <section className="fleet-now">
        <div className="fleet-now-head"><h2 className="fleet-heading">Checking what is playing</h2></div>
        <ul className="fleet-cards"><CardShape /></ul>
      </section>
      <section className="fleet-all">
        <h2 className="fleet-heading">Play something on</h2>
        <div className="fleet-groups">
          {group('TVs, tablets and computers', screens)}
          {group('Speakers and headphones', total - screens)}
        </div>
      </section>
    </div>
  );
}

/** The heading over what is on, or the one line when nothing is. */
function NowHeading({ house, known }) {
  if (house.total) return <h2 className="fleet-heading">{house.playing ? 'Playing now' : house.inUse ? 'In use now' : 'Paused'}</h2>;
  const words = !known ? 'Not known yet what is on.' : ['lost', 'all'].includes(house.unknown) ? `${UNKNOWN_WORDS}.`
    : house.unknown || house.on.size ? 'Nothing is known to be playing.' : 'Nothing is playing.';
  return <p className="fleet-summary" data-testid="fleet-summary">{words}</p>;
}

/** A card that becomes a line, or a line a card, takes its buttons with it: the keyboard goes on at that device's name. */
function focusSameDevice(removed) {
  const id = removed.closest('[data-device]')?.dataset.device;
  if (id) document.querySelector(`[data-device="${CSS.escape(id)}"] .fleet-open`)?.focus({ preventScroll: true });
}

/** The first of the devices that show one shared match, by id. */
function firstOfMatches(cards, activities) {
  const matches = new Map();
  for (const { id } of cards) {
    const shared = activities?.get(id)?.activities.flatMap((row) => row.contexts ?? [])
      .find((context) => context.schema === 'sharedSession' && context.version === 1)?.payload;
    const key = shared && (shared.id ?? shared.sessionId);
    if (key) matches.set(key, [...(matches.get(key) ?? []), id]);
  }
  return new Set([...matches.values()].filter((ids) => ids.length > 1).map(([id]) => id));
}

function FleetPage({ house, wide }) {
  const { devices, activities, connection, statesKnown, registry } = useFleetContext();
  const { on: now, entryOf } = house;
  const deviceIds = useMemo(() => devices.map((device) => device.id), [devices]);
  const startStatuses = useStartStatuses(deviceIds);
  // What plays where: a change re-reads "Started by" for every card.
  const startedBy = useStartedByAll(devices.map((device) => `${device.id}:${stateOf(device, entryOf(device))}:${entryOf(device)?.snapshot?.currentItem?.contentId ?? ''}`).join('|'));
  const past = useHousePast(devices, registry, wide);
  // "last heard 6 min ago" goes on counting while nothing else changes.
  const [, tick] = useReducer((n) => n + 1, 0);
  useEffect(() => {
    const timer = setInterval(tick, AGE_TICK_MS);
    return () => clearInterval(timer);
  }, []);

  // What plays leads what is merely in use; inside each, the page's own order.
  const playsNow = ({ id }) => now.get(id).kind !== 'inUse';
  const isOn = ({ id }) => now.get(id)?.sure === true;
  const cards = groupDevices(devices.filter(isOn)).flatMap((group) => group.devices).sort((a, b) => playsNow(b) - playsNow(a));
  const groups = groupDevices(devices.filter((device) => !isOn(device)));
  const sharedFirst = firstOfMatches(cards, activities);
  const names = devices.map(shownName);
  const keepFocus = useFocusAfterRemoval(focusSameDevice);

  const row = (device) => (
    <DeviceRow key={device.id} device={device} state={stateOf(device, entryOf(device))} now={now.get(device.id) ?? null} activity={activities?.get(device.id)} registered={registeredAs(registry, device.id)}
      statesKnown={statesKnown} startStatus={startStatuses.get(device.id)} last={past.last.get(device.id)}
      tellApart={names.filter((name) => name === shownName(device)).length > 1} />
  );
  const column = (...keys) => (
    <div className="fleet-column">
      {groups.filter(({ key }) => keys.includes(key)).map(({ key, title, devices: list }) => (
        <section key={key} data-testid={`fleet-group-${key}`}>
          <h3 className="fleet-group-name">{title}</h3>
          <ul className="fleet-list">{list.map(row)}</ul>
        </section>
      ))}
    </div>
  );
  return (
    <div className="fleet-page" {...keepFocus}>
      <ChangesSaid known={statesKnown !== false && connection !== 'lost'}
        devices={devices.filter((device) => !device.isLocal).map((device) => ({ id: device.id, name: shownName(device), now: now.get(device.id) ?? null }))} />
      <section className="fleet-now">
        <div className="fleet-now-head">
          <NowHeading house={house} known={statesKnown !== false} />
          <HouseQuietBar shown={cards.length} />
        </div>
        {cards.length > 0 && (
          <ArtCollection as="ul" className="fleet-cards" aria-label="On now" frame="square" items={cards.map((device) => coverOf({ entry: entryOf(device), activity: activities?.get(device.id) }))}>
            {cards.map((device, position) => (
              <PlayingCard key={device.id} device={device} state={stateOf(device, entryOf(device))} now={now.get(device.id)} activity={activities?.get(device.id)} match={sharedFirst.has(device.id)}
                lead={position === 0 && playsNow(device)} startStatus={startStatuses.get(device.id)} startedBy={startedBy.get(device.id) ?? null} />
            ))}
          </ArtCollection>
        )}
        {/* Nothing can start while the house is out of touch. */}
        {wide && connection !== 'lost' && (
          <StoppedPartway carryOn={past.carryOn} deviceFor={past.deviceFor} now={now} screens={registry?.byId} room={PARTWAY_LIMIT - cards.length} playing={cards.length > 0} />
        )}
      </section>
      {groups.length > 0 && (
        <section className="fleet-all">
          <h2 className="fleet-heading">Play something on</h2>
          <div className="fleet-groups">
            {column('screens')}
            {column('speakers', 'here', 'others')}
          </div>
        </section>
      )}
    </div>
  );
}

/** Nobody is signed in: what the devices do is not told here, their names and what they last reported are. */
function SignedOut() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Callout data-testid="fleet-signed-out" action={<UiButton density="compact" variant="secondary" onClick={() => setOpen(true)}>Sign in</UiButton>}>
        Sign in to see everything your devices are doing.
      </Callout>
      {open && <SignInModal opened onClose={() => setOpen(false)} />}
    </>
  );
}

export function FleetView() {
  const { devices, loading, error, refreshFailed = false, connection, statesSettled, unread, registry, refresh, retryList, activityAccess } = useFleetContext();
  const house = useFleetSummary();
  const wide = useMediaQuery('(min-width: 900px)', false, { getInitialValueInEffect: false }) === true;
  // Names and rooms come with the registry, states with the devices' first answers. Until all three are in, or have had
  // their time, the page has nothing true to say. A list that was read stays through a later read that fails.
  const listFailed = loading ? unread?.list === true : !!error;
  const ready = !loading && !error && (registry?.loaded || unread?.names) && statesSettled;
  const outcome = dataOutcome({ data: ready ? devices : null, error: listFailed });
  // It comes with the devices: above the shape they load in, it would push that down.
  const signedOut = activityAccess?.state === 'signed-out' ? <SignedOut /> : null;
  const inSlot = outcome === 'loaded';
  return (
    <div data-testid="fleet-view" className="fleet-view">
      {connection === 'lost' && (
        <Callout tone="warning" icon={IconPlugConnectedX} data-testid="fleet-connection-warning">
          {thisPage().name} has lost touch with the house. Information may be out of date; it will reconnect automatically.
        </Callout>
      )}
      <Title order={1} className="fleet-title">Devices</Title>
      {!inSlot && outcome !== 'loading' && signedOut}
      {outcome === 'loaded' && unread?.names && (
        <Callout data-testid="fleet-names-unread" action={<UiButton density="compact" variant="secondary" onClick={registry.refresh}>Try again</UiButton>}>
          Couldn’t read the names and rooms your household gave its devices. They are listed under their set-up names.
        </Callout>
      )}
      <DataSlot name="your devices" data-testid="fleet-slot" outcome={outcome} placeholder={FleetShape} count={devices.length}
        onRetry={loading ? retryList : refresh} refreshFailed={refreshFailed}
        empty={<StateMessage state="empty" data-testid="fleet-empty" title="No devices set up yet" />}>
        {signedOut}
        <FleetPage house={house} wide={wide} />
      </DataSlot>
    </div>
  );
}

export default FleetView;
