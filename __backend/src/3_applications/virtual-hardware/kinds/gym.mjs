/**
 * What is in the gym. Every device comes from the household's own fitness
 * settings, so a new strap or bike there is a new virtual one here.
 */
import { choice, idFrom, number, whose } from './values.mjs';

const GYM = { place: 'Gym', apps: ['Fitness'] };
const asList = (value) => (value == null ? [] : [value].flat());
/** Closes part of the gap at each beat, as a heart or a pair of legs does. */
const towards = (now, target, least) => {
  const gap = target - now;
  return Math.abs(gap) <= least ? target : now + Math.sign(gap) * Math.max(least, Math.round(Math.abs(gap) * 0.35));
};
const waver = (chance) => Math.round(chance() * 2 - 1);

export const heartRateStrap = {
  ...GYM, kind: 'heart-rate-strap', faults: ['disconnected', 'low-battery', 'stale'], battery: true,
  devices: ({ fitness, nameOf }) => Object.entries(fitness.devices?.heart_rate ?? {}).flatMap(([sensor, people]) =>
    asList(people).map((person) => ({ id: idFrom('strap', person), name: `${whose(nameOf(person))} heart rate strap`, sensor }))),
  actions: () => [{
    id: 'wear', label: 'Wear it', type: 'hold', everyMs: 2000,
    values: [number('bpm', 'Heart rate', { min: 40, max: 200, start: 110, unit: 'beats a minute' })],
    beat({ values, memory, nowMs, chance, say }) {
      memory.startedMs ??= nowMs;
      memory.steady = towards(memory.steady ?? 75, values.bpm, 3);
      memory.bpm = Math.min(200, Math.max(40, memory.steady + waver(chance)));
      memory.beats = (memory.beats ?? 0) + memory.bpm / 30;
      say({ as: 'heart-rate', bpm: memory.bpm, beats: Math.floor(memory.beats), seconds: (nowMs - memory.startedMs) / 1000 });
    },
  }],
  reading: ({ bpm }) => (bpm ? `${bpm} beats a minute` : null),
};

const equipmentOf = (fitness, test) => (fitness.equipment ?? []).filter((each) => each?.id && test(each));

export const bike = {
  ...GYM, kind: 'bike', faults: ['disconnected', 'low-battery', 'stale'], battery: true,
  devices: ({ fitness }) => equipmentOf(fitness, ({ cadence }) => cadence != null).map((each) => ({
    id: idFrom('bike', each.id), name: each.name ?? each.id, sensor: String(asList(each.cadence)[0]), fastest: Number(each.max_rpm) || 120,
  })),
  actions: ({ fastest }) => [{
    id: 'pedal', label: 'Pedal', type: 'hold', everyMs: 1000,
    values: [number('rpm', 'Pedal speed', { min: 0, max: fastest, start: Math.min(80, fastest), unit: 'turns a minute' })],
    beat({ values, memory, nowMs, chance, say }) {
      memory.startedMs ??= nowMs;
      memory.steady = towards(memory.steady ?? 0, values.rpm, 4);
      memory.rpm = memory.steady && Math.max(0, memory.steady + waver(chance));
      memory.turns = (memory.turns ?? 0) + memory.rpm / 60;
      say({ as: 'cadence', rpm: memory.rpm, turns: Math.floor(memory.turns), seconds: (nowMs - memory.startedMs) / 1000 });
    },
    rest({ memory, nowMs, say }) {
      Object.assign(memory, { steady: 0, rpm: 0 });
      say({ as: 'cadence', rpm: 0, turns: Math.floor(memory.turns ?? 0), seconds: (nowMs - (memory.startedMs ?? nowMs)) / 1000 });
    },
  }],
  reading: ({ rpm }) => (rpm == null ? null : `${rpm} turns a minute`),
};

const PRESS = /^(\d)_(single|double|long|hold)$/;
const pressLabel = (press, does) => {
  const [, button, how] = PRESS.exec(press) ?? [null, press, 'single'];
  const what = { single: 'Press', double: 'Press twice', long: 'Hold', hold: 'Hold' }[how];
  return `${what} button ${button}${does ? `: ${does}` : ''}`;
};

export const handlebarButtons = {
  ...GYM, kind: 'buttons', faults: ['disconnected'],
  devices: ({ fitness, nameOf }) => (fitness.selectors ?? []).filter((each) => each?.mqtt_topic && each.buttons).map((each) => {
    const on = equipmentOf(fitness, ({ id }) => id === each.equipment)[0]?.name ?? each.equipment;
    return {
      id: idFrom('buttons', each.equipment), name: `Buttons on ${on}`, topic: each.mqtt_topic,
      presses: Object.entries(each.buttons).map(([press, person]) => ({ id: press, label: pressLabel(press, nameOf(person)) })),
    };
  }),
  actions: ({ presses }) => [{
    id: 'press', label: 'Press a button', type: 'event', values: [choice('button', 'Button', presses)],
    perform({ values, say }) { say({ as: 'button', press: values.button }); },
  }],
};

/** Nine blows in one go, then a breather. */
const BLOWS = 9;
const ROUND = 16;
const round = (value) => Math.round(value * 10) / 10;
const blow = (force, left, chance) => ({
  as: 'shake', shaking: true, x: round(left ? -force : force), y: round(chance() * 8 - 4), z: round(force * 0.5),
});
const STILL = { as: 'shake', shaking: false, x: 0, y: 0, z: 0 };

export const punchingBag = {
  ...GYM, kind: 'punching-bag', faults: ['disconnected', 'low-battery', 'stale'], battery: true,
  devices: ({ fitness }) => equipmentOf(fitness, ({ sensor }) => sensor?.type === 'vibration' && sensor.mqtt_topic)
    .map(({ id, name, sensor }) => ({ id: idFrom('bag', id), name: name ?? id, topic: sensor.mqtt_topic })),
  actions: () => [{
    id: 'punch', label: 'One punch', type: 'event',
    values: [choice('force', 'How hard', [{ id: 'light', label: 'Light' }, { id: 'hard', label: 'Hard' }], 'hard')],
    perform({ values, memory, chance, say, after }) {
      memory.punches = (memory.punches ?? 0) + 1;
      say(blow(values.force === 'hard' ? 25 : 11, memory.punches % 2, chance));
      after(300, () => say(STILL));
    },
  }, {
    id: 'spar', label: 'Rounds of punches', type: 'hold', everyMs: 700, values: [],
    beat({ memory, chance, say }) {
      const at = (memory.round ?? 0) % ROUND;
      memory.round = at + 1;
      if (at > BLOWS) return;
      if (at === BLOWS) { say(STILL); return; }
      memory.punches = (memory.punches ?? 0) + 1;
      // Left, right, and a harder one every third time.
      say(blow((at % 3 === 2 ? 22 : 11) + chance() * 6, at % 2, chance));
    },
    rest({ memory, say }) { memory.round = 0; say(STILL); },
  }],
  reading: ({ punches }) => (punches ? `${punches} ${punches === 1 ? 'punch' : 'punches'}` : null),
};

const stepOn = ({ memory, say, after, forMs, stomp = false }) => {
  memory.steps = (memory.steps ?? 0) + 1;
  const counts = () => ({ steps: memory.steps, stomps: memory.stomps ?? 0 });
  say({ as: 'step', event: 'pressed', on: true, ...counts() });
  if (stomp) {
    memory.stomps = (memory.stomps ?? 0) + 1;
    say({ as: 'step', event: 'stomped', on: true, ...counts() });
  }
  after(forMs, () => say({ as: 'step', event: 'released', on: false, ...counts() }));
};

export const stepMat = {
  ...GYM, kind: 'step-mat', faults: ['disconnected', 'stale'],
  devices: ({ fitness, mats }) => Object.entries(mats.pressure_mats ?? {}).map(([mat, { label } = {}]) => {
    const equipment = equipmentOf(fitness, (each) => (each.pressure_mat ?? each.sensor?.pressure_mat) === mat)[0];
    return { id: idFrom('mat', equipment?.id ?? mat), name: equipment?.name ?? label ?? mat, mat };
  }),
  actions: () => [{
    id: 'stomp', label: 'One stomp', type: 'event', values: [],
    perform: (now) => stepOn({ ...now, forMs: 350, stomp: true }),
  }, {
    id: 'step', label: 'Keep stepping', type: 'hold', everyMs: ({ pace }) => 60_000 / pace,
    values: [number('pace', 'Pace', { min: 20, max: 140, step: 5, start: 60, unit: 'steps a minute' })],
    beat: (now) => stepOn({ ...now, forMs: 60_000 / now.values.pace * 0.45 }),
    rest({ memory, say }) { say({ as: 'step', event: 'released', on: false, steps: memory.steps ?? 0, stomps: memory.stomps ?? 0 }); },
  }],
  reading: ({ steps, stomps }) => (steps ? `${steps} steps${stomps ? `, ${stomps} hard` : ''}` : null),
};

export const skippingRope = {
  ...GYM, kind: 'skipping-rope', faults: ['disconnected', 'stale'],
  devices: ({ fitness }) => equipmentOf(fitness, ({ type, ble }) => type === 'jumprope' && ble)
    .map(({ id, name, ble }) => ({ id: idFrom('rope', id), name: name ?? id, address: String(ble) })),
  actions: () => [{
    id: 'skip', label: 'Skip', type: 'hold', everyMs: 1000,
    values: [number('pace', 'Pace', { min: 30, max: 180, step: 5, start: 110, unit: 'jumps a minute' })],
    beat({ values, memory, say }) {
      memory.turned = (memory.turned ?? 0) + values.pace / 60;
      memory.jumps = Math.floor(memory.turned);
      say({ as: 'jumps', jumps: memory.jumps });
    },
  }],
  reading: ({ jumps }) => (jumps ? `${jumps} jumps` : null),
};

export const GYM_KINDS = [heartRateStrap, bike, handlebarButtons, punchingBag, stepMat, skippingRope];
