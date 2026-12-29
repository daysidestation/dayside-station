// An in-room prompt advances presentation only. No grade, attempt or media.
export const manualActivity = {
  validate: config => Boolean(config?.instructions) && !config.material,
  open: ({ slotId }) => ({ slotId }),
  dispatch: () => ({}),
  close: () => {},
  // There is no external write to reconcile for an interrupted manual cue.
  lookup: () => ({ cancelled: true }),
};
