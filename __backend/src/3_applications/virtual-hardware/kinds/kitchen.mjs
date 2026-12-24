/** The kitchen scale. It says what rests on it every two seconds, and nought when it is empty. */
import { idFrom, number } from './values.mjs';

const SETTLES_MS = 1000;
const weight = (grams) => ({ as: 'weight', grams, settled: true });

export const kitchenScale = {
  kind: 'kitchen-scale', place: 'Kitchen', apps: ['Health'], faults: ['disconnected', 'stale'],
  devices: ({ scales }) => Object.entries(scales?.scales ?? {}).map(([scale, { label }]) => ({ id: idFrom('scale', scale), name: label ?? 'Kitchen scale', scale })),
  actions: () => [{
    id: 'weigh', label: 'Put food on it', type: 'hold', everyMs: 2000,
    values: [number('grams', 'Weight', { min: 20, max: 800, step: 5, start: 180, unit: 'grams' })],
    describe: ({ grams }) => `${grams} grams on it`,
    beat({ values: { grams }, memory, say, after }) {
      // Food counts as put down only when the scale was seen empty before.
      if (!memory.grams) say(weight(0));
      memory.grams = grams;
      after(SETTLES_MS, () => say(weight(grams)));
    },
    rest({ memory, say }) {
      memory.grams = 0;
      say(weight(0));
    },
  }],
  reading: ({ grams }) => (grams ? `${grams} grams` : null),
};

export const KITCHEN_KINDS = [kitchenScale];
