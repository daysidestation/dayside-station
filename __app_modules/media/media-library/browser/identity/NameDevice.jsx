// Naming this browser. The first time the app opens on a device nobody has named (RQ-RELY-12) one line
// says "Name this device": in the header beside where things play on a wide page, else at the top of Today.
// It has its own room from the first paint, covers nothing, and says its words once Today has loaded. The
// form behind it is the one Settings opens. "Not now" is kept with its date (ClientIdentityProvider).
import React, { useContext, useEffect, useMemo, useState } from 'react';
import { ActionIcon } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { IconTag, IconX } from '@tabler/icons-react';
import { PlainButton } from "../shared/PlainButton.jsx";
import { useFleetContext } from "../fleet/useFleetContext.js";
import { thisPage } from "../fleet/thisPage.js";
import { RenameScreenDialog } from "../house/RenameScreenDialog.jsx";
import houseLog from "../house/houseLog.js";
import { isPlaceholderName } from "./browserIdentity.js";
import { ClientIdentityContext } from "./ClientIdentityProvider.jsx";
import { useClientIdentity } from "./useClientIdentity.js";

/** A page of 1350 px at the usual text size: from here the header has room for the line beside the title of what is on. */
export const WIDE_HEADER_QUERY = '(min-width: 84.4rem)';

/** A default name from the kind of device ("iPhone", "Android tablet", "Mac"). */
export function suggestDeviceName(userAgent = (typeof navigator !== 'undefined' ? navigator.userAgent : '')) {
  const ua = String(userAgent || '');
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua)) return 'iPad';
  if (/Android/.test(ua)) return /Mobile/.test(ua) ? 'Android phone' : 'Android tablet';
  if (/CrOS/.test(ua)) return 'Chromebook';
  if (/Macintosh|Mac OS X/.test(ua)) return 'Mac';
  if (/Windows/.test(ua)) return 'Windows PC';
  if (/Linux/.test(ua)) return 'Linux PC';
  return 'This browser';
}

/** The form for this browser's own name and room. One nobody named starts from a name for its kind. */
export function RenameThisDevice({ open, onClose, title = `Rename ${thisPage().name.toLowerCase()}`, intro = null, testid }) {
  const identity = useClientIdentity();
  const { devices, registry } = useFleetContext();
  const suggestion = useMemo(() => (isPlaceholderName(identity.name) ? suggestDeviceName() : null), [identity.name]);
  const nameOf = (id) => registry?.byId?.get?.(id)?.name
    ?? devices.find((device) => device.id === id || device.screenId === id)?.name
    ?? 'another device';
  return (
    <RenameScreenDialog
      open={open}
      onClose={onClose}
      title={title}
      intro={intro}
      initialName={suggestion ?? identity.name}
      initialRoom={identity.room ?? ''}
      onSubmit={(input) => identity.rename({
        ...(suggestion && { name: suggestion }),
        ...input,
        existingNames: devices.filter(device => device.id !== identity.deviceId).map(device => device.name),
      })}
      nameOf={nameOf}
      testid={testid}
    />
  );
}

/** @param {{ place: 'header'|'page' }} props where this one stands; only the one the page has room for is drawn */
export function NameDeviceLine({ place }) {
  const identity = useContext(ClientIdentityContext);
  const wide = useMediaQuery(WIDE_HEADER_QUERY, false, { getInitialValueInEffect: false });
  const here = !!identity?.firstUse && (place === 'header') === wide;
  const said = here && !!identity.homeSettled;
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (said) houseLog.firstUseShown({ deviceId: identity.deviceId, place });
  }, [said, identity?.deviceId, place]);
  if (!here) return null;
  return (
    <div className={`media-first-use media-first-use--${place}`} data-testid="first-use-card" data-waiting={!said || undefined}>
      <PlainButton className="media-first-use-open" data-testid="first-use-open" onClick={() => setOpen(true)}>
        <IconTag size={18} stroke={1.6} aria-hidden />
        <span>Name this device</span>
      </PlainButton>
      <ActionIcon aria-label="Not now" title="Not now" data-testid="first-use-skip" onClick={identity.declineName}>
        <IconX size={18} aria-hidden />
      </ActionIcon>
      <RenameThisDevice open={open} onClose={() => setOpen(false)} title="Name this device" testid="first-use"
        intro="Things you play go to the device named at the top of the page. Tap its name to change it." />
    </div>
  );
}

export default NameDeviceLine;
