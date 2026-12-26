/**
 * Whether somebody was using a screen, from what its page logged: notes at the piano, keypad presses, playback, a
 * workout. `chord.identify` is free playing, with no lesson or game open. Piano notes reach the page over the network, so the screen itself never sees a key pressed.
 */
const USE = '(_msg:~"^(piano[.](exercise|learn|score|stage|game|chess)|chord[.]identify|numpad[.]key|kiosk-bridge[.]keyCapture'
  + '|playback[.](started|render_fps))" or (_msg:="fitness-profile" "data.sessionActive":="true"))';
const SAID = [[/^(piano|chord)/, 'piano'], [/^playback/, 'playback'], [/^fitness/, 'a workout'], [/./, 'the keypad or remote']];

/** @param {(logsql: string) => Promise<object[]>} queryLogs */
export function createDeviceUseLog(queryLogs) {
  return async (deviceId, sinceMs) => {
    if (!/^[a-z0-9][a-z0-9_-]{0,99}$/i.test(deviceId)) throw new Error('Not a device id');
    const [row] = await queryLogs(`_time:${Math.ceil(sinceMs / 1000)}s "context.deviceId":="${deviceId}" ${USE} | sort by (_time desc) | limit 1`);
    return row ? SAID.find(([name]) => name.test(row._msg))[1] : null;
  };
}
