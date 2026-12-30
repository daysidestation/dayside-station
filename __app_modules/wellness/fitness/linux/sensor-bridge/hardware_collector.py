"""Observe Linux device state. No opens of device nodes or repair operations."""
from collections import Counter
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import pwd
import re
import select
import socket
import struct
import subprocess
import sys
import time

RUN = Path('/run/dayside-health/hardware')
STATE = Path('/var/lib/dayside-hardware/state.json')
USB = Path('/sys/bus/usb/devices')
PORT = re.compile(r'\d+-\d+(?:\.\d+)*')
ANT = 'ant-receiver'


def text(path):
    try:
        with path.open(errors='replace') as f:
            return f.read(4096).strip()
    except OSError:
        return ''


def load(path, limit=2_000_000):
    try:
        with path.open('rb') as f:
            data = f.read(limit + 1)
        value = json.loads(data) if len(data) <= limit else None
        return value if isinstance(value, dict) else {}
    except (OSError, ValueError, RecursionError):
        return {}


def publish(path, value):
    temp = path.with_suffix('.tmp')
    temp.write_text(json.dumps(value, separators=(',', ':'), allow_nan=False))
    temp.replace(path)


def iso(seconds):
    return datetime.fromtimestamp(seconds, timezone.utc).isoformat(timespec='milliseconds').replace('+00:00', 'Z')


def age(at, now):
    try:
        stamp = datetime.fromisoformat(at.replace('Z', '+00:00')).timestamp() if isinstance(at, str) else at / 1000
        if 0 <= now - stamp <= 31_536_000:
            return int((now - stamp) * 1000)
    except (ValueError, TypeError, OverflowError, AttributeError):
        pass
    return float('inf')


def command(args, user=None):
    options = {}
    if user:
        # Never connect root clients to a user-controlled session socket.
        options.update(user=user.pw_uid, group=user.pw_gid, extra_groups=[],
                       env={'XDG_RUNTIME_DIR': '/run/user/' + str(user.pw_uid),
                            'HOME': user.pw_dir, 'DISPLAY': ':0', 'LC_ALL': 'C'})
    try:
        result = subprocess.run(args, capture_output=True, timeout=1, **options)
        if not result.returncode:
            return result.stdout[:1_000_000].decode(errors='replace')
    except (OSError, subprocess.SubprocessError):
        pass
    return ''


def handles(unit):
    status = command(['/usr/bin/systemctl', 'show', unit, '-p', 'MainPID,ActiveState,Result'])
    props = dict(line.split('=', 1) for line in status.splitlines() if '=' in line)
    if props.get('ActiveState') == 'activating' and props.get('Result') not in (None, 'success'):
        return None, 'service_restarting'
    if props.get('ActiveState') != 'active':
        return None, ('service_failed' if props.get('ActiveState') == 'failed' else
                      'service_inactive' if props else 'service_unknown')
    pid = props.get('MainPID', '')
    if not pid.isdecimal() or pid == '0':
        return None, 'service_unknown'
    try:
        files = set()
        for fd in (Path('/proc') / pid / 'fd').iterdir():
            try:
                files.add(os.readlink(fd))
            except FileNotFoundError:
                continue
        return files, None
    except OSError:
        return None, 'ownership_unknown'


def port_errors(lines):
    """The last failure of each port, as {port: (error, when)}, from lines that
    start with the time. A port is cleared when it, or a hub above it, goes away."""
    errors = {}

    def clear(port):
        for key in [k for k in errors if k == port or k.startswith(port + '.')]:
            del errors[key]

    for line in lines.splitlines():
        stamp = re.match(r'(\d+(?:\.\d+)?) ', line)
        at = float(stamp[1]) if stamp else None
        # A port that cannot be enabled never gets as far as a device line.
        failed = re.search(r'\busb (usb\d+|\d+-[\d.]+)-port(\d+): (?:Cannot enable|unable to enumerate)', line)
        if failed:
            hub, number = failed.groups()
            port = hub[3:] + '-' + number if hub.startswith('usb') else hub + '.' + number
            errors[port] = (errors.get(port, ('usb_identification_failed',))[0], at)
            continue
        match = re.search(r'\busb (\d+-[\d.]+): (.*)', line)
        if not match:
            continue
        port, detail = match.groups()
        if 'device descriptor' in detail:
            errors[port] = ('usb_descriptor_timeout' if 'error -110' in detail else 'usb_identification_failed', at)
        elif 'disconnect' in detail or 'New USB device found' in detail:
            clear(port)
    return errors


def kernel_lines():
    # journalctl prints the newest line first when --grep meets -n. Ask for
    # that order by name, and put the lines back in the order they happened.
    lines = command(['/usr/bin/journalctl', '-k', '-b', '-n', '256', '--reverse',
                     '--no-pager', '-o', 'short-unix', '--grep=usb '])
    return '\n'.join(reversed(lines.splitlines()))


def usb_devices(errors):
    devices = {}
    for path in sorted(USB.glob('*')):
        root = re.fullmatch(r'usb(\d+)', path.name)
        if not root and not PORT.fullmatch(path.name):
            continue
        identity = text(path / 'idVendor') + ':' + text(path / 'idProduct')
        hub = root or text(path / 'bDeviceClass') == '09'
        physical = path.name
        parent = physical.rpartition('.')[0]
        if not root and not parent:
            bus = physical.split('-')[0]
            parent = 'usb' + bus
        model = text(path / 'product')
        serial = text(path / 'serial')
        # Never relay an opaque device string containing the private serial.
        if not re.fullmatch(r'[\w .()+-]{1,80}', model) or (serial and serial in model):
            model = ''
        kinds = {'usb'}
        if identity in ('0fcf:1008', '0fcf:1009'):
            kinds.add(ANT)
        if identity == '05ba:000a':
            kinds.add('fingerprint')
        try:
            instance = path.stat().st_ino
        except OSError:
            continue
        device = dict(id=physical, instance=instance, parent=parent or None, usbId=identity, serial=serial,
                      model=model or ('USB hub' if hub else 'USB device'), kinds=kinds,
                      kind='controller' if root else 'hub' if hub else 'usb',
                      location=physical, state='present', nodes={}, ports={})
        for field, source in (('portCount', 'maxchild'), ('speed', 'speed')):
            value = text(path / source)
            if hub and value.isdecimal():
                device[field] = int(value)
        bus, address = text(path / 'busnum'), text(path / 'devnum')
        if bus.isdecimal() and address.isdecimal():
            device['node'] = f'/dev/bus/usb/{int(bus):03d}/{int(address):03d}'
        drivers = {link.resolve().name for link in path.glob('*:*/driver')}
        if drivers:
            device['driver'] = ', '.join(sorted(drivers))[:60]
        for directory in path.glob('*:*/*-port*'):
            index = directory.name.rpartition('-port')[2]
            if not index.isdecimal():
                continue
            child = (root[1] + '-' if root else physical + '.') + index
            state = text(directory / 'state')
            peer = directory / 'peer'
            device['ports'][child] = dict(
                peer=peer.resolve().name if peer.is_symlink() else '',
                state='empty' if state == 'not attached' else 'unidentified' if state else 'unknown',
                error=errors.get(child, (None, None))[0], errorAt=errors.get(child, (None, None))[1])
        devices[physical] = device
    return devices


# Sysfs class entries may include several interfaces for one physical webcam.
# Keep the physical parent as the sole identity and group functions beneath it.
CLASSES = [
    ('video4linux', r'video\d+', 'video-input', '/dev/'),
    ('sound', r'pcmC\d+D\d+c', 'audio-input', '/dev/snd/'),
    ('sound', r'pcmC\d+D\d+p', 'audio-output', '/dev/snd/'),
    ('tty', r'tty(USB|ACM)\d+', 'serial', '/dev/'),
    ('input', r'event\d+', 'keypad', '/dev/input/'),
    ('input', r'js\d+', 'gamepad', '/dev/input/'),
    ('bluetooth', r'hci\d+', 'bluetooth', ''),
    ('net', r'.+', 'network', ''),
    ('block', r'.+', 'storage', '/dev/'),
    ('drm', r'card\d+-.+', 'display-output', ''),
]


def display_identity(data):
    """What an EDID says the display is: ('MAKER-product', serial). The serial is
    '' when there is none, and the name is None when there is no usable EDID.
    Only the numeric serial counts: a Mac cannot read the text one, and every
    station has to give a display the same key."""
    if len(data) < 128 or data[:8] != b'\x00\xff\xff\xff\xff\xff\xff\x00' or sum(data[:128]) % 256:
        return None, ''
    packed = int.from_bytes(data[8:10], 'big')
    letters = [packed >> shift & 31 for shift in (10, 5, 0)]
    if not all(1 <= n <= 26 for n in letters):
        return None, ''
    name = ''.join(chr(64 + n) for n in letters) + f"-{int.from_bytes(data[10:12], 'little'):04x}"
    serial = int.from_bytes(data[12:16], 'little')
    # Makers who do not number their displays put one of these in every one.
    return name, '' if serial in (0, 0xffffffff, 0x01010101) else str(serial)


def edid(path):
    try:
        with (path / 'edid').open('rb') as handle:
            return handle.read(128)
    except OSError:
        return b''


def interfaces(devices):
    for group, pattern, kind, prefix in CLASSES:
        for path in sorted((Path('/sys/class') / group).glob('*')):
            if not re.fullmatch(pattern, path.name) or '/virtual/' in str(path.resolve()):
                continue
            if group == 'block' and (path / 'partition').exists():
                continue
            parent = next((p.name for p in path.resolve().parents if p.name in devices and PORT.fullmatch(p.name)), None)
            if group == 'video4linux':
                # Existing udev findings only. Never run v4l probes on a live camera.
                caps = text(Path('/run/udev/data') / ('c' + text(path / 'dev')))
                if 'E:ID_V4L_CAPABILITIES=' in caps and ':capture:' not in caps:
                    continue
            if group == 'input' and not parent:
                continue
            key = parent or group + '-' + path.name
            if not re.fullmatch('[a-zA-Z0-9_.:-]{1,100}', key):
                continue
            connector = path.name.split('-', 1)[1] if group == 'drm' else None
            model = connector or kind.replace('-', ' ').capitalize()
            device = devices.setdefault(key, dict(id=key, parent=None, kind=kind, kinds=set(),
                                                  model=model, location='', state='present', nodes={}, ports={}))
            device['kinds'].add(kind)
            device['nodes'].setdefault(kind, []).append(prefix + path.name)
            if group == 'drm':
                device.update(connector=connector, state=text(path / 'status') or 'unknown',
                              enabled=text(path / 'enabled'))
                device['displayId'], device['serial'] = display_identity(edid(path))
            if group == 'net':
                device['link'] = text(path / 'operstate')


def modes(user):
    current = {}
    for ipc in sorted((Path('/run/user') / str(user.pw_uid)).glob('sway-ipc.*.sock'))[-2:]:
        try:
            outputs = json.loads(command(['/usr/bin/swaymsg', '-s', str(ipc), '-t', 'get_outputs', '-r'], user))
            for output in outputs:
                if output['active'] is True:
                    mode = output['current_mode']
                    width, height = int(mode['width']), int(mode['height'])
                    refresh = int(mode['refresh']) / 1000
                    current[output['name']] = f'{width}x{height} {refresh:g} Hz'
            if current:
                return current
        except (ValueError, KeyError, TypeError, OverflowError, RecursionError):
            continue
    connector = None
    for line in command(['/usr/bin/xrandr', '--current'], user).splitlines():
        match = re.match(r'([\w-]+) connected ', line)
        if line and not line[0].isspace():
            connector = match[1] if match else None
        mode = re.match(r'\s+(\d+x\d+)\s+.*?([\d.]+)\*', line)
        if connector and mode:
            current[connector] = mode[1] + ' ' + mode[2] + ' Hz'
    return current


def audio_routes(user):
    routes = {}
    for kind, name in [('audio-input', 'source'), ('audio-output', 'sink')]:
        default = command(['/usr/bin/pactl', 'get-default-' + name], user).strip()
        if not default:
            continue
        try:
            listing = json.loads(command(['/usr/bin/pactl', '-f', 'json', 'list', name + 's'], user))
            for route in listing:
                if not isinstance(route, dict) or not isinstance(route.get('properties'), dict):
                    continue
                props = route['properties']
                card = props.get('alsa.card', props.get('api.alsa.pcm.card'))
                index = props.get('alsa.device', props.get('api.alsa.pcm.device'))
                if not str(card).isdecimal() or not str(index).isdecimal():
                    continue
                key = f'/dev/snd/pcmC{card}D{index}' + ('c' if kind == 'audio-input' else 'p')
                if route.get('name') == default and type(route.get('mute')) is bool:
                    routes[key] = 'muted' if route['mute'] else 'selected'
                else:
                    routes.setdefault(key, 'wrong_route')
        except (ValueError, KeyError, TypeError, OverflowError, RecursionError):
            continue
    return routes


def socket_for(slot, hubs, devices):
    hub = hubs.get(slot.get('hub'))
    if not hub:
        return None, '', None
    chain = hub['chain']
    location = f"{hub.get('label') or chain} · port {slot['port']}"
    parents = [key for key in devices if PORT.fullmatch(key) and (key == chain or key.endswith('-' + chain))]
    if len(parents) != 1:
        return None, location, 'ambiguous_hub' if parents else 'hub_unavailable'
    if devices[parents[0]]['kind'] != 'hub':
        return None, location, 'hub_replaced'
    return parents[0] + '.' + str(slot['port']), location, None


def place(port, hubs, fallback):
    parent, _, number = port.rpartition('.')
    for hub in hubs.values():
        if parent and (parent == hub['chain'] or parent.endswith('-' + hub['chain'])):
            return f"{hub.get('label') or hub['chain']} · port {number}"
    return fallback


def match(slot, kind, hubs, devices, claimed, alone=True, since=0):
    """Return device, location, presence and reason. A device known by its serial
    or product is accepted in any port. The declared port only tells apart twins,
    and finds a device that is described by nothing else."""
    port, location, issue = socket_for(slot, hubs, devices)
    serial = slot.get('serial')
    candidates = [d for d in devices.values() if d['kind'] not in ('hub', 'controller')
                  and (not serial or d.get('serial') == serial)
                  and (not slot.get('usbId') or d.get('usbId') == slot['usbId'])
                  and (not slot.get('connector') or d.get('connector') == slot['connector'])]
    duplicate = serial and len(candidates) > 1
    known = bool(serial or (slot.get('usbId') and alone)) and len(candidates) < 2
    if not known:
        if issue:
            return None, location, 'unknown', issue
        if port:
            candidates = [d for d in candidates if d['id'] == port]
    compatible = [d for d in candidates if kind in d['kinds']]
    if not compatible and len(candidates) == 1 and (serial or slot.get('usbId')):
        return candidates[0], place(candidates[0]['id'], hubs, location), 'present', 'interface_missing'
    if not known and not compatible and port in devices:
        return None, location, 'missing', 'unexpected_occupant'
    available = [d for d in compatible if (kind, d['id']) not in claimed]
    if kind == 'display-output' and not slot.get('connector'):
        available = [d for d in available if d['state'] == 'connected']
    if len(available) > 1:
        return None, location, 'unknown', 'duplicate_serial' if duplicate else 'ambiguous_match'
    if not available:
        if compatible and kind != 'display-output':
            return None, location, 'unknown', 'already_assigned'
        if port and not serial and not slot.get('usbId'):
            wrong = failing(port, location, devices, since)
            if wrong:
                return wrong
        if not devices:
            return None, location, 'unknown', 'controller_unavailable'
        return None, location, 'missing', 'disconnected'
    device = available[0]
    claimed.add((kind, device['id']))
    return device, place(device['id'], hubs, device['location']), 'present', 'duplicate_serial' if duplicate else None


def trouble(port, since):
    """What is wrong at a port with no working device, or None. An error older
    than `since` was there while everything still worked."""
    if port.get('state') == 'unidentified':
        return port.get('error') or 'unidentified'
    return port.get('error') if (port.get('errorAt') or 0) >= since else None


def good_since(row):
    return datetime.fromisoformat(row['lastGoodAt'].replace('Z', '+00:00')).timestamp() if row.get('lastGoodAt') else 0


def bind(hardware, devices, previous):
    """Find the device behind every slot of the build file. Returns {slot id:
    (device, location, presence, reason, port, sure)}. `sure` is whether the
    device is known to be the one the slot is named after."""
    hubs = {h['id']: h for h in hardware.get('hubs', [])}
    old = {s['id']: s for s in previous.get('slots', [])}
    expected = [(role['kind'], s) for role in hardware.get('roles', []) for s in role['slots']]
    claimed, found = set(), {}
    # Reserve verified identities before matching less specific selectors.
    for kind, slot in sorted((pair for pair in expected if pair[0] != ANT), key=lambda pair: (
            not pair[1].get('serial'), not pair[1].get('hub'), not pair[1].get('usbId'))):
        alone = sum(k == kind and s.get('usbId') == slot.get('usbId') for k, s in expected) == 1
        result = match(slot, kind, hubs, devices, claimed, alone, good_since(old.get(slot['id'], {})))
        found[slot['id']] = (*result, socket_for(slot, hubs, devices)[0], True)
    found.update(receivers([s for kind, s in expected if kind == ANT], hubs, devices, old))
    return found


def receivers(expected, hubs, devices, old):
    """Give every ANT+ slot a stick, wherever the sticks are plugged in. The
    rules only decide which slot a stick fills first, and whose name it gets."""
    slots = [(slot, *socket_for(slot, hubs, devices)[:2]) for slot in expected]
    free = sorted((d for d in devices.values() if ANT in d['kinds'] and d['kind'] not in ('hub', 'controller')),
                  key=lambda d: d['id'])
    keys = {name: identity['key'].partition('@')[0] for name, identity in identify(devices).items()}
    learned = {s['id']: (old.get(s['id'], {}).get('lastKey') or '').partition('@')[0] for s in expected}
    connected, owners = Counter(keys.values()), Counter(learned.values())
    found = {}

    def serial(slot, device):
        return bool(slot.get('serial')) and device.get('serial') == slot['serial']

    def model(slot, device):
        return bool(slot.get('usbId')) and device.get('usbId') == slot['usbId']

    def hashed(key):
        return key.count(':') == 3

    def same(slot, device):
        # Only a serial that no other stick shares says which stick this is.
        key = learned[slot['id']]
        return hashed(key) and keys.get(device['id']) == key and connected[key] == owners[key] == 1

    def stranger(slot, device):
        key, now = learned[slot['id']], keys.get(device['id'], '')
        return hashed(key) and hashed(now) and key != now

    def there(slot, device):
        return old.get(slot['id'], {}).get('lastPortId') == device['id']

    # Best evidence first. The last rule takes any stick that is left.
    rules = [('serial', lambda s, d, port: serial(s, d) and d['id'] == port),
             ('serial', lambda s, d, port: serial(s, d)),
             ('serial', lambda s, d, port: same(s, d)),
             ('place', lambda s, d, port: model(s, d) and d['id'] == port),
             ('place', lambda s, d, port: model(s, d) and there(s, d)),
             ('model', lambda s, d, port: model(s, d)),
             ('port', lambda s, d, port: d['id'] == port),
             ('any', lambda s, d, port: True)]
    for evidence, rule in rules:
        # With twins about, the model alone does not say which one this is.
        open_slots = [row for row in slots if row[0]['id'] not in found]
        alike = {row[0]['id']: sum(model(row[0], d) for d in free) > 1
                 or sum(s.get('usbId') == row[0].get('usbId') for s in expected) > 1 for row in open_slots}
        for slot, port, _ in open_slots:
            device = next((d for d in free if rule(slot, d, port)), None)
            if not device:
                continue
            free.remove(device)
            wrong = any(slot.get(k) and device.get(k) != slot[k] for k in ('usbId', 'serial'))
            sure = evidence == 'serial' or not (wrong or stranger(slot, device)
                                                or evidence == 'model' and alike[slot['id']])
            found[slot['id']] = (device, place(device['id'], hubs, device['location']), 'present', None, device['id'], sure)

    known = any(d.get('usbId') for d in devices.values())
    for slot, port, location in slots:
        if slot['id'] in found:
            continue
        before = old.get(slot['id'], {})
        result = (None, location, 'missing', 'disconnected') if known else (None, location, 'unknown', 'controller_unavailable')
        # A failing port says nothing about which stick is in it. Only a slot
        # that is described by nothing but its port can be blamed for it.
        if known and port and not slot.get('usbId') and not slot.get('serial'):
            result = failing(port, location, devices, good_since(before)) or result
        found[slot['id']] = (*result, before.get('lastPortId') or port, True)
    return found


def failing(port, location, devices, since):
    status = devices.get(port.rpartition('.')[0], {}).get('ports', {}).get(port, {})
    wrong = None if port in devices else trouble(status, since)
    return wrong and (None, location, 'unidentified', 'usb_identification_failed' if wrong == 'unidentified' else wrong)


def same_hub(device, devices):
    """A USB 3 hub appears twice, once per speed. For the fast half, the id of the other."""
    twin = next((p['peer'].rpartition('-port')[0] for p in device['ports'].values() if p.get('peer')), None)
    return twin if device.get('speed', 0) >= 5000 and twin in devices else None


def key_basis(key):
    """How well a key identifies: by a serial, only by model, or only by where it is."""
    if '@' in key or not re.match('usb:|display:[A-Z]{3}-[0-9a-f]{4}(:|$)', key):
        return 'place'
    return 'id' if re.search(':[0-9a-f]{12}$', key) else 'model'


def identify(devices):
    """A name for each device that stays the same wherever it is plugged in. A
    serial only ever leaves as a short hash. Returns {device id: {key, keyShared, keyBasis}}."""
    keys, halves = {}, {}
    for device in devices.values():
        name = None
        if device.get('connector'):
            name = device.get('displayId') and 'display:' + device['displayId']
            if not name:
                keys[device['id']] = 'display:' + device['connector']
        elif device['kind'] != 'controller' and re.fullmatch('[0-9a-f]{4}:[0-9a-f]{4}', device.get('usbId') or ''):
            twin = device['kind'] == 'hub' and same_hub(device, devices)
            if twin and devices[twin]['kind'] == 'hub':
                halves[device['id']] = twin
                continue
            name = 'usb:' + device['usbId']
        if name:
            serial = device.get('serial')
            keys[device['id']] = name + (':' + hashlib.sha256(serial.encode()).hexdigest()[:12] if serial else '')
    seen = Counter(keys.values())
    found = {}
    for name, key in keys.items():
        shared = seen[key] > 1
        key += '@' + name.removeprefix('drm-') if shared else ''
        found[name] = dict(key=key, keyBasis=key_basis(key), **(dict(keyShared=True) if shared else {}))
    # The fast half of a hub is the same thing, so it has the same key.
    return found | {half: found[twin] for half, twin in halves.items() if twin in found}


# Nothing could be learned, which is different from learning nothing is wrong.
UNSURE = {'service_unknown', 'ownership_unknown', 'node_unknown', 'scanner_status_unknown', 'mode_unknown', 'route_unknown'}


def condition(row, good):
    """What a person needs to know. A camera nobody is using, or an adapter that
    has not been asked anything, is ok: there is nothing to report."""
    if row['presence'] == 'unknown':
        return 'unknown'
    if row['presence'] == 'unidentified':
        return 'unidentified'
    if row['presence'] == 'missing':
        return 'missing'
    if good is False or row['reason'] == 'service_restarting':
        return 'fault'
    return 'unknown' if good is None and row['reason'] in UNSURE else 'ok'


def signal(value):
    return value if type(value) in (int, float) and -130 <= value < 0 else None


def receiver(row, device, observation, history, now):
    node = device.get('node')
    files, issue = observation['bridge']
    if issue or not node:
        row['reason'] = issue or 'node_unknown'
        return False if issue in ('service_inactive', 'service_failed') else None
    if node not in files:
        row.update(binding='closed', reason='deleted_handle' if node + ' (deleted)' in files else 'not_open')
        return False
    row['binding'] = 'open'
    feed = observation['ant']
    receivers = feed.get('receivers')
    if age(feed.get('at'), now) >= 30000 or not isinstance(receivers, list):
        row['reason'] = 'scanner_status_unknown'
        return None
    records = [r for r in receivers[:128] if isinstance(r, dict) and r.get('node') == node]
    if len(records) != 1 or type(records[0].get('scanning')) is not bool:
        row['reason'] = 'scanner_status_unknown'
        return None
    record = records[0]
    if not record['scanning']:
        row.update(function='failed', reason='scan_failed')
        return False
    row['function'] = 'scanning'
    elapsed = age(record.get('lastPacketAt'), now)
    if elapsed != float('inf'):
        row['lastPacketAgeMs'] = elapsed
        if elapsed < 30000 and signal(record.get('rssiDbm')) is not None:
            row['rssiDbm'] = record['rssiDbm']
    buckets = record.get('history')
    for bucket in buckets[-1440:] if isinstance(buckets, list) else []:
        if not isinstance(bucket, dict) or age(bucket.get('at'), now) >= 86_400_000:
            continue
        counts = {key: bucket.get(key) for key in ('packets', 'gaps', 'maxGapMs')}
        counts.update({key: bucket[key] for key in ('invalid', 'frozen', 'accepted') if key in bucket})
        if any(type(n) is not int or not 0 <= n <= 2**32 for n in counts.values()):
            continue
        minute = int((now - age(bucket['at'], now) / 1000) // 60)
        history[row['id'], minute] = dict(slot=row['id'], at=iso(minute * 60),
                                          rssiDbm=signal(bucket.get('rssiDbm')), **counts)
    return True


def functional(row, kind, device, observation, history, now):
    nodes = device['nodes'].get(kind, [])
    if kind == ANT:
        return receiver(row, device, observation, history, now)
    if kind in ('serial', 'keypad'):
        files, issue = observation['bridge' if kind == 'serial' else 'keypad']
        if issue:
            row['reason'] = issue
            return False if issue in ('service_inactive', 'service_failed') else None
        if kind == 'serial':
            feed = observation['ant']
            mapped = feed.get('serialDevice') if age(feed.get('at'), now) < 30000 else None
            if isinstance(mapped, str) and re.fullmatch(r'/dev/tty(?:USB|ACM)\d+', mapped) and mapped not in nodes:
                row.update(binding='unselected', reason='wrong_route')
                return False
            # The TV command writer opens the port only while sending.
            row['binding'] = 'open' if files.intersection(nodes) else 'closed'
            row['reason'] = 'reply_unknown'
            if mapped in nodes and age(feed.get('lastReplyAt'), now) < 30000:
                row.update(function='responding', reason=None)
                return True
            return None
        if not files.intersection(nodes):
            row.update(binding='closed', reason='not_open')
            return False
        row.update(binding='open', function='bound')
        return True
    elif kind == 'display-output':
        if device['state'] == 'disconnected':
            row.update(presence='missing', reason='disconnected')
            return False
        if device['enabled'] == 'disabled':
            row.update(binding='disabled', reason='output_disabled')
            return False
        connector = device['connector']
        mode = observation['modes'].get(connector) or observation['modes'].get(connector.replace('HDMI-A-', 'HDMI-'))
        if mode and device['state'] == 'connected':
            if observation.get('tv') == 'failed':
                row.update(binding='active', function=mode, reason='tv_link_failed')
                return False
            row.update(binding='active', function=mode)
            return True
        row['reason'] = 'mode_unknown'
    elif kind in ('audio-input', 'audio-output'):
        routes = [observation['audio'].get(n) for n in nodes]
        if 'selected' in routes:
            row.update(binding='selected', function='unmuted')
            return True
        if 'muted' in routes or routes and all(r == 'wrong_route' for r in routes):
            row.update(binding='selected' if 'muted' in routes else 'unselected',
                       reason='muted' if 'muted' in routes else 'wrong_route')
            return False
        row['reason'] = 'route_unknown'
    elif kind == 'network':
        if device['link'] in ('up', 'down'):
            row['function'] = device['link']
            return device['link'] == 'up'
    elif kind == 'video-input':
        row['reason'] = 'frame_status_unknown'
        media = observation.get('media', {})
        if age(media.get('at'), now) < 30000 and media.get('node') in nodes:
            if media.get('permission') is False:
                row.update(binding='denied', reason='permission_denied')
                return False
            if media.get('active') is False:
                row.update(binding='selected', function='idle', reason=None)
                return None
            if media.get('active') is True and media.get('lastFrameAt'):
                elapsed = age(media['lastFrameAt'], now)
                if elapsed == float('inf'):
                    return None
                row.update(binding='open', function='streaming' if elapsed < 5000 else 'stalled',
                           reason=None if elapsed < 5000 else 'frame_stalled')
                return elapsed < 5000
    else:
        row['reason'] = 'test_unsupported'
    return None


def topology(devices, hubs, keys, since):
    """Every device, hub and port. An error on an empty port counts from `since`,
    the last time a device that is now missing still worked."""
    result = []
    ports = []
    for key, device in devices.items():
        label = None if device['model'] == 'USB device' else device['model']
        extra = dict(keys.get(key, {}))
        number = re.split('[.-]', key)[-1]
        if PORT.fullmatch(key):
            extra['port'] = int(number)
        if device.get('portCount'):
            extra['ports'] = device['portCount']
        if device.get('driver'):
            extra['driver'] = device['driver']
        twin = same_hub(device, devices)
        if twin:
            extra['sameHubAs'] = twin
        if device['kind'] == 'hub':
            for h in hubs.values():
                if key == h['chain'] or (key.endswith('-' + h['chain']) and
                        sum(k.endswith('-' + h['chain']) for k in devices if PORT.fullmatch(k)) == 1):
                    label = h.get('label') or label
        result.append(dict(id=key, kind=device['kind'], parent=device['parent'], label=label and label[:160],
                           location=device['location'], state=device['state'], **extra))
        for child, port in device['ports'].items():
            wrong = None if child in devices else trouble(port, since)
            state = 'occupied' if child in devices else wrong or port['state']
            location = child + (' · peer ' + port['peer'] if port['peer'] else '')
            ports.append(dict(id='port-' + child, parent=key, kind='port',
                              label='Port ' + re.split('[.-]', child)[-1], state=state, location=location,
                              port=int(re.split('[.-]', child)[-1]), **(dict(condition='unidentified') if wrong else {})))
    return (result + ports)[:512]


def reconcile(hardware, observation, previous, now):
    devices = observation['devices']
    hubs = {h['id']: h for h in hardware.get('hubs', [])}
    roles, slots = [], []
    old = {s['id']: s for s in previous.get('slots', [])}
    events = list(previous.get('events', []))
    history = {(h['slot'], int(datetime.fromisoformat(h['at'].replace('Z', '+00:00')).timestamp() // 60)): h
               for h in previous.get('history', []) if age(h['at'], now) < 86_400_000}
    bindings = bind(hardware, devices, previous)
    keys = identify(devices)
    for role in hardware.get('roles', []):
        usable = unknown = 0
        kind = role['kind']
        for slot in role['slots']:
            key = slot['id']
            before = old.get(key, {})
            device, location, presence, reason, port, sure = bindings[key]
            # A spare stick does the job, but never under another stick's name.
            spare = device and not sure
            if reason == 'disconnected':
                location = before.get('lastLocation') or location
            row = dict(id=key, role=role['id'], label='ANT+ receiver' if spare else slot.get('label') or key,
                       model=device['model'] if device else None, location=location,
                       presence=presence, binding='unknown', function='unknown',
                       reason=reason, actions=['check'])
            good = None if presence == 'unknown' else False
            if device and reason != 'interface_missing':
                good = functional(row, kind, device, observation, history, now)
            if (kind == ANT and not reason and row['reason'] in ('not_open', 'deleted_handle')
                    and 'rescan' in role.get('recovery', {}).get('actions', [])):
                row['actions'].append('recover')
            row['condition'] = condition(row, good)
            # A missing device keeps its own key, never that of a spare that stood in.
            # An empty connector is no device either.
            here = device and row['presence'] == 'present'
            identity = keys.get(device['id'], {}) if here else {}
            own = before.get('lastKey') if spare or not here else identity.get('key')
            if here and kind == 'display-output' and key_basis(own or '') == 'place':
                # A display can stop saying what it is a moment before it goes.
                own = before.get('lastKey') or own
            row.update(identity if here else dict(key=own, keyBasis=key_basis(own)) if own else {})
            if own:
                row['lastKey'] = own
            usable += good is True
            unknown += good is None
            row['lastGoodAt'] = iso(now) if good and not spare else before.get('lastGoodAt')
            row['lastLocation'] = location if device and not spare else before.get('lastLocation')
            if device and row['presence'] == 'present':
                row['portId'] = device['id']
            last = row.get('portId') if not spare else None
            if last or before.get('lastPortId'):
                row['lastPortId'] = last or before['lastPortId']
            changed = any(row[field] != before.get(field) for field in ('presence', 'binding', 'function', 'reason'))
            row['lastChangedAt'] = iso(now) if changed else before['lastChangedAt']
            if changed and before:
                events.append(dict(slot=key, at=iso(now), reason=row['reason'] or row['function'],
                                   outcome='verified' if good else 'unknown' if good is None else 'failed'))
            if kind == ANT:
                if port and port.rpartition('.')[0] in observation.get('shared', []) and not device:
                    row['power'] = 'shared_power'
                attempted = observation.get('attach_at', {}).get(device.get('node')) if device else None
                if attempted and 'recover' in row['actions']:
                    eligible = attempted + role['recovery']['cooldownSeconds']
                    if eligible > now:
                        row['actions'].remove('recover')
                        row['nextRetryAt'] = iso(eligible)
                retry = observation.get('attempts', {}).get(port)
                if retry and not any(e['slot'] == key and e['at'] == retry for e in events):
                    events.append(dict(slot=key, at=retry, reason='port_retry', outcome='requested'))
            slots.append(row)
        count = role['required']
        minimum = role.get('minimumUsable', count)
        state = ('ready' if usable >= count else 'unavailable' if usable + unknown < minimum
                 else 'unknown' if unknown and usable < minimum else 'degraded')
        roles.append(dict(id=role['id'], kind=kind, label=role.get('label') or kind.replace('-', ' ').capitalize(),
                          expected=count, usable=min(usable, count), state=state))
    valid = {s['id'] for s in slots}
    action = observation.get('result', {})
    # The watcher names the sticks it handed over, not the slots they fill.
    nodes = action.get('nodes') if isinstance(action.get('nodes'), list) else []
    named = [key for key, found in bindings.items() if found[0] and found[0].get('node') in nodes]
    for action in [dict(action, slot=key) for key in named] or [action]:
        if not (isinstance(action.get('slot'), str) and action['slot'] in valid and age(action.get('at'), now) < 86400000
            and isinstance(action['at'], str)
            and all(isinstance(action.get(field), str) and re.fullmatch('[a-z0-9_-]{1,80}', action[field])
                    for field in ('state', 'reason'))):
            continue
        event = dict(slot=action['slot'], at=action['at'], reason=action['reason'], outcome=action['state'])
        if event not in events:
            events.append(event)
    since = min((good_since(s) for s in slots if s['presence'] in ('missing', 'unidentified')), default=float('inf'))
    return dict(roles=roles, slots=slots, topology=topology(devices, hubs, keys, since),
                history=sorted((h for h in history.values() if h['slot'] in valid), key=lambda h: h['at'])[-8192:],
                events=sorted((e for e in events if e['slot'] in valid), key=lambda e: e['at'])[-256:])


def attempts(boot, now):
    watch = load(Path('/var/lib/dayside-ant-watch/state.json'))
    if watch.get('boot') != boot:
        return {}
    start = now - time.monotonic()
    return {port: iso(round(start + stamp)) for port, stamp in watch.get('attempts', {}).items()
            if type(stamp) in (int, float) and now - 86400 < start + stamp <= now}


def collect(user, boot):
    devices = usb_devices(port_errors(kernel_lines()))
    interfaces(devices)
    tv = load(RUN.parent / 'tv-link.json', 4096)
    tv_health = tv.get('health')
    tv_state = (tv_health.get('state') if age(tv.get('checked_at'), time.time()) < 30000
                and isinstance(tv_health, dict) and sum('display-output' in d['kinds']
                and d['state'] == 'connected' for d in devices.values()) == 1 else None)
    watch = load(Path('/var/lib/dayside-ant-watch/state.json'))
    fresh = watch.get('boot') == boot and 0 <= time.time() - watch.get('observed', 0) < 40
    return dict(shared=watch.get('shared', []) if fresh else [], attach_at=watch.get('attach_at', {}),
                devices=devices, modes=modes(user), audio=audio_routes(user),
                media=load(RUN / 'media.json', 4096), tv=tv_state,
                result=load(RUN / 'result.json', 4096),
                bridge=handles('dayside-sensor-bridge.service'), keypad=handles('dayside-keypad.service'),
                ant=load(RUN / 'ant.json'), attempts=attempts(boot, time.time()))



def listen(user):
    # Only the device account's group may connect. Authenticate the exact
    # process UID on every accepted connection before looking at any payload.
    path = RUN / 'recover.sock'
    path.unlink(missing_ok=True)
    server = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    server.bind(str(path))
    os.chown(path, 0, user.pw_gid)
    os.chmod(path, 0o660)
    server.listen(4)
    server.setblocking(False)
    return server


def idle_sticks(observation):
    files, _ = observation['bridge']
    if files is None:
        return set()
    return {d['node'] for d in observation['devices'].values()
            if ANT in d['kinds'] and d.get('node') and d['node'] not in files}


def untried(observation):
    return idle_sticks(observation) - set(observation.get('attach_at', {}))


def wake_watcher():
    # The watcher decides and acts. It also runs every ten seconds by itself.
    try:
        subprocess.run(['/usr/bin/systemctl', 'start', '--no-block', 'dayside-ant-watch.service'],
                       check=True, capture_output=True, timeout=2, text=True)
    except (OSError, subprocess.SubprocessError) as error:
        print('Receiver check not started:', (getattr(error, 'stderr', None) or str(error)).strip()[:200], file=sys.stderr, flush=True)


def handoff(request, hardware, current, observed, now):
    def refused(reason):
        return dict(state='deferred', reason=reason)

    if request == {'check': True}:
        # Names no device. The watcher already attaches any idle ANT+ stick.
        # This only lets it try one that failed again without the long wait.
        publish(RUN / 'check.json', dict(at=now))
        wake_watcher()
        return dict(state='pending')
    if (not isinstance(request, dict) or set(request) != {'revision', 'slot'}
            or not isinstance(request['slot'], str)):
        return refused('invalid_request')
    if request['revision'] != current['revision'] or age(current['at'], now) >= 30000:
        return refused('stale_revision')
    slot = next((s for s in current['slots'] if s['id'] == request['slot']), None)
    if not slot or 'recover' not in slot['actions']:
        return refused('not_permitted')
    role = next(r for r in hardware['roles'] if r['id'] == slot['role'])
    if role['kind'] != ANT or 'rescan' not in role.get('recovery', {}).get('actions', []):
        return refused('not_permitted')
    original = bind(hardware, observed['devices'], current)[slot['id']][0]
    device = bind(hardware, usb_devices({}), current)[slot['id']][0]
    if (not original or not device or not device.get('node')
            or any(original.get(k) != device.get(k) for k in ('id', 'node', 'usbId', 'serial', 'instance'))):
        return refused('device_changed')
    files, issue = handles('dayside-sensor-bridge.service')
    if issue or device['node'] in files:
        return refused(issue or 'already_open')
    pending = RUN / 'request.json'
    if pending.exists():
        return refused('busy')
    cooldown = STATE.with_name('requests.json')
    last = load(cooldown)
    if now - last.get(device['node'], 0) < role['recovery']['cooldownSeconds']:
        return refused('cooldown')
    last = {k: at for k, at in last.items() if now - at < 86400}
    last[device['node']] = now
    publish(cooldown, last)
    # Publish the handoff only after recording the cooldown, even on a crash.
    temp = pending.with_suffix('.tmp')
    temp.unlink(missing_ok=True)
    with os.fdopen(os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), 'w') as handle:
        json.dump(dict(slot=slot['id'], revision=current['revision'], at=iso(now), node=device['node']), handle)
    temp.replace(pending)
    return dict(state='pending')


def serve(server, user, hardware, current, observed):
    try:
        client, _ = server.accept()
        with client:
            _, uid, _ = struct.unpack('3i', client.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, 12))
            if uid != user.pw_uid:
                return
            client.settimeout(.5)
            deadline = time.monotonic() + .5
            data = client.recv(512)
            while data and len(data) < 512 and b'\n' not in data:
                client.settimeout(max(0, deadline - time.monotonic()))
                chunk = client.recv(512 - len(data))
                if not chunk:
                    break
                data += chunk
            if not data.endswith(b'\n') or len(data) >= 512:
                return
            result = handoff(json.loads(data), hardware, current, observed, time.time())
            client.sendall((json.dumps(result) + '\n').encode())
    except (OSError, ValueError, RecursionError):
        # A disconnected client must not interrupt the collector.
        return


def main():
    import pyudev
    user = pwd.getpwnam(sys.argv[1])
    release = Path(__file__).resolve().parents[1]
    with (release / 'selection.json').open() as f:
        hardware = json.load(f).get('hardware') or {}
    boot = text(Path('/proc/sys/kernel/random/boot_id'))
    previous = load(STATE)
    checkpoint = 0
    monitor = pyudev.Monitor.from_netlink(pyudev.Context())
    monitor.start()
    server = listen(user)
    hurry = 0
    woken = set()
    while True:
        start = time.monotonic()
        observation = collect(user, boot)
        now = time.time()
        current = reconcile(hardware, observation, previous, now)
        # Persist only bounded observations. Never save selectors or raw owner data.
        persisted = {k: current[k] for k in ('slots', 'history', 'events')}
        # Healthy lastGoodAt advances every tick. Checkpoint it once a minute
        # while recording transitions immediately to avoid continuous flash I/O.
        if (current['events'] != previous.get('events')
                or now >= checkpoint or len(current['slots']) != len(previous.get('slots', []))):
            checkpoint = now + 60
            publish(STATE, persisted)
        previous = persisted
        current.update(schema='hardware.v1', release=release.name, at=iso(now),
                       revision=f'{boot}.{int(start * 1000)}')
        publish(RUN / 'snapshot.json', current)
        idle = idle_sticks(observation)
        if untried(observation):
            # Ask on every pass until the watcher has handed each stick over.
            wake_watcher()
        if idle - woken:
            # A stick was just plugged in. Follow it.
            hurry = max(hurry, start + 10)
        woken = idle
        # Somebody may be watching for the result.
        deadline = start + (2 if start < hurry else 10)
        while time.monotonic() < deadline:
            ready, _, _ = select.select([monitor, server], [], [], max(0, deadline - time.monotonic()))
            if server in ready:
                serve(server, user, hardware, current, observation)
                hurry = time.monotonic() + 25
                deadline = min(deadline, start + 2)
            if monitor not in ready:
                continue
            event = monitor.poll(timeout=0)
            if event is None:
                continue
            if event.subsystem in {'usb', 'drm', 'sound', 'video4linux', 'bluetooth', 'input', 'block', 'net', 'tty'}:
                # Debounce a burst from a composite device.
                deadline = min(deadline, max(start + 1, time.monotonic() + .25))


if __name__ == '__main__':
    main()
