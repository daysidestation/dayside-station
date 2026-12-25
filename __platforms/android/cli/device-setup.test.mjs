import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deviceSetup, findSerial, setupProblems } from './device-setup.mjs';

const OWN = 'dev.example.wall';
const HOME = `${OWN}/dev.daysidestation.dayside.cap.lockdown.shell.KioskHome`;
const SERVICE = `${OWN}/dev.daysidestation.dayside.cap.accessibility.shell.DaysideAccessibilityService`;

/** A small Android: the state a factory reset leaves, changed only by the commands it is sent. */
function android() {
  const state = {
    settings: { global: {}, secure: { enabled_accessibility_services: 'maker.app/.Service' }, system: {} },
    packages: new Set([OWN, 'maker.feed', 'maker.accounts', 'android.ui']), off: new Set(), granted: new Set(),
    ops: {}, idle: new Set(), home: 'maker.launcher/.Home', bonded: '', sent: [],
  };
  const shell = command => {
    const w = command.split(' ');
    if (command.startsWith('settings list')) return Object.entries(state.settings[w[2]]).map(([k, v]) => `${k}=${v}`).join('\n');
    if (command.startsWith('settings get')) return `${state.settings[w[2]][w[3]] ?? 'null'}\n`;
    if (command.startsWith('dumpsys package')) return [...state.granted].map(p => `  ${p}: granted=true`).join('\n');
    if (command.startsWith('cmd appops get')) return state.ops[`${w[3]} ${w[4]}`] ? `${w[4]}: ${state.ops[`${w[3]} ${w[4]}`]}\n` : 'No operations.\n';
    if (command === 'dumpsys deviceidle whitelist') return [...state.idle].map(p => `user,${p},1`).join('\n');
    if (command.startsWith('cmd package resolve-activity')) return `priority=0\n${state.home}\n`;
    if (command === 'pm list packages') return [...state.packages].map(p => `package:${p}`).join('\n');
    if (command === 'pm list packages -d') return [...state.off].map(p => `package:${p}`).join('\n');
    if (command === 'dumpsys account') return 'ServiceInfo: AuthenticatorDescription {type=x}, ComponentInfo{maker.accounts/a.B}, uid 1';
    if (command === 'dumpsys bluetooth_manager') return `  Bonded devices:\n${state.bonded}\nmSnoop = false\n`;
    state.sent.push(command);
    for (const part of command.split(' && ')) {
      const p = part.split(' ');
      if (part.startsWith('settings put')) state.settings[p[2]][p[3]] = p[4].replaceAll("'", '');
      if (part.startsWith('pm grant')) state.granted.add(p[3]);
      if (part.startsWith('pm disable-user')) state.off.add(p[4]);
      if (part.startsWith('pm enable')) state.off.delete(p[2]);
      if (part.startsWith('cmd appops set')) state.ops[`${p[3]} ${p[4]}`] = p[5];
      if (part.startsWith('dumpsys deviceidle whitelist +')) state.idle.add(p[3].slice(1));
      if (part.startsWith('cmd package set-home-activity')) state.home = p[3];
    }
    return '';
  };
  const lines = [];
  return { state, lines, deps: { log: line => lines.push(line), adb: async args => (args[0] === 'devices'
    ? 'List of devices attached\n192.0.2.9:5555\tdevice\nUSB1\tdevice\nUSB2\tunauthorized\n'
    : args[3] === 'pm' ? `package:/data/${args[5]}\n` : shell(args[3])) } };
}

const device = {
  id: 'wall', package: OWN,
  setup: {
    home: true, accessibility: true, batteryExempt: true, permissions: ['android.permission.CAMERA'],
    appops: { 'android.ui': { PLAY_AUDIO: 'ignore' } }, settings: { global: { hidden_api_policy: 1 } },
    disabledPackages: ['maker.feed', 'maker.gone'], keepPackages: ['maker.accounts'], byHand: ['Press both volume buttons'],
  },
};

test('a check after a factory reset names what is missing and changes nothing', async () => {
  const w = android();
  assert.equal(await deviceSetup({ device, mode: 'check' }, w.deps), false);
  assert.deepEqual(w.state.sent, []);
  assert.ok(w.lines.includes('✗ setting global hidden_api_policy = 1'));
  assert.ok(w.lines.includes('✗ maker.feed is off'));
  assert.ok(w.lines.includes('✓ maker.gone is off'), 'an app that is not installed needs nothing');
  assert.ok(w.lines.includes('• by hand: Press both volume buttons'));
});

test('apply puts everything back, keeps the maker\'s services, and has nothing to do the second time', async () => {
  const w = android();
  assert.equal(await deviceSetup({ device, mode: 'apply' }, w.deps), true);
  assert.equal(w.state.settings.secure.enabled_accessibility_services, `maker.app/.Service:${SERVICE}`);
  assert.equal(w.state.home, HOME);
  assert.deepEqual([...w.state.off], ['maker.feed']);
  w.state.sent.length = 0;
  assert.equal(await deviceSetup({ device, mode: 'apply' }, w.deps), true);
  assert.deepEqual(w.state.sent, []);
});

test("apply never switches off the app that owns the device's accounts, or our own", async () => {
  const w = android();
  const bad = { ...device, setup: { disabledPackages: ['maker.accounts', OWN] } };
  assert.equal(await deviceSetup({ device: bad, mode: 'apply' }, w.deps), false);
  assert.equal(w.state.off.size, 0);
});

test('an unpaired keyboard fails the check and is left to a person', async () => {
  const w = android();
  const keyboard = { ...device, setup: { bluetooth: [{ name: 'Desk Keyboard' }] } };
  assert.equal(await deviceSetup({ device: keyboard, mode: 'apply' }, w.deps), false);
  assert.deepEqual(w.state.sent, []);
  w.state.bonded = '    02:00:00:00:00:01 [  LE  ] Desk Keyboard';
  assert.equal(await deviceSetup({ device: keyboard, mode: 'check' }, w.deps), true);
});

test('the block is refused when a word could not be a name, or a package is kept and switched off', () => {
  assert.deepEqual(setupProblems(device.setup), []);
  assert.equal(setupProblems({ disabledPackages: ['a.b; reboot'] }).length, 1);
  assert.equal(setupProblems({ settings: { global: { x: '1 && reboot' } } }).length, 1);
  assert.equal(setupProblems({ disabledPackages: ['a.b'], keepPackages: ['a.b'] }).length, 1);
  assert.equal(setupProblems({ typo: true }).length, 1);
});

test('the USB connection is chosen before the network one', async () => {
  assert.equal(await findSerial(OWN, android().deps.adb), 'USB1');
});
