/**
 * What there is to continue in a saved game, by the same rule as the launch card (`resumeChoices` in the page's
 * `resumeSource.js`, whose test runs both over the same records): a game with a save of its own continues from that,
 * and offers the exact moment beside it only when both came from one capture. In a migrated, imported or recovered
 * pair the moment can be older than the save.
 * @param {string} saveMode  the game's: `battery` keeps a save of its own, `state` only moments
 * @param {{ kind: string, artifacts: { battery: object|null, snapshot: object|null } }} record
 * @returns {{ save: boolean, moment: boolean }} both false when there is nothing, as after a reset
 */
export function whatToContinue(saveMode, { kind, artifacts }) {
  const save = saveMode === 'battery' && Boolean(artifacts.battery);
  return { save, moment: Boolean(artifacts.snapshot) && (!save || kind === 'save') };
}
