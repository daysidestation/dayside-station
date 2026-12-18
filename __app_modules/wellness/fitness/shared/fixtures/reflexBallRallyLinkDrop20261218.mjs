// One rally of 22 hits in a row (ball counter 88 -> 109), 2026-12-18, as the
// bridge received it. The ball's link dropped between the 19th and 20th hit;
// the bridge reconnected 1.1 s later, and the 20th hit's frame came 0.1 s
// after that, 2.25 s after the 19th. The counter did not skip, so it was the
// very next punch, delivered late. Ball data only.

// ['punch', ms since the first hit, force, counter], or ['drop', ms] / ['up', ms]
// for the link dropping and coming back.
export const RALLY_LINK_DROP_2026_12_18 = Object.freeze([
  ['punch', 0, 456, 88], ['punch', 495, 327, 89], ['punch', 1035, 346, 90], ['punch', 1530, 363, 91],
  ['punch', 2656, 281, 92], ['punch', 3555, 328, 93], ['punch', 4542, 346, 94], ['punch', 5264, 493, 95],
  ['punch', 5896, 353, 96], ['punch', 6343, 320, 97], ['punch', 7201, 593, 98], ['punch', 8100, 504, 99],
  ['punch', 8235, 323, 100], ['punch', 9582, 764, 101], ['punch', 10032, 357, 102], ['punch', 10842, 303, 103],
  ['punch', 11471, 469, 104], ['punch', 13002, 307, 105], ['punch', 13722, 396, 106],
  ['drop', 14763], ['up', 15861],
  ['punch', 15971, 451, 107], ['punch', 16421, 308, 108], ['punch', 17501, 299, 109],
]);

/** What the game counts for this rally: one rally of every hit. */
export const RALLY_LINK_DROP_EXPECT = Object.freeze({ hits: 22, bestStreak: 22, rounds: 1 });

/**
 * The rally as `ble_punching_ball` frames, timed from `startAt` (ms).
 * `linkFrames`: send the drop and the reconnect as link frames (every bridge does).
 * `stampDrop`: the first punch after the drop carries `disconnectedAt` and
 * `reconnectedAt` (newer bridges only); without them the engine has only the
 * link frames to go on.
 */
export function rallyFrames({ startAt, linkFrames = true, stampDrop = true, equipmentId = 'rehearsal-ball', bootId = 'rehearsal' }) {
  const out = [];
  let seq = 0;
  let dropAt = null;
  let upAt = null;
  for (const [kind, ms, force, counter] of RALLY_LINK_DROP_2026_12_18) {
    const at = startAt + ms;
    if (kind === 'drop') {
      dropAt = at;
      if (linkFrames) out.push({ type: 'ble_punching_ball', equipmentId, data: { event: 'disconnected', at: new Date(at).toISOString() } });
      continue;
    }
    if (kind === 'up') {
      upAt = at;
      if (linkFrames) out.push({ type: 'ble_punching_ball', equipmentId, data: { event: 'connected', at: new Date(at).toISOString(), reconnect: true } });
      continue;
    }
    seq += 1;
    const afterReconnect = dropAt !== null;
    out.push({
      type: 'ble_punching_ball',
      equipmentId,
      bootId,
      data: {
        event: 'punch',
        punch: {
          force,
          hitCounter: counter,
          receivedAt: new Date(at).toISOString(),
          receivedAtMono: ms,
          unseen: 0,
          counterReset: false,
          afterReconnect,
          ...(afterReconnect && stampDrop ? { disconnectedAt: new Date(dropAt).toISOString(), reconnectedAt: new Date(upAt).toISOString() } : {}),
          seq,
          checksumOk: true,
        },
      },
    });
    dropAt = null;
    upAt = null;
  }
  return out;
}
