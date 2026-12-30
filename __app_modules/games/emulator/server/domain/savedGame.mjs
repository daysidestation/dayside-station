import { progressTime } from './captureTime.mjs';

/** Whether the moment and the save in a record came from one capture: as played, or put back from one that did. */
export const isOneCapture = ({ kind, oneCapture }) => kind === 'save' || oneCapture === true;

/** Whether two saves were made by the same game file and the same core: only then does the moment of one load here. */
export const sameProvenance = (a, b) => a?.romHash === b?.romHash && a?.core?.name === b?.core?.name
  && a?.core?.bundleHash === b?.core?.bundleHash && a?.core?.format === b?.core?.format
  && a?.core?.variant === b?.core?.variant;

/** What a record that puts `source` back keeps of it. `provenance` is the game and core it is put back for. */
export const putBack = (source, provenance) => ({ capturedAt: progressTime(source) ?? undefined, batteryAt: source.batteryAt, batteryIsNew: source.batteryIsNew,
  oneCapture: isOneCapture(source) && sameProvenance(source.provenance, provenance) });

/**
 * What there is to continue in a saved game, by the same rule as the launch card (`resumeChoices` in the page's
 * `resumeSource.js`, whose test runs both over the same records): a game with a save of its own continues from that,
 * and offers the exact moment beside it only when both came from one capture (`isOneCapture`). In a migrated or
 * imported pair the moment can be older than the save.
 * @param {string} saveMode  the game's: `battery` keeps a save of its own, `state` only moments
 * @param {{ kind: string, oneCapture?: boolean, artifacts: { battery: object|null, snapshot: object|null } }} record
 * @returns {{ save: boolean, moment: boolean }} both false when there is nothing, as after a reset
 */
export function whatToContinue(saveMode, record) {
  const { artifacts } = record;
  const save = saveMode === 'battery' && Boolean(artifacts.battery);
  return { save, moment: Boolean(artifacts.snapshot) && (!save || isOneCapture(record)) };
}
