/**
 * What the household scans, taps and touches: barcode scanners, card readers and
 * the fingerprint reader. Scanners come from the household's devices, readers and
 * cards from its trigger settings, fingers from its people. Only the printed
 * labels are listed for the virtual scanners, because a label is not a device.
 */
import { choice, idFrom, text, whose } from './values.mjs';

const isFoodCode = (code) => /^\d+$/.test(code);
const labelsFor = (script, reads) => (script?.labels ?? [])
  .filter((label) => label?.reads === reads && label.code && label.name)
  .map(({ code, name }) => ({ id: String(code), label: name }));

/** Scans one code. Every scan has a number of its own, as a scanner gives it. */
function scan({ memory, nowMs, chance, say }, code) {
  memory.code = code;
  say({ as: 'scan', code, route: isFoodCode(code) ? 'nutribot' : 'content', number: `${nowMs}-${Math.floor(chance() * 1e9)}` });
}

const scanOne = (id, label, options) => (options.length ? [{
  id, label, type: 'event', values: [choice('code', label, options)],
  describe: ({ code }) => `scanned ${options.find((each) => each.id === code).label}`,
  perform: (hands) => scan(hands, hands.values.code),
}] : []);

export const barcodeScanner = {
  kind: 'barcode-scanner', place: 'Scanners and cards', apps: ['Health', 'TV', 'School'], faults: ['disconnected'],
  devices: ({ devices }) => Object.entries(devices).filter(([, { type } = {}]) => type === 'barcode-scanner')
    .map(([scanner, { name }]) => ({ id: idFrom('scanner', scanner), name: `Barcode scanner: ${name ?? scanner}`, scanner })),
  actions: (_device, { script }) => [
    ...scanOne('food', 'Scan a food', labelsFor(script, 'food')),
    ...scanOne('media', 'Play a label on the TV', labelsFor(script, 'media')),
    {
      id: 'code', label: 'Scan', type: 'event', values: [text('code', 'Any other code', { max: 512, hint: 'The code under a barcode' })],
      describe: () => 'scanned a typed code',
      perform: (hands) => scan(hands, hands.values.code),
    },
  ],
};

export const cardReader = {
  kind: 'card-reader', place: 'Scanners and cards', apps: ['School', 'TV'], faults: ['disconnected'],
  devices: ({ cards, nameOf }) => {
    const held = Object.entries(cards.tags ?? {}).flatMap(([uid, { global = {} }]) => {
      const label = global.school_learner ? `${whose(nameOf(String(global.school_learner)))} card` : global.note;
      return label ? [{ id: uid, label }] : [];
    });
    return !held.length ? [] : Object.entries(cards.readers ?? {}).filter(([, room]) => cards.locations?.[room])
      .map(([reader, room]) => ({ id: idFrom('cards', reader), name: `Card reader in the ${room}`, reader, held }));
  },
  actions: ({ held }) => [{
    id: 'tap', label: 'Tap a card', type: 'event', values: [choice('card', 'Card', held)],
    describe: ({ card }) => `tapped ${held.find(({ id }) => id === card).label}`,
    perform({ values, say }) { say({ as: 'card', uid: values.card }); },
  }],
};

const STRANGER = { id: 'nobody', label: 'A finger nobody knows', finger: null };

export const fingerprintReader = {
  kind: 'fingerprint-reader', place: 'Scanners and cards', apps: ['Bank', 'Fitness'], faults: ['disconnected'],
  devices({ people, nameOf }) {
    const fingers = [...people].flatMap(([person, profile]) => {
      const finger = profile?.identities?.fingerprints?.[0]?.id;
      return finger ? [{ id: person, label: `${whose(nameOf(person))} finger`, finger }] : [];
    });
    return fingers.length ? [{ id: 'fingerprint-reader', name: 'Fingerprint reader', fingers: [...fingers, STRANGER] }] : [];
  },
  actions: ({ fingers }) => [{
    id: 'touch', label: 'Touch the reader', type: 'event', values: [choice('person', 'Finger', fingers.map(({ id, label }) => ({ id, label })))],
    describe: ({ person }) => `touched with ${fingers.find(({ id }) => id === person).label}`,
    perform({ values, say }) { say({ as: 'finger', finger: fingers.find(({ id }) => id === values.person).finger }); },
  }],
};

export const READER_KINDS = [barcodeScanner, cardReader, fingerprintReader];
