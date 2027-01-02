/**
 * Phone copy for the piano bridge supervisor
 * (__docs/reference/notifications/push-standard.md: names not ids, local times,
 * one tag per device so a later state replaces the earlier card).
 *
 * Three states share one tag: `down` (the bridge is gone and automatic
 * restarts failed), `one-way` (the bridge runs but the piano stopped echoing),
 * and `recovered`. A recovery replaces the alarm card without ringing again.
 * Pure: the caller supplies the times and the household timezone.
 *
 * @module 2_domains/devices/pianoBridgePush
 */
import { formatClockTime, formatDuration, pushData } from '#domains/notification/push/pushText.mjs';

const clean = (value) => (typeof value === 'string' && value.trim() ? value.trim() : null);

/**
 * @param {Object} event
 * @param {'down'|'one-way'|'recovered'} event.kind
 * @param {string} event.deviceId - rides only in the tag, never in the text
 * @param {string} [event.location] - configured room name, e.g. 'Yellow Room'
 * @param {string} [event.since] - ISO time the problem started
 * @param {number} [event.downMs] - for `recovered`: how long it lasted
 * @param {string} [event.reason] - for `one-way`: why the automatic repairs stopped
 * @param {string} [event.timezone]
 * @returns {{title:string, message:string, data:Object}|null}
 */
export function composePianoBridgePush({
  kind, deviceId, location = null, since = null, downMs = null, timezone = null, reason = null,
} = {}) {
  const room = clean(location);
  const where = room ? ` (${room})` : '';
  const at = formatClockTime(since, timezone);
  const tag = `piano-bridge-${deviceId || 'tablet'}`;
  const alarm = pushData({ tag, channel: 'Household alerts', importance: 'high' });

  if (kind === 'down') {
    return {
      title: `🎹 Piano sound is down${where}`,
      message: [
        at ? `The piano bridge app stopped at ${at}.` : 'The piano bridge app stopped.',
        'Automatic restarts have not brought it back.',
        'Open DaysideStation on the tablet, or power-cycle the tablet.',
      ].join(' '),
      data: alarm,
    };
  }
  if (kind === 'one-way' && (reason === 'adapter-unreachable' || reason === 'adapter-unpowered')) {
    return {
      title: `🎹 The piano’s MIDI box stopped${where}`,
      message: [
        at ? `The piano and the tablet have been disconnected since ${at}.` : 'The piano and the tablet are disconnected.',
        reason === 'adapter-unpowered'
          ? 'The box’s smart plug did not come back on: turn the plug on.'
          : 'Unplug the MIDI box’s power, wait 10 seconds, then plug it back in.',
      ].join(' '),
      data: alarm,
    };
  }
  if (kind === 'one-way' && reason === 'tablet-stuck') {
    return {
      title: `🎹 The piano tablet needs a restart${where}`,
      message: [
        at ? `The piano and the tablet have been disconnected since ${at}.` : 'The piano and the tablet are disconnected.',
        'Hold the tablet’s power button and choose Restart.',
      ].join(' '),
      data: alarm,
    };
  }
  if (kind === 'one-way') {
    return {
      title: `🎹 The piano is not receiving sound${where}`,
      message: [
        at ? `Keys still reach the screen, but the piano has not answered since ${at}.`
          : 'Keys still reach the screen, but the piano is not answering.',
        reason === 'instrument-unpowered'
          ? 'Its power plug did not come back on: turn the plug on in Home Assistant.'
          : reason
            ? 'The automatic repairs did not bring it back. Turn the piano off and on, or restart the MIDI box.'
            : 'The bridge is still trying to repair the link.',
      ].join(' '),
      data: alarm,
    };
  }
  if (kind === 'recovered') {
    const span = formatDuration(downMs);
    return {
      title: `🎹 Piano sound is back${where}`,
      message: span ? `Working again after ${span}.` : 'Working again.',
      data: pushData({ tag, channel: 'Household alerts', alertOnce: true }),
    };
  }
  return null;
}

export default composePianoBridgePush;
