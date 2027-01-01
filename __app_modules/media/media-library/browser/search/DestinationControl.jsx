// Where a plain ▶ plays from this browser, said once, in the header: "Plays on
// Office Screen" with the screen's icon, beside the search box and outside its
// border (owner ruling 2026-12-01). A press always opens the destination list
// (DestinationList.jsx) and never changes anything by itself; a choice is made
// from rows the person can see. Tab is never captured by it or by the search
// box. The phone's header stacks it: "Plays on" in small words over the name,
// cut with an ellipsis when it is long (whole in the accessible name). The
// full-screen search has it on a line under the filters. Same list in all.
//
// What it names is where every ▶ goes now, or asks from: an aimed screen, or this
// page (fleet/thisPage.js: "This browser" or "This phone"; chosen, or where a new
// browser starts). A device learned for one kind of thing is never named here:
// it would not be true of the next row. Names come
// from the fleet as it is now: an aim at a screen that left a settled fleet is
// let go (logged `search.destination-stale`), never shown by id. Until the
// fleet answers the aim is named as it stands, since row ▶ still sends there.
import { reportingLabel } from '../fleet/reportingLabel.js';
import { findPlace } from '../fleet/findDevice.js';
import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { PlainButton } from "../shared/PlainButton.jsx";
import { useMergedRef } from '@mantine/hooks';
import { IconChevronDown } from '@tabler/icons-react';
import { CastTargetContext } from "../cast/CastTargetProvider.jsx";
import { FleetContext } from "../fleet/FleetProvider.jsx";
import { registeredAs } from "../fleet/fleetStatus.js";
import { deviceName } from "../fleet/deviceDisplay.js";
import { deviceRowIcon } from "../fleet/deviceIcon.js";
import { thisPage } from "../fleet/thisPage.js";
import { aimKey } from "../habits/aimKey.js";
import { usePickFor } from "./pickFor.js";
import { useDestinationInteraction } from "../cast/destinationInteraction.js";
import mediaLog from "../logging/mediaLog.js";
import { SkeletonText } from '@/lib/ui/Skeleton.jsx';
import { DestinationMenu, HERE_ROW_ID } from "./DestinationList.jsx";
import "./Search.scss";

const NO_IDS = Object.freeze([]);
const UNKNOWN_DEVICE = 'Unknown device';
const READING = 'Reading which device this plays on';

/**
 * Has the fleet answered successfully (so a screen missing from it is really
 * gone)? Loading, errored or empty is not an answer.
 */
export function fleetHasSettled(fleet) {
  return !!fleet && !fleet.loading && !fleet.error && (fleet.devices?.length ?? 0) > 0;
}

/**
 * What the control names. Pure.
 * @returns {{ source: 'aim'|'here', targetIds: string[], devices: object[],
 *   label: string, checkedId: string, stale: boolean, reading?: boolean }}
 *   `reading`: the devices are on their way and one of them is to be named; nothing is said of it till then.
 */
export function describeDestination({ targetIds = NO_IDS, devices = NO_IDS, settled = false, loading = false }) {
  const thisOne = { source: 'here', targetIds: NO_IDS, devices: NO_IDS, label: thisPage().name, checkedId: HERE_ROW_ID, stale: false };
  if (targetIds.length === 0) return thisOne;
  const found = targetIds.map((id) => findPlace(devices, id));
  if (found.every(Boolean)) {
    return { source: 'aim', targetIds, devices: found, label: found.map((d) => deviceName(d)).join(' + '), checkedId: aimKey(targetIds), stale: false };
  }
  if (!settled) {
    const label = targetIds.length === 1 ? UNKNOWN_DEVICE : `${targetIds.length} devices`;
    return { source: 'aim', targetIds, devices: found.filter(Boolean), label, reading: loading, checkedId: aimKey(targetIds), stale: false };
  }
  return { ...thisOne, stale: true };
}

/** The header destination: what it names, and a pick that changes it. */
export function useDestination() {
  const aim = useContext(CastTargetContext);
  const fleet = useContext(FleetContext);
  const devices = fleet?.devices ?? NO_IDS;
  const targetIds = aim?.targetIds ?? NO_IDS;
  const settled = fleetHasSettled(fleet);
  // A read that takes too long counts as failed (FleetProvider); its answer still counts when it comes.
  const loading = fleet?.loading === true && !fleet.unread?.list;
  const current = useMemo(
    () => describeDestination({ targetIds, devices, settled, loading }),
    [targetIds, devices, settled, loading],
  );
  const setTargets = aim?.setTargets;
  // The list logs the pick (`dest.list-picked`); this only writes it.
  const pick = useCallback((ids) => {
    if (!setTargets) return false;
    setTargets(Array.isArray(ids) ? ids : NO_IDS);
    return true;
  }, [setTargets]);
  return { current, pick, available: !!aim };
}

function DestinationIcon({ current, size = 18 }) {
  const Icon = current.source === 'here' ? thisPage().Icon : deviceRowIcon(current.devices[0]);
  return <Icon size={size} stroke={1.6} aria-hidden />;
}

/**
 * @param {{ stacked?: boolean, controlRef?: React.Ref, open?: boolean,
 *   onOpenChange?: (open: boolean) => void, returnFocusRef?: React.RefObject }} props
 *   `stacked`: the phone's header. `open` / `onOpenChange`: the list's state when
 *   the surface also opens it (Alt+↓ in the search box); uncontrolled otherwise.
 *   `returnFocusRef`: where focus goes when the list closes (else the control).
 */
export function DestinationControl({
  pageItem = null, stacked = false, controlRef = null, open: openProp, onOpenChange, returnFocusRef = null,
} = {}) {
  const aim = useContext(CastTargetContext);
  const fleet = useContext(FleetContext);
  const interaction = useDestinationInteraction();
  const { current, pick: choose } = useDestination();
  const [ownOpen, setOwnOpen] = useState(false);
  const open = openProp ?? ownOpen;
  const setOpenRaw = onOpenChange ?? setOwnOpen;
  const setInteractionActive = interaction?.setActive;
  const ownRef = useRef(null);
  const ref = useMergedRef(ownRef, controlRef);
  const setOpen = useCallback((next) => {
    setOpenRaw(next);
    setInteractionActive?.(next);
  }, [setOpenRaw, setInteractionActive]);

  // Let go of an aim at a screen that is gone — only once the fleet has
  // actually answered (a restored aim must survive the first, empty render).
  const settled = fleetHasSettled(fleet);
  const targetIds = aim?.targetIds ?? NO_IDS;
  const setTargets = aim?.setTargets;
  useEffect(() => {
    if (!current.stale || !settled || !setTargets) return;
    const present = targetIds.filter((id) => findPlace(fleet.devices, id));
    const gone = targetIds.filter((id) => !present.includes(id));
    mediaLog.searchDestinationStale({ targetIds: gone });
    setTargets(present, {
      letGo: gone.map((id) => registeredAs(fleet.registry, id)?.name ?? 'The device you chose'),
    });
  }, [current.stale, settled, setTargets, targetIds, fleet]);

  const pick = usePickFor();
  if (!aim) return null;
  // Searching for one device: said here, and nothing to change until that is over.
  if (pick) {
    const Icon = pick.here ? thisPage().Icon : deviceRowIcon(pick.device);
    return (
      <span className="media-destination-group" data-testid="search-destination-group">
        <span className="media-destination-control" data-once data-stacked={stacked || undefined} data-testid="search-destination-once" title={`Just this once: ${pick.name}`}>
          <Icon size={18} stroke={1.6} aria-hidden />
          <span className="media-destination-control-text">
            <span className="media-destination-control-lead">Just this once</span>
            <span className="media-destination-control-name">{pick.name}</span>
          </span>
        </span>
      </span>
    );
  }
  const label = reportingLabel(current.label, fleet, current.targetIds);
  const said = current.reading ? READING : `Plays on ${label}`;
  const spoken = `${said}. Change where things play`;
  const control = (
    <PlainButton
      ref={ref}
      data-testid="search-destination-chip"
      className="media-destination-control"
      data-stacked={stacked || undefined}
      data-here={current.source === 'here' || undefined}
      aria-label={spoken}
      aria-haspopup="menu"
      aria-expanded={open}
      title={said}
      // A press here keeps an open search open, with its words and focus.
      onPointerDown={() => setInteractionActive?.(true)}
      onMouseDown={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowDown' || open) return;
        e.preventDefault();
        e.stopPropagation();
        setOpen(true);
      }}
    >
      <DestinationIcon current={current} />
      <span className="media-destination-control-text">
        <span className="media-destination-control-lead">Plays on </span>
        <span className="media-destination-control-name">{current.reading ? <SkeletonText width="8ch" /> : label}</span>
      </span>
      <IconChevronDown className="media-destination-control-caret" size={16} stroke={2} aria-hidden />
    </PlainButton>
  );
  return (
    <span className="media-destination-group" data-testid="search-destination-group">
      <DestinationMenu
        opened={open}
        onOpenChange={setOpen}
        target={control}
        checkedId={current.checkedId}
        onPick={(ids) => choose(ids)}
        heading="Plays on"
        pageItem={pageItem}
        via="header"
        returnFocusRef={returnFocusRef ?? ownRef}
      />
      <span className="media-sr-only" role="status" aria-live="polite" data-testid="search-destination-announcement">
        {said}
      </span>
    </span>
  );
}

export default DestinationControl;
