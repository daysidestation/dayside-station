// frontend/src/modules/Media/identity/ClientIdentityProvider.jsx
// Stable per-browser identity: clientId (UUID, persisted) + display name.
// Logs, broadcasts, and external control address this browser by these.
//
// Naming part 2 (RQ-HOUSE-06): the household screen registry (tech doc §2.5)
// is the authority for this browser's name. On start the browser announces
// itself (`POST /screens/announce`) and adopts the name/room the registry
// holds; a rename goes through `PATCH /screens/browser:<clientId>`, so a
// taken name (409 NAME_TAKEN, with a free suggestion) and a screen routines
// use (409 ROUTINES_TARGET, resend with confirm) come back to the person.
// With the registry unreachable the rename stays local and unique among the
// names this device can see, as before.
import React, { createContext, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useControlRegistration } from "../externalControl/useControlRegistration.js";
import { browserIdentityStorage, createBrowserIdentity, persistBrowserIdentity, renameBrowserIdentity, isPlaceholderName } from "./browserIdentity.js";
import { houseApi as defaultHouseApi } from "../house/houseApi.js";
import houseLog from "../house/houseLog.js";
import { adoptBrowserDeviceId } from "../../../../../frontend/src/lib/deviceIdentity.js";

export const ClientIdentityContext = createContext(null);

// RQ-RELY-12: whether this browser is asked for a name. Named is having a name; declined is the date of
// "Not now", kept here; anything else is not asked yet.
export const NAME_DECLINED_KEY = 'media-app.first-use-done';
export const NAME_DECLINED_FOR_MS = 30 * 24 * 60 * 60 * 1000;
// The header token this browser used before it adopted its clientId: sent on
// announce until the registry has folded it (its spots follow the new id).
export const PREVIOUS_ID_KEY = 'media-app.previous-device-id';

function uuidV4() {
  try {
    if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  } catch { /* ignore */ }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/** Not asked within 30 days of a "Not now", by a browser a program drives, or where the answer can't be kept. */
function mayAskForName(now = Date.now()) {
  if (globalThis.navigator?.webdriver === true) return false;
  try {
    const declined = Date.parse(browserIdentityStorage().getItem(NAME_DECLINED_KEY));
    return !(now - declined < NAME_DECLINED_FOR_MS);
  } catch { return false; }
}

/** Take the registry's name/room as this browser's own. */
function adopt(current, screen) {
  if (!screen || typeof screen.name !== 'string' || !screen.name) return current;
  const room = typeof screen.room === 'string' && screen.room ? screen.room : null;
  if (current.name === screen.name && (current.room ?? null) === room) return current;
  const next = { ...current, name: screen.name };
  if (room) next.room = room; else delete next.room;
  return persistBrowserIdentity(next);
}

export function ClientIdentityProvider({ children, api = defaultHouseApi }) {
  const [identity, setIdentity] = useState(() => {
    const created = createBrowserIdentity({ randomUuid: uuidV4 });
    // One id per browser: every request now names this browser the way the
    // screen registry and the house view do (set before any child effect
    // issues a request).
    const previous = adoptBrowserDeviceId(created.clientId);
    if (previous) { try { browserIdentityStorage()?.setItem(PREVIOUS_ID_KEY, previous); } catch { /* storage refused */ } }
    return created;
  });
  const [mayAsk, setMayAsk] = useState(() => mayAskForName());
  // Today has drawn its sections once: nothing is asked while the page is still filling.
  const [homeSettled, setHomeSettled] = useState(false);
  const markHomeSettled = useCallback(() => setHomeSettled(true), []);
  const [registered, setRegistered] = useState(null); // registry Screen for this browser
  const registration = useControlRegistration(identity.clientId);
  const editRevision = useRef(0);
  const identityRef = useRef(identity);
  identityRef.current = identity;

  // Announce once this browser is a screen worth listing: named by a person,
  // or playing. An unnamed browser that merely opened the app is not
  // registered (every private window would become a lasting row), and the
  // made-up "Browser 1a2b…" name is never sent — the registry synthesizes it.
  const [playing, setPlaying] = useState(false);
  const markPlaying = useCallback(() => setPlaying(true), []);
  const named = !isPlaceholderName(identity.name);
  const firstUse = mayAsk && !named;
  useEffect(() => {
    if (!named && !playing) return undefined;
    let cancelled = false;
    const announcedBeforeEdit = editRevision.current;
    const { deviceId, name, room } = identityRef.current;
    let previousId = null;
    try { previousId = browserIdentityStorage()?.getItem(PREVIOUS_ID_KEY) || null; } catch { /* storage refused */ }
    api.announceScreen({ id: deviceId, name: isPlaceholderName(name) ? undefined : name, room, playing, previousId })
      .then((res) => {
        if (previousId) { try { browserIdentityStorage()?.removeItem(PREVIOUS_ID_KEY); } catch { /* storage refused */ } }
        if (cancelled || announcedBeforeEdit !== editRevision.current || !res?.screen) return;
        houseLog.screenAnnounced({ deviceId, name: res.screen.name, adopted: res.screen.name !== name });
        setRegistered(res.screen);
        setIdentity((current) => adopt(current, res.screen));
      })
      .catch((error) => {
        if (!cancelled) houseLog.announceFailed({ deviceId, status: error?.status ?? null, code: error?.code ?? null, error: error?.message });
      });
    return () => { cancelled = true; };
  }, [api, identity.deviceId, named, playing]);

  /**
   * Rename this browser (and/or set its room). Resolves to
   * `{ ok: true, screen?, local? }` or `{ ok: false, code, suggestion?, heldBy?, routines?, error?, savedName? }`.
   * Pass `confirm: true` after showing the routines a ROUTINES_TARGET listed;
   * `onCollision: "suffix"` takes the registry's free suggestion.
   */
  const rename = useCallback(async ({ name, room, confirm = false, onCollision, existingNames = [] } = {}) => {
    const current = identityRef.current;
    const nextName = typeof name === 'string' ? name.trim() : '';
    const nextRoom = typeof room === 'string' ? room.trim() : '';
    const nameChanged = !!nextName && nextName !== current.name;
    const roomChanged = room !== undefined && nextRoom !== (current.room ?? '');
    const id = current.deviceId;
    let screen = null;
    let savedName;
    try {
      if (nameChanged) {
        const send = () => api.renameScreen(id, { name: nextName, confirm, onCollision });
        const res = await send().catch(async (error) => {
          if (error?.code !== 'SCREEN_NOT_FOUND') throw error;
          const announced = await api.announceScreen({ id, name: isPlaceholderName(current.name) ? undefined : current.name, room: current.room, playing: true });
          screen = announced?.screen ?? null;
          return send();
        });
        screen = res?.screen ?? screen;
        savedName = res?.screen?.name ?? nextName;
        houseLog.screenRenamed({ deviceId: id, from: current.name, to: savedName, routines: res?.routines?.length ?? 0, self: true });
      }
      if (roomChanged) {
        const res = await api.setScreenRoom(id, nextRoom || null);
        screen = res?.screen ?? screen;
        houseLog.roomSet({ deviceId: id, room: nextRoom || null, self: true });
      }
      return { ok: true, screen };
    } catch (error) {
      if (error?.code === 'NAME_TAKEN' || error?.code === 'ROUTINES_TARGET') {
        houseLog.renameConflict({ deviceId: id, code: error.code, routines: error.details?.routines?.length ?? 0 });
        return { ok: false, code: error.code, ...error.details };
      }
      if (!screen && savedName === undefined && (error?.transient || error?.status === 501)) {
        // The registry is out of reach: rename locally, unique among the
        // names this device can see (the registry re-reads it on announce).
        houseLog.adminActionFailed({ action: 'rename-self', deviceId: id, error: error?.message, fallback: 'local' });
        editRevision.current++;
        setIdentity((prev) => renameBrowserIdentity(prev, {
          name: nextName || prev.name, room: room === undefined ? prev.room : nextRoom, existingNames, storage: browserIdentityStorage(),
        }));
        return { ok: true, local: true };
      }
      houseLog.adminActionFailed({ action: 'rename-self', deviceId: id, status: error?.status ?? null, code: error?.code ?? null, error: error?.message });
      return { ok: false, code: error?.code ?? 'FAILED', error: error?.message ?? 'Could not rename', savedName };
    } finally {
      if (screen) {
        editRevision.current++;
        setRegistered(screen);
        setIdentity(prev => adopt(prev, screen));
      }
    }
  }, [api]);

  const declineName = useCallback(() => {
    try { browserIdentityStorage()?.setItem(NAME_DECLINED_KEY, new Date().toISOString()); } catch { /* storage refused */ }
    setMayAsk(false);
    houseLog.firstUseSkipped({ deviceId: identityRef.current.deviceId });
  }, []);

  const value = useMemo(() => ({
    ...identity,
    displayName: identity.name,
    controlClientId: identity.clientId,
    controlReady: registration.ready,
    registered,
    rename,
    markPlaying,
    firstUse,
    homeSettled,
    markHomeSettled,
    declineName,
  }), [identity, registration.ready, registered, rename, markPlaying, firstUse, homeSettled, markHomeSettled, declineName]);

  return (
    <ClientIdentityContext.Provider value={value}>
      {children}
    </ClientIdentityContext.Provider>
  );
}

export default ClientIdentityProvider;
