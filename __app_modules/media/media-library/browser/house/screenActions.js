// frontend/src/modules/Media/house/screenActions.js
// One-screen actions the house view (and a screen's controls) offer beyond
// transport: Put it back (RQ-STEER-21), switching Add only off from the row
// (RQ-PLAY-10), and Stop "and turn the screen off" (RQ-STEER-11). Each
// reports through the one outcome system, naming the screen.
import { useCallback, useContext } from 'react';
import { PeekContext } from "../peek/PeekContext.js";
import { DispatchContext } from "../cast/DispatchProvider.jsx";
import { deviceKind } from "../cast/castCopy.js";
import { houseApi as defaultApi } from "./houseApi.js";
import houseLog from "./houseLog.js";
import { ADD_ONLY_COPY } from "../controller/addOnlyCopy.js";
// One source for why a Put it back was refused (also the intent's words).
import { PUT_BACK_REASONS } from "../peek/intentControls.js";

/**
 * Whether Stop may offer "and turn the screen off" (RQ-STEER-11, O4): only a
 * configured screen with device control (devices.yml `device_control`, the
 * one `/device/:id/off` acts on), never a speaker or a browser.
 */
export function supportsScreenOff(device) {
  if (!device || typeof device.id !== 'string' || device.id.startsWith('browser:')) return false;
  if (deviceKind(device) === 'speaker') return false;
  return !!(device.device_control || device.capabilities?.deviceControl);
}

function reasonOf(error) {
  const code = error?.code ?? error?.http?.code ?? null;
  if (code && PUT_BACK_REASONS[code]) return PUT_BACK_REASONS[code];
  const message = error?.message ?? '';
  if (/PUT_BACK_UNAVAILABLE/.test(message)) return PUT_BACK_REASONS.PUT_BACK_UNAVAILABLE;
  return "The screen didn't answer";
}

/**
 * Why Off did not turn the screen off. A 200 answer with ok:false carries a
 * sentence for the person ("Still being switched on. Try again in a moment.").
 */
export function offRefusal(error, stopped) {
  if (error?.code === 'DEVICE_BUSY') return 'A video call is in progress there';
  if (error?.status === 200 && error?.message) return error.message;
  return stopped ? 'Playback stopped; the screen is still on' : "The screen didn't answer";
}

/** Why On or Off did not switch one screen: the station's sentence when it gave one. */
export function switchRefusal(error) {
  if (error?.code === 'DEVICE_BUSY') return 'A video call is in progress there';
  if (error?.message && (error?.status === 200 || error?.status === 400 || error?.status === 409)) return error.message;
  return "The screen didn't answer";
}

/**
 * The switch buttons for a device's screens (status.switches). A screen that
 * is on offers Off, one that is off offers On, one nobody can read offers both.
 */
export function switchOffers(switches) {
  if (!Array.isArray(switches)) return [];
  return switches.filter(row => row && typeof row.id === 'string').flatMap(row => {
    const screen = { id: row.id, name: row.name ?? row.id };
    if (row.state === 'on') return [{ screen, on: false }];
    if (row.state === 'off') return [{ screen, on: true }];
    return [{ screen, on: true }, { screen, on: false }];
  });
}

export function useScreenActions({ api = defaultApi } = {}) {
  const peek = useContext(PeekContext);
  const outcomes = useContext(DispatchContext);

  const report = useCallback((deviceId, kind, ok, copy) => {
    outcomes?.recordLocal?.({
      kind, phase: ok ? 'confirmed' : 'failed', targetId: deviceId,
      item: { contentId: null, title: null }, command: { copy },
    });
  }, [outcomes]);

  // The controller's putBack opens the note's `putBack:<noteId>` intent
  // (peek/intentControls.js), which hides the button on every surface at once.
  const putBack = useCallback(async ({ deviceId, name, noteId }) => {
    try {
      const result = await peek?.getController?.(deviceId)?.sessionControls?.putBack?.(noteId);
      if (!result || result.ok === false) throw Object.assign(new Error(result?.error ?? 'refused'), { code: result?.code });
      houseLog.putBack({ deviceId, noteId });
      report(deviceId, 'putBack', true, { primary: `Put back on ${name}`, secondary: null });
      return true;
    } catch (error) {
      houseLog.putBackFailed({ deviceId, noteId, error: error?.message, code: error?.code ?? null });
      report(deviceId, 'putBack', false, { primary: `Couldn't put it back on ${name}`, secondary: reasonOf(error) });
      return false;
    }
  }, [peek, report]);

  const addOnlyOff = useCallback(async ({ deviceId, name }) => {
    try {
      const result = await peek?.getController?.(deviceId)?.sessionControls?.setAddOnly?.(false);
      if (!result || result.ok === false) throw new Error(result?.error ?? 'refused');
      houseLog.addOnlyOff({ deviceId });
      report(deviceId, 'addOnly', true, { primary: ADD_ONLY_COPY.turnedOff(name), secondary: ADD_ONLY_COPY.turnedOffDetail });
      return true;
    } catch (error) {
      houseLog.addOnlyOffFailed({ deviceId, error: error?.message });
      report(deviceId, 'addOnly', false, { primary: ADD_ONLY_COPY.turnOffFailed(name), secondary: reasonOf(error) });
      return false;
    }
  }, [peek, report]);

  const stopAndTurnOff = useCallback(async ({ deviceId, name }) => {
    let stopped = false;
    try {
      const result = await peek?.getController?.(deviceId)?.transport?.stop?.({ keepMusic: false });
      stopped = !!result && result.ok !== false;
    } catch { stopped = false; }
    try {
      await api.screenOff(deviceId);
      houseLog.screenOff({ deviceId, stopped });
      report(deviceId, 'screenOff', true, {
        primary: stopped ? `Stopped ${name} and turned the screen off` : `Turned ${name} off`,
        secondary: stopped ? 'Queue kept' : null,
      });
      return true;
    } catch (error) {
      houseLog.screenOffFailed({ deviceId, stopped, status: error?.status ?? null, error: error?.message });
      report(deviceId, 'screenOff', false, {
        primary: `Couldn't turn ${name} off`,
        secondary: offRefusal(error, stopped),
      });
      return false;
    }
  }, [peek, api, report]);

  // One switchable screen of a device (status.switches[]), on or off. A 200
  // answer with ok:false is a refusal, and its sentence is shown.
  const switchScreen = useCallback(async ({ deviceId, screen, on }) => {
    const label = screen?.name ?? 'the screen';
    try {
      await (on ? api.screenOn : api.screenOff)(deviceId, { screen: screen?.id });
      houseLog.screenSwitch({ deviceId, screen: screen?.id ?? null, on });
      report(deviceId, on ? 'screenOn' : 'screenOff', true, { primary: `Turned ${label} ${on ? 'on' : 'off'}`, secondary: null });
      return true;
    } catch (error) {
      houseLog.screenSwitchFailed({ deviceId, screen: screen?.id ?? null, on, status: error?.status ?? null, code: error?.code ?? null, error: error?.message });
      report(deviceId, on ? 'screenOn' : 'screenOff', false, { primary: `Couldn't turn ${label} ${on ? 'on' : 'off'}`, secondary: switchRefusal(error) });
      return false;
    }
  }, [api, report]);

  return { putBack, addOnlyOff, stopAndTurnOff, switchScreen };
}

export default useScreenActions;
