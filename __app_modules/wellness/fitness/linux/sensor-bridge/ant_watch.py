"""One systemd timer tick. Observe USB ownership only, never sensor traffic."""
import ctypes
import fcntl
import json
import os
from pathlib import Path
import re
import struct
import subprocess
import time

USB = Path('/sys/bus/usb/devices')
PROC = Path('/proc')
STATE = Path('/var/lib/dayside-ant-watch/state.json')
SERVICE = 'dayside-sensor-bridge.service'
PORT = re.compile(r'[0-9]+-[0-9]+(?:\.[0-9]+)*')
ANT = {'0fcf:1008', '0fcf:1009'}
COOLDOWN = 300


def decide(state, pid, nodes, handles, now):
    state = state.copy()
    pending = state.pop('pending', None)
    if not pid or not nodes or handles is None or nodes <= handles:
        return state, False
    key = [pid, sorted(nodes)]
    if not pending or pending['key'] != key:
        pending = {'key': key, 'since': now}
    if now - pending['since'] >= 10 and now - state.get('restart', -COOLDOWN) >= COOLDOWN:
        state['restart'] = now
        return state, True
    state['pending'] = pending
    return state, False


def bridge_pid():
    result = subprocess.run(['systemctl', 'show', SERVICE, '-p', 'ActiveState', '-p', 'MainPID'],
                            check=True, capture_output=True, text=True, timeout=3)
    fields = dict(line.split('=', 1) for line in result.stdout.splitlines())
    pid = int(fields['MainPID'])
    if fields['ActiveState'] != 'active' or pid <= 0:
        return None
    env = (PROC / str(pid) / 'environ').read_bytes()
    if not env.endswith(b'\0') or any(item.startswith(b'FITNESS_RECORDING_ANT_MODE=')
                                        for item in env.split(b'\0')):
        return None
    return pid


def devices():
    result = {}
    for path in USB.iterdir():
        if not PORT.fullmatch(path.name):
            continue
        identity = ':'.join((path / field).read_text().strip() for field in ('idVendor', 'idProduct'))
        if not re.fullmatch('[0-9a-f]{4}:[0-9a-f]{4}', identity):
            raise ValueError
        bus, number = (int((path / field).read_text()) for field in ('busnum', 'devnum'))
        if bus <= 0 or number <= 0:
            raise ValueError
        result[path.name] = (identity, f'/dev/bus/usb/{bus:03d}/{number:03d}')
    return result


def hub_read(node, recipient, request_code, value, index, length):
    # Linux USBDEVFS_CONTROL (_IOWR('U', 0, usbdevfs_ctrltransfer)).
    data = ctypes.create_string_buffer(length)
    request = struct.pack('@BBHHHIP', recipient, request_code, value, index,
                          length, 1000, ctypes.addressof(data))
    with open(node, 'r+b', buffering=0) as hub:
        if fcntl.ioctl(hub, 0xc0005500 | (len(request) << 16), bytearray(request)) != length:
            return None
    return data.raw


def hub_descriptor(node):
    # GET_DESCRIPTOR, class, hub recipient, USB 2 hub fixed header.
    return hub_read(node, 0xa0, 6, 0x2900, 0, 7)


def port_status(node, number):
    data = hub_read(node, 0xa3, 0, 0, number, 4)
    return int.from_bytes(data, 'little') if data else None


def peer_clear(directory, inventory):
    # A USB 3 socket may share power between two logical hub ports.
    peer = directory / 'peer'
    try:
        peer.lstat()
    except FileNotFoundError:
        return True
    target = peer.resolve(strict=True)
    hub, _, number = target.name.rpartition('-port')
    if not number.isdecimal() or not (PORT.fullmatch(hub) or re.fullmatch(r'usb[0-9]+', hub)):
        return False
    child = hub[3:] + '-' + number if hub.startswith('usb') else hub + '.' + number
    return child not in inventory and (target / 'state').read_text().strip() == 'not attached'


def hub_target(port, identity, inventory):
    parent, _, index = port.rpartition('.')
    if not parent or port in inventory or parent not in inventory:
        return None
    hub_id, node = inventory[parent]
    hub = USB / parent
    if hub_id != identity or (hub / 'bDeviceClass').read_text().strip() != '09':
        return None
    flag = hub / (parent + ':1.0') / (parent + '-port' + index) / 'disable'
    return flag, [node, hub.stat().st_ino, hub_id]


def independent(node, number):
    data = hub_descriptor(node)
    # wHubCharacteristics bits 1:0 must indicate individual switching.
    return (data is not None and len(data) == 7 and data[0] >= 9 and data[1] == 0x29
            and 1 <= number <= data[2] and data[3] & 3 == 1)


def candidate(port, identity, inventory):
    target = hub_target(port, identity, inventory)
    if not target:
        return None
    flag, instance = target
    number = int(port.rpartition('.')[2])
    if not independent(instance[0], number):
        return None
    if flag.read_text().strip() != '0' or not peer_clear(flag.parent, inventory):
        return None
    # Powered USB 2.0, disconnected or connected without enumeration.
    # Reject enabled, reset, suspend, overcurrent and pending changes.
    status = port_status(instance[0], number)
    if status not in (0x100, 0x101, 0x301, 0x501):
        return None
    return [instance, status]


def set_disabled(flag, disabled):
    flag.write_text('1' if disabled else '0')


def observe(known):
    pid = bridge_pid()
    if not pid:
        return None
    inventory = devices()
    receivers = {port: node for port, (identity, node) in inventory.items() if identity in ANT}
    handles = {os.readlink(fd) for fd in (PROC / str(pid) / 'fd').iterdir()}
    live = set(receivers.values()) & handles
    missing = {}
    for port, identity in known.items():
        try:
            key = candidate(port, identity, inventory)
        except OSError:
            key = None
        if key:
            missing[port] = key
    if bridge_pid() != pid:
        return None
    return pid, inventory, receivers, live, missing


def evaluate(state, sample, now):
    pid, inventory, receivers, live, missing = sample
    state, restart = decide(state, pid, set(receivers.values()), live, now)
    known = state.get('known', {}).copy()
    # Retain the expected location for reporting. After another device uses
    # that port, require a fresh ANT enumeration before allowing retries.
    for port in known.keys() & inventory.keys() - receivers.keys():
        known[port] = None
    for port in receivers:
        parent = port.rpartition('.')[0]
        known[port] = inventory[parent][0] if parent else None
    state['known'] = known
    state['degraded'] = any(receivers.get(port) not in live for port in known)
    holds = {}
    attempts = state.get('attempts', {}).copy()
    # Never cycle a vacant socket repeatedly, even after a bridge restart.
    tried_empty = set(state.get('tried_empty', [])) - receivers.keys()
    retry = None
    for port, key in missing.items():
        disconnected = key[1] == 0x100
        if disconnected and port in tried_empty:
            continue
        hold = state.get('holds', {}).get(port)
        if not hold or hold['key'] != [pid, key]:
            hold = {'key': [pid, key], 'since': now}
        if (not restart and retry is None and now - hold['since'] >= 30
                and now - attempts.get(port, -COOLDOWN) >= COOLDOWN):
            retry = port
            state['reenable'] = [port, key[0]]
            attempts[port] = now
            if disconnected:
                tried_empty.add(port)
        else:
            holds[port] = hold
    state.update(holds=holds, attempts=attempts, tried_empty=sorted(tried_empty))
    return state, restart, retry


def save(state):
    tmp = STATE.with_suffix('.tmp')
    tmp.write_text(json.dumps(state))
    tmp.replace(STATE)


def load():
    boot = (PROC / 'sys/kernel/random/boot_id').read_text().strip()
    if not boot:
        raise ValueError
    try:
        state = json.loads(STATE.read_text())
    except FileNotFoundError:
        state = {}
    known = state.get('known', {})
    if not isinstance(known, dict) or any(not PORT.fullmatch(port) for port in known):
        raise ValueError
    if state.get('boot') != boot:
        return {'boot': boot, 'known': known, 'tried_empty': state.get('tried_empty', []),
                **({'attach_at': state['attach_at']} if 'attach_at' in state else {})}
    return state


def restore_port(state, immediate=False):
    # Only resolve a learned port through fresh sysfs. Never load a saved path.
    port, expected = state['reenable']
    identity = state['known'][port]
    target = hub_target(port, identity, devices())
    if target and target[1] == expected:
        flag, instance = target
        disabled = flag.read_text().strip()
        if disabled not in ('0', '1'):
            raise ValueError
        if immediate or disabled == '1':
            if not independent(instance[0], int(port.rpartition('.')[2])):
                raise OSError
            set_disabled(flag, False)
            print('ANT port re-enabled')
    else:
        print('ANT port or hub changed, skipping re-enable')
    del state['reenable']
    save(state)


HEALTH = Path('/run/dayside-health/hardware')
SELECTION = Path(__file__).resolve().parents[1] / 'selection.json'


def publish(name, payload):
    tmp = HEALTH / (name + '.tmp')
    tmp.write_text(json.dumps(payload))
    tmp.chmod(0o600)
    tmp.replace(HEALTH / name)


def binding(role, slot, hubs, inventory):
    # Only a declared, unambiguous physical port and product can trigger
    # automatic attachment. Never infer authority from last-seen inventory.
    chain = hubs.get(slot.get('hub'))
    parents = [p for p in inventory if chain and (p == chain or p.endswith('-' + chain))]
    if len(parents) != 1 or role.get('kind') != 'ant-receiver':
        return None
    port = parents[0] + '.' + str(slot['port'])
    identity, node = inventory.get(port, (None, None))
    if identity not in ANT or identity != slot.get('usbId'):
        return None
    if slot.get('serial') and (USB / port / 'serial').read_text().strip() != slot['serial']:
        return None
    return node, identity


def coordinate(state, sample, hardware):
    from datetime import datetime, timezone
    now = time.time()
    pending = HEALTH / 'request.json'
    request = {}
    if pending.exists():
        try:
            request = json.loads(pending.read_text())
        finally:
            pending.unlink(missing_ok=True)
        if not 0 <= now - datetime.fromisoformat(request['at'].replace('Z', '+00:00')).timestamp() < 25:
            return False
    if not sample:
        return False
    pid, inventory, receivers, live, _ = sample
    hubs = {h['id']: h['chain'] for h in hardware.get('hubs', [])}
    timers = state.setdefault('attach_since', {})
    attempts = state.setdefault('attach_at', {})
    # A failed enumeration is not a candidate for a bridge restart. Report
    # the hub's actual power capability separately from the USB error.
    shared = []
    for hub in hardware.get('hubs', []):
        chain = hub['chain']
        for port, (_, node) in inventory.items():
            if port != chain and not port.endswith('-' + chain):
                continue
            try:
                if (USB / port / 'bDeviceClass').read_text().strip() != '09':
                    continue
                descriptor = hub_descriptor(node)
            except OSError:
                continue
            if descriptor and len(descriptor) == 7 and descriptor[1] == 0x29 and descriptor[3] & 3 == 0:
                shared.append(port)
    state['shared'] = shared
    state['observed'] = int(now // 20) * 20
    missing = set(receivers.values()) - live
    for key in list(timers):
        if key not in missing:
            del timers[key]
    for role in hardware.get('roles', []):
        policy = role.get('recovery', {})
        if 'attach' not in policy.get('actions', []):
            continue
        for slot in role['slots']:
            key = slot['id']
            if request and (request['slot'] != key or 'rescan' not in policy['actions']):
                continue
            target = binding(role, slot, hubs, inventory)
            if not target:
                continue
            node, identity = target
            if node not in missing or (request and request['node'] != node):
                continue
            if now - timers.setdefault(node, now) < 10 and not request:
                continue
            if now - attempts.get(key, 0) < policy['cooldownSeconds']:
                continue
            if observe({}) != sample:
                return False
            attempts[key] = now
            save(state)
            publish('attach.json', dict(time=int(now * 1000), node=node, usbId=identity))
            publish('result.json', dict(at=datetime.now(timezone.utc).isoformat(), slot=key,
                                        revision=request.get('revision'), state='requested', reason='attach'))
            return True
    return False


def tick(state):
    if 'reenable' in state:
        # Finish our own interrupted write even if the bridge has since stopped.
        restore_port(state)
        return True
    if SELECTION.exists():
        # Packaged stations use only build-authorized attachment. This path
        # never restarts a live peer or powers a hub, including shared ports.
        hardware = json.loads(SELECTION.read_text()).get('hardware') or {}
        before = json.dumps(state)
        sample = observe({})
        coordinate(state, sample, hardware)
        if json.dumps(state) != before:
            save(state)
        return True
    sample = observe(state.get('known', {}))
    if not sample:
        return False
    updated, restart, retry = evaluate(state, sample, time.monotonic())
    if (restart or retry) and observe(state.get('known', {})) != sample:
        return False
    if updated != state:
        save(updated)
    if updated['degraded'] != state.get('degraded', False):
        print('ANT redundancy degraded' if updated['degraded'] else 'ANT redundancy restored')
    if restart:
        print('ANT receiver missing live handle for 10s, requesting bridge try-restart')
        result = subprocess.run(['systemctl', 'try-restart', SERVICE], timeout=30)
        print('ANT try-restart exit', result.returncode)
    elif retry:
        inventory = devices()
        identity = updated['known'][retry]
        key = candidate(retry, identity, inventory)
        target = hub_target(retry, identity, inventory)
        if (key != sample[4][retry] or not target or target[1] != key[0]
                or bridge_pid() != sample[0]):
            del updated['reenable']
            save(updated)
            return True
        flag, _ = target
        print('ANT port powered without enumeration for 30s, retrying port')
        try:
            set_disabled(flag, True)
            time.sleep(0.2)
        finally:
            restore_port(updated, immediate=True)
    return True


def main():
    try:
        state = load()
        try:
            if tick(state):
                return
        except (OSError, ValueError, KeyError, subprocess.SubprocessError):
            print('ANT observation or action failed')
            # An action may already have recorded its cooldown.
            state = load()
        if 'pending' in state or state.get('holds'):
            state.pop('pending', None)
            state['holds'] = {}
            save(state)
    except (OSError, ValueError, KeyError, AttributeError, TypeError):
        print('ANT watch state unavailable')


if __name__ == '__main__':
    main()
