import { spawnSync } from 'node:child_process'
import { expect, it } from 'vitest'

// The rules need only evdev's key names, so stand in for it off Linux.
const names = `A B R ESC LEFTCTRL RIGHTCTRL LEFTSHIFT LEFTALT RIGHTALT LEFTMETA RIGHTMETA COMPOSE SYSRQ WWW HOMEPAGE MAIL CALC
  COMPUTER FILE SEARCH SWITCHVIDEOMODE 1 2 SELECT ${Array.from({ length: 24 }, (_, i) => 'F' + (i + 1)).join(' ')}`.split(/\s+/)
const python = body => {
  const run = spawnSync('python3', ['-c', `
import sys, types
from types import SimpleNamespace as N
sys.dont_write_bytecode = True
codes = {'KEY_' + n: i + 1 for i, n in enumerate(${JSON.stringify(names)})}
e = types.ModuleType('ecodes'); e.__dict__.update(codes, ecodes=codes, EV_KEY=1)
m = types.ModuleType('evdev'); m.ecodes = e; sys.modules['evdev'] = m
sys.path.insert(0, '__capabilities/hid-input/linux/keypad')
from input_rules import *
def dev(name, keys, uniq='', bus=3, phys='usb'):
  return N(name=name, uniq=uniq, phys=phys, info=N(bustype=bus), capabilities=lambda: {1: [codes['KEY_' + k] for k in keys]})
def ev(key, value): return N(type=1, code=codes['KEY_' + key], value=value)
${body}`], { encoding: 'utf8' })
  expect(run.stderr).toBe('')
}

it('binds named pads, guards wired keyboards and leaves the rest alone', () => python(`
pads, guard = read_config({'devices': [
  {'serial': 'S1', 'bindings': {'KEY_1': {'app': 'reload'}, '2': 'ctrl+esc'}},
  {'name': 'Remote', 'bindings': {'KEY_SELECT': {'exec': 'true'}}}]})
assert guard
assert choose(dev('Pad', ['1', 'A'], 'S1'), pads, True)[codes['KEY_1']] == ('app', 'reload')
assert choose(dev('Pad Mouse', [], 'S1'), pads, True) is None
assert choose(dev('Remote Keyboard', ['SELECT']), pads, True)
board = ['A', 'LEFTCTRL']
assert choose(dev('Keyboard', board), pads, True) == {}
assert choose(dev('Keyboard', board), pads, False) is None
assert choose(dev('Bluetooth board', board, bus=5), pads, True) is None
assert choose(dev('dayside-input', board), pads, True) is None
assert choose(dev('Power Button', []), pads, True) is None
for bad in ({'app': 'shell'}, {'app': 'reload', 'exec': 'x'}, 'nope+r', ''):
  try: parse_binding(bad)
  except ValueError: continue
  raise AssertionError(bad)
`))

it('drops keys that leave the app, and never leaves a key stuck', () => python(`
f = Filter({})
for key in ('LEFTALT', 'LEFTMETA', 'F4', 'SYSRQ', 'WWW'):
  assert [f.passes(ev(key, v), True) for v in (1, 2, 0)] == [False] * 3, key
assert [f.passes(ev('A', v), True) for v in (1, 2, 0)] == [True] * 3
assert f.passes(ev('ESC', 1), True) and f.passes(ev('ESC', 0), True)
assert f.passes(ev('LEFTCTRL', 1), True)
assert not f.passes(ev('ESC', 1), True)
# Pressed while the desktop was showing, released after the app came back.
assert f.passes(ev('LEFTALT', 1), False) and f.passes(ev('LEFTALT', 0), True)
pad = Filter({codes['KEY_1']: ('app', 'reload')})
assert not pad.passes(ev('1', 1), True) and not pad.passes(ev('1', 0), True) and pad.passes(ev('B', 1), True)
# A pad's keys without a binding are guarded too.
assert not pad.passes(ev('LEFTMETA', 1), True) and not pad.passes(ev('F4', 1), True)
`))

it('knows which shortcuts are for the desktop, so the app is put away first', () => python(`
for spec in ('ctrl+esc', 'super+r', 'alt+f2', 'super'):
  assert leaves_app(*parse_chord(spec)), spec
for spec in ('ctrl+shift+r', 'esc', 'a', 'ctrl+a'):
  assert not leaves_app(*parse_chord(spec)), spec
`))
