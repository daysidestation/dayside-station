import hashlib
from io import StringIO
import json
from pathlib import Path
import sys
import unittest
from tempfile import TemporaryDirectory
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / '__app_modules/wellness/fitness/linux/sensor-bridge'))
import hardware_collector as hw

NOW = 1798545000
A = '/dev/bus/usb/003/034'
B = '/dev/bus/usb/003/035'


def device(key, node=None, kinds=None):
    return dict(id=key, node=node, parent='3-9' if node else None, kind='usb' if node else 'hub',
                location=key, usbId='0fcf:1008' if node else '2109:2813', serial='private', model='Station device',
                state='present', kinds=kinds or ({hw.ANT} if node else set()), ports={}, nodes={})


def role(kind, *slots):
    return dict(id=kind, kind=kind, required=len(slots), minimumUsable=1, slots=list(slots))


class Hardware(unittest.TestCase):
    def setUp(self):
        self.devices = {'3-9': device('3-9'), '3-9.1': device('3-9.1', A)}
        self.feed = dict(at=hw.iso(NOW), receivers=[dict(node=A, scanning=True)])
        self.observation = dict(devices=self.devices, ant=self.feed, bridge=({A}, None))
        self.slots = [dict(id=key, hub='hub', port=i, usbId='0fcf:1008') for i, key in enumerate('ab', 1)]
        self.build = dict(hubs=[dict(id='hub', label='TV stand', chain='9')], roles=[role(hw.ANT, *self.slots)])

    def read(self, previous=None, now=NOW):
        return hw.reconcile(self.build, self.observation, previous or {}, now)

    def test_sysfs_usb_mapping_private_model_and_peer(self):
        with TemporaryDirectory() as root, patch.object(hw, 'USB', Path(root)):
            for key in ('usb3', '3-9', '3-9.1'):
                folder = Path(root) / key
                folder.mkdir()
                for field, value in dict(idVendor='0fcf', idProduct='1008', busnum='3', devnum='34',
                                         bDeviceClass='09' if key == '3-9' else '00',
                                         serial='private', product='model private').items():
                    (folder / field).write_text(value)
            port = Path(root) / '3-9/3-9:1.0/3-9-port2'
            port.mkdir(parents=True)
            (port / 'state').write_text('attached')
            (Path(root) / '3-9/maxchild').write_text('4')
            (Path(root) / '3-9/speed').write_text('480')
            (port / 'peer').symlink_to(Path(root) / '2-9-port2')
            observed = hw.usb_devices({'3-9.2': ('usb_descriptor_timeout', NOW)})
            self.assertEqual(observed['3-9.1']['node'], A)
            self.assertEqual(observed['3-9']['parent'], 'usb3')
            self.assertEqual((observed['3-9']['portCount'], observed['3-9']['speed']), (4, 480))
            self.observation['devices'] = observed
            result = self.read()
            self.assertEqual(result['roles'][0]['usable'], 1)
            self.assertNotIn('private', json.dumps(result))
            self.assertIn('peer 2-9-port2', json.dumps(result))
            port = next(t for t in result['topology'] if t['id'] == 'port-3-9.2')
            self.assertEqual((port['state'], port['condition']), ('usb_descriptor_timeout', 'unidentified'))

    def test_first_boot_inventory_never_sets_denominator(self):
        first = self.read()
        self.assertEqual(first['roles'][0]['state'], 'degraded')
        self.assertEqual(first['slots'][1]['location'], 'TV stand · port 2')
        self.assertEqual(first['slots'][1]['presence'], 'missing')
        self.assertNotIn('private', json.dumps(first))
        self.build['roles'] = [role(hw.ANT, self.slots[0])]
        self.assertEqual(self.read()['roles'][0]['state'], 'ready')
        self.build = {}
        self.assertEqual(len(self.read()['topology']), 2)

    def test_descriptor_and_deleted_handles_independent_of_open_socket(self):
        errors = hw.port_errors('usb 3-9.2: device descriptor read/64, error -110')
        self.devices['3-9']['ports']['3-9.2'] = dict(state='unidentified', peer='', error=errors['3-9.2'][0])
        self.slots[1].pop('usbId') # known by its port alone, so the port can speak for it
        self.observation['bridge'] = ({A + ' (deleted)', B + ' (deleted)'}, None)
        first = self.read()
        self.assertEqual([s['reason'] for s in first['slots']], ['deleted_handle', 'usb_descriptor_timeout'])
        self.assertEqual(first['roles'][0]['state'], 'unavailable')
        self.devices['3-9.1']['node'] = B
        self.observation['bridge'][0].add(B)
        self.assertEqual(self.read()['roles'][0]['usable'], 0)
        self.feed['receivers'] = [dict(node=B, scanning=True)]
        result = self.read(first, NOW + 1)
        self.assertEqual(result['roles'][0]['usable'], 1)
        self.assertEqual(result['slots'][1]['lastChangedAt'], hw.iso(NOW))
        self.assertEqual(result['events'][0]['outcome'], 'verified')

    def test_scan_failure_substitution_and_reconnection(self):
        self.devices['3-9.2'] = device('3-9.2', B)
        self.observation['bridge'][0].add(B)
        self.feed['receivers'].append(dict(node=B, scanning=False))
        self.assertEqual(self.read()['slots'][1]['reason'], 'scan_failed')
        self.feed['receivers'][1]['scanning'] = True
        good = self.read()
        self.assertEqual(good['roles'][0]['state'], 'ready')
        self.devices['3-9.2'].update(usbId='1234:5678', kinds={'usb'})
        after = self.read(good, NOW + 2)
        self.assertEqual(after['slots'][1]['reason'], 'disconnected')
        self.assertEqual(after['slots'][1]['actions'], ['check'])
        self.assertEqual(after['slots'][1]['lastGoodAt'], hw.iso(NOW))
        self.assertEqual(len(after['topology']), 3)

    def test_duplicate_serial_and_movement(self):
        self.build['roles'][0]['kind'] = 'serial'
        self.devices['3-9.1'].update(kinds={'serial'}, nodes={'serial': []})
        self.slots[1]['serial'] = 'private'
        moved = self.read()['slots'][1]
        self.assertEqual((moved['location'], moved['presence']), ('TV stand · port 1', 'present'))
        self.devices['3-9.2'] = device('3-9.2', B, {'serial'})
        self.assertEqual(self.read()['slots'][1]['presence'], 'present')
        self.devices['1-9'] = device('1-9')
        self.assertEqual(self.read()['slots'][0]['reason'], 'ambiguous_hub')

    def swap(self, **ports):
        """The two receivers of the garage: a is a 1008, b a 1009."""
        self.slots[1]['usbId'] = '0fcf:1009'
        for port in ('3-9.1', '3-9.2', '3-9.3', '3-9.4'):
            self.devices.pop(port, None)
        nodes = {'a': A, 'b': B}
        for name, port in ports.items():
            stick = device('3-9.' + str(port), nodes[name])
            stick['usbId'] = '0fcf:1008' if name == 'a' else '0fcf:1009'
            self.devices[stick['id']] = stick
        self.observation['bridge'] = ({A, B}, None)
        self.feed['receivers'] = [dict(node=n, scanning=True) for n in (A, B)]

    def test_a_known_device_works_in_any_port(self):
        adapter = dict(id='tv-control', hub='hub', port=4, usbId='067b:23a3')
        self.build['roles'] = [role('serial', adapter), role('video-input', dict(id='cam', hub='hub', port=3))]
        self.devices['3-9.3'] = dict(device('3-9.3', B, {'serial'}), usbId='067b:23a3')
        self.feed['lastReplyAt'], self.feed['serialDevice'] = hw.iso(NOW), '/dev/ttyUSB0'
        self.devices['3-9.3']['nodes'] = {'serial': ['/dev/ttyUSB0']}
        good = self.read()
        row = good['slots'][0]
        self.assertEqual((row['location'], row['presence'], row['reason']), ('TV stand · port 3', 'present', None))
        self.assertEqual(good['slots'][1]['reason'], 'unexpected_occupant') # a slot that names only a port keeps it
        self.devices.pop('3-9.3')
        row = self.read(good, NOW + 1)['slots'][0]
        self.assertEqual((row['location'], row['reason']), ('TV stand · port 3', 'disconnected'))

    def test_twins_without_a_serial_still_need_their_ports(self):
        self.build['roles'] = [role('serial', *[dict(id=k, hub='hub', port=i, usbId='067b:23a3') for i, k in ((1, 'a'), (2, 'b'))])]
        self.devices.pop('3-9.1')
        self.devices['3-9.2'] = dict(device('3-9.2', B, {'serial'}), usbId='067b:23a3')
        self.assertEqual([r['presence'] for r in self.read()['slots']], ['missing', 'present'])
        self.devices['3-9.3'] = dict(self.devices.pop('3-9.2'), id='3-9.3')
        self.assertEqual([r['presence'] for r in self.read()['slots']], ['missing', 'missing'])

    def test_a_name_stays_with_its_own_stick(self):
        slots = [dict(id='ant-usb2', label='CooSpo receiver', usbId='0fcf:1008'),
                 dict(id='ant-usbm', label='Garmin receiver', usbId='0fcf:1009')]
        self.swap(a=2, b=1)
        self.build['roles'] = [role(hw.ANT, *slots)]
        good = self.read()
        self.assertEqual([(r['label'], r['location'], r['reason']) for r in good['slots']],
                         [('CooSpo receiver', 'TV stand · port 2', None), ('Garmin receiver', 'TV stand · port 1', None)])
        # The Garmin leaves and a spare CooSpo takes its place.
        self.devices['3-9.1']['usbId'] = '0fcf:1008'
        spare = self.read(good, NOW + 1)
        self.assertEqual(spare['roles'][0]['state'], 'ready')
        self.assertEqual(sorted(r['label'] for r in spare['slots']), ['ANT+ receiver', 'CooSpo receiver'])
        self.assertEqual([r['label'] for r in spare['slots'] if r['location'] == 'TV stand · port 2'], ['CooSpo receiver'])
        self.devices.pop('3-9.1'), self.devices.pop('3-9.2')
        gone = self.read(spare, NOW + 2)['slots'][1]
        self.assertEqual((gone['label'], gone['location'], gone['lastGoodAt']), ('Garmin receiver', 'TV stand · port 1', hw.iso(NOW)))

    def key(self, product, serial=None):
        return 'usb:' + product + (':' + hashlib.sha256(serial.encode()).hexdigest()[:12] if serial else '')

    def test_a_device_reports_the_same_key_in_any_port_and_never_its_serial(self):
        self.swap(a=2, b=1)
        for port, serial in (('3-9.1', 'SECRET-GARMIN'), ('3-9.2', 'SECRET-COOSPO')):
            self.devices[port]['serial'] = serial
        first = self.read()
        self.assertEqual([r['key'] for r in first['slots']],
                         [self.key('0fcf:1008', 'SECRET-COOSPO'), self.key('0fcf:1009', 'SECRET-GARMIN')])
        self.assertNotIn('SECRET', json.dumps(first))
        self.assertNotIn('keyShared', json.dumps(first))
        rows = {t['id']: t for t in first['topology']}
        self.assertEqual(rows['3-9.1']['key'], first['slots'][1]['key'])
        self.assertEqual(rows['3-9']['key'], self.key('2109:2813', 'private'))
        self.assertEqual((rows['3-9']['keyBasis'], first['slots'][1]['keyBasis']), ('id', 'id'))
        self.devices['3-9.4'] = dict(self.devices.pop('3-9.1'), id='3-9.4')
        self.assertEqual(self.read()['slots'][1]['key'], first['slots'][1]['key'])
        self.devices.pop('3-9.4')
        gone = self.read(first, NOW + 1)['slots'][1]
        self.assertEqual((gone['key'], gone['condition']), (first['slots'][1]['key'], 'missing'))
        self.assertNotIn('key', self.read()['slots'][1])
        # A spare reports itself, and leaves the missing stick's key behind when it goes.
        self.devices['3-9.3'] = dict(device('3-9.3', B), serial='SPARE')
        spare = self.read(first, NOW + 1)
        self.assertEqual(spare['slots'][1]['key'], self.key('0fcf:1008', 'SPARE'))
        self.devices.pop('3-9.3')
        self.assertEqual(self.read(spare, NOW + 2)['slots'][1]['key'], first['slots'][1]['key'])

    def test_twins_and_displays_have_their_own_keys(self):
        self.devices['3-9.2'] = dict(device('3-9.2', B), serial='private')
        display = device('drm-card0-HDMI-A-1', None, {'display-output'})
        display.update(kind='display-output', parent=None, connector='HDMI-A-1', state='connected', enabled='enabled', usbId=None)
        self.devices[display['id']] = display
        result = self.read()
        base = self.key('0fcf:1008', 'private')
        self.assertEqual([(r['key'], r['keyShared']) for r in result['slots']], [(base + '@3-9.1', True), (base + '@3-9.2', True)])
        rows = {t['id']: t for t in result['topology']}
        self.assertEqual(rows['drm-card0-HDMI-A-1']['key'], 'display:HDMI-A-1')
        self.assertEqual((rows['drm-card0-HDMI-A-1']['keyBasis'], result['slots'][0]['keyBasis']), ('place', 'place'))
        self.devices['3-9.1']['serial'] = self.devices['3-9.2']['serial'] = ''
        self.assertEqual(self.read()['slots'][0]['key'], 'usb:0fcf:1008@3-9.1')

    def rows(self, *args):
        return {t['id']: t for t in self.read(*args)['topology']}

    def test_a_hub_is_known_by_what_it_is(self):
        self.devices.clear()
        for port, usb in (('3-9', '2109:2813'), ('3-9.4', '1a40:0101')):
            self.devices[port] = dict(device(port), usbId=usb, serial='')
        self.assertEqual((self.rows()['3-9.4']['key'], self.rows()['3-9.4']['keyBasis']), ('usb:1a40:0101', 'model'))
        self.devices['3-2'] = dict(self.devices.pop('3-9.4'), id='3-2')
        self.assertEqual(self.rows()['3-2']['key'], 'usb:1a40:0101')
        # Two alike are told apart by place, and so are their fast halves.
        port = lambda peer: dict(state='empty', peer=peer, error=None)
        self.devices['3-5'] = dict(device('3-5'), usbId='1a40:0101', serial='')
        self.devices['4-5'] = dict(device('4-5'), usbId='1a40:0301', serial='', speed=5000, ports={'4-5.1': port('3-5-port1')})
        rows = self.rows()
        self.assertEqual([rows[i]['key'] for i in ('3-2', '3-5', '4-5')], ['usb:1a40:0101@3-2'] + ['usb:1a40:0101@3-5'] * 2)
        self.assertEqual([(rows[i]['keyShared'], rows[i]['keyBasis']) for i in ('3-2', '3-5', '4-5')], [(True, 'place')] * 3)

    def edid(self, number=0, text=None):
        """A Samsung-like display block with product code 0x0f1a."""
        data = bytearray(128)
        data[:8] = b'\x00\xff\xff\xff\xff\xff\xff\x00'
        data[8:16] = bytes([0x4c, 0x2d, 0x1a, 0x0f]) + number.to_bytes(4, 'little')
        if text is not None:
            data[72:90] = b'\x00\x00\x00\xff\x00' + (text + '\n').encode().ljust(13)[:13]
        data[127] = -sum(data) % 256
        return bytes(data)

    def test_a_display_is_known_by_its_edid(self):
        digest = lambda serial: ':' + hashlib.sha256(serial.encode()).hexdigest()[:12]
        for data, expected in (
                (self.edid(7345), 'display:SAM-0f1a' + digest('7345')),
                (self.edid(7345, 'H4ZR500123'), 'display:SAM-0f1a' + digest('7345')), # a Mac cannot read the text
                (self.edid(0, 'H4ZR500123'), 'display:SAM-0f1a'),
                (self.edid(1), 'display:SAM-0f1a' + digest('1')),
                (self.edid(0), 'display:SAM-0f1a'), (self.edid(0xffffffff), 'display:SAM-0f1a'), (self.edid(0x01010101), 'display:SAM-0f1a'),
                (b'', None), (self.edid(5)[:100], None), (self.edid(5)[:-1] + b'\x01', None), (bytes(128), None)):
            name, serial = hw.display_identity(data)
            self.assertEqual(name and 'display:' + name + (digest(serial) if serial else ''), expected)

    def screen(self, connector, data, status='connected'):
        name, serial = hw.display_identity(data)
        display = dict(device('drm-card0-' + connector, None, {'display-output'}), kind='display-output', parent=None, usbId=None,
                       connector=connector, displayId=name, serial=serial, state=status, enabled='enabled')
        self.devices[display['id']] = display

    def test_a_serial_that_two_devices_share_identifies_neither(self):
        self.devices.clear()
        for port, serial in (('3-1', '123'), ('3-2', '123'), ('3-3', '124'), ('3-4', '')):
            self.devices[port] = dict(device(port, A), serial=serial)
        rows, base = self.rows(), self.key('0fcf:1008', '123')
        self.assertEqual([(rows[p]['key'], rows[p]['keyBasis']) for p in ('3-1', '3-2', '3-3', '3-4')],
                         [(base + '@3-1', 'place'), (base + '@3-2', 'place'), (self.key('0fcf:1008', '124'), 'id'), ('usb:0fcf:1008', 'model')])
        self.devices.pop('3-2')
        self.assertEqual(self.rows()['3-1']['key'], base)
        self.observation['modes'] = {}
        for connector in ('HDMI-A-1', 'DP-1'):
            self.screen(connector, self.edid())
        row = self.rows()['drm-card0-DP-1']
        self.assertEqual((row['key'], row['keyShared'], row['keyBasis']), ('display:SAM-0f1a@card0-DP-1', True, 'place'))

    def test_a_display_keeps_its_key_on_another_connector_and_while_it_is_off(self):
        self.build['roles'] = [role('display-output', dict(id='tv', connector='HDMI-A-1')), dict(role('display-output', dict(id='any')), id='other')]
        self.observation['modes'] = {}
        self.screen('HDMI-A-1', self.edid(7345, 'H4ZR500123'))
        self.screen('DP-1', b'', 'disconnected')
        good = self.read()
        key = good['slots'][0]['key']
        self.assertRegex(key, '^display:SAM-0f1a:[0-9a-f]{12}$')
        self.assertNotIn('H4ZR500123', json.dumps(good))
        self.assertNotIn('7345', json.dumps(good))
        self.assertEqual((self.rows()['drm-card0-DP-1']['key'], self.rows()['drm-card0-DP-1']['keyBasis']), ('display:DP-1', 'place'))
        # A television in standby can lose its EDID before it goes away.
        self.screen('HDMI-A-1', b'')
        fading = self.read(good, NOW + 1)
        self.assertEqual((fading['slots'][0]['key'], fading['slots'][0]['keyBasis']), ('display:HDMI-A-1', 'place'))
        self.screen('HDMI-A-1', b'', 'disconnected')
        row = self.read(fading, NOW + 2)['slots'][0]
        self.assertEqual((row['presence'], row['key'], row['keyBasis']), ('missing', key, 'id'))
        self.screen('DP-1', self.edid(7345, 'H4ZR500123'))
        self.assertEqual(self.rows()['drm-card0-DP-1']['key'], key)
        moved = self.read(good, NOW + 3)
        self.assertEqual((moved['slots'][1]['presence'], moved['slots'][1]['key']), ('present', key))
        self.screen('DP-1', b'', 'disconnected') # the slot that names no connector keeps it too
        row = self.read(moved, NOW + 4)['slots'][1]
        self.assertEqual((row['presence'], row['key'], row['keyBasis']), ('missing', key, 'id'))

    def test_hubs_can_be_drawn_with_every_port(self):
        port = lambda state, peer='', error=None: dict(state=state, peer=peer, error=error)
        self.devices['3-9'].update(portCount=3, speed=480, driver='hub', model='USB hub', ports={
            '3-9.1': port('unidentified'), '3-9.2': port('empty', '4-1-port2'), '3-9.3': port('empty', error='usb_identification_failed')})
        self.devices['4-1'] = dict(device('4-1'), portCount=3, speed=5000, ports={'4-1.2': port('empty', '3-9-port2')})
        self.devices['3-9.1'].update(model='USB device', driver='uvcvideo')
        rows = {t['id']: t for t in self.read()['topology']}
        self.assertEqual(rows['3-9'], dict(id='3-9', kind='hub', parent=None, label='TV stand', location='3-9',
                                           state='present', key=self.key('2109:2813', 'private'), keyBasis='id', port=9, ports=3, driver='hub'))
        # Both halves of a USB 3 hub are one thing, so they have one key, and it is not a shared one.
        self.assertEqual((rows['4-1']['sameHubAs'], rows['4-1']['key']), ('3-9', rows['3-9']['key']))
        self.assertNotIn('keyShared', rows['4-1'])
        self.assertEqual((rows['3-9.1']['port'], rows['3-9.1']['label'], rows['3-9.1']['driver']), (1, None, 'uvcvideo'))
        self.assertEqual([(rows['port-3-9.' + str(n)]['port'], rows['port-3-9.' + str(n)]['state']) for n in (1, 2, 3)],
                         [(1, 'occupied'), (2, 'empty'), (3, 'usb_identification_failed')])
        # Once nothing is missing, an old error on an empty port is only history.
        self.build['roles'] = [role(hw.ANT, self.slots[0])]
        rows = {t['id']: t for t in self.read()['topology']}
        self.assertEqual(rows['port-3-9.3']['state'], 'empty')

    def test_condition_says_what_a_person_needs_to_know(self):
        def condition():
            return [r['condition'] for r in self.read()['slots']]
        self.assertEqual(condition(), ['ok', 'missing'])
        self.devices['3-9']['ports'] = {'3-9.2': dict(state='empty', peer='', error='usb_identification_failed')}
        self.assertEqual(condition(), ['ok', 'missing']) # nothing says it is this stick
        self.slots[1].pop('usbId')
        self.assertEqual(condition(), ['ok', 'unidentified'])
        self.feed['receivers'][0]['scanning'] = False
        self.assertEqual(condition()[0], 'fault')
        self.feed['at'] = hw.iso(NOW - 60)
        self.assertEqual(condition()[0], 'unknown')
        self.observation['bridge'] = (None, 'service_restarting')
        self.assertEqual(condition()[0], 'fault')
        self.observation.update(bridge=(set(), None), ant={})
        self.devices['3-9.1'].update(kinds={'video-input', 'serial', 'bluetooth', 'fingerprint'},
                                     nodes={'video-input': ['cam'], 'serial': ['/dev/ttyUSB0']})
        self.build['roles'] = [role(k, dict(id=k, usbId='0fcf:1008')) for k in ('video-input', 'serial', 'bluetooth', 'fingerprint')]
        self.assertEqual(condition(), ['ok'] * 4)
        self.observation['media'] = dict(at=hw.iso(NOW), node='cam', active=False)
        self.assertEqual(condition()[0], 'ok')
        self.observation['media'] = dict(at=hw.iso(NOW), node='cam', active=True, lastFrameAt=hw.iso(NOW - 9))
        self.assertEqual(condition()[0], 'fault')

    def test_only_a_newly_idle_stick_wakes_the_watcher(self):
        self.observation['bridge'] = (set(), None)
        self.assertEqual(hw.idle_sticks(self.observation), {A})
        self.observation['bridge'] = ({A}, None)
        self.assertEqual(hw.idle_sticks(self.observation), set())
        self.observation['bridge'] = (None, 'service_inactive')
        self.assertEqual(hw.idle_sticks(self.observation), set())
        with patch.object(hw.subprocess, 'run') as run:
            hw.wake_watcher()
        self.assertEqual(run.call_args[0][0][1:], ['start', '--no-block', 'dayside-ant-watch.service'])
        self.assertTrue(run.call_args[1]['check'])
        with patch.object(hw.subprocess, 'run', side_effect=hw.subprocess.CalledProcessError(1, 'x', stderr='denied')), \
                patch.object(hw.sys, 'stderr', new_callable=StringIO) as log:
            hw.wake_watcher()
        self.assertIn('denied', log.getvalue())

    def test_an_idle_stick_is_untried_until_the_watcher_records_it(self):
        self.devices['3-9.2'] = device('3-9.2', B)
        self.observation['bridge'] = (set(), None)
        self.assertEqual(hw.untried(self.observation), {A, B})
        self.observation['attach_at'] = {A: NOW}
        self.assertEqual(hw.untried(self.observation), {B})

    def test_receivers_work_in_any_port(self):
        for ports in (dict(a=1, b=2), dict(a=2, b=1), dict(a=3, b=4), dict(a=4, b=1)):
            self.swap(**ports)
            result = self.read()
            self.assertEqual(result['roles'][0]['state'], 'ready', ports)
            for row in result['slots']:
                self.assertIsNone(row['reason'])
                self.assertEqual(row['location'], f"TV stand · port {ports[row['id']]}")
        self.devices['1-4'] = dict(self.devices.pop('3-9.1'), id='1-4', location='1-4')
        self.assertEqual(self.read()['slots'][1]['location'], '1-4')

    def test_one_stick_fills_one_slot_and_a_replacement_model_counts(self):
        self.swap(b=1)
        result = self.read()
        self.assertEqual([s['presence'] for s in result['slots']], ['missing', 'present'])
        self.assertEqual(result['roles'][0]['usable'], 1)
        self.devices['3-9.3'] = dict(device('3-9.3', A), usbId='0fcf:1009')
        self.assertEqual(self.read()['roles'][0]['state'], 'ready')
        self.slots[0].pop('hub'), self.slots[0].pop('port')
        self.assertEqual(self.read()['roles'][0]['state'], 'ready')

    def test_a_failed_port_is_not_blamed_on_a_named_stick(self):
        self.swap(a=2, b=1)
        good = self.read()
        self.assertEqual((good['slots'][1]['portId'], good['slots'][1]['lastPortId']), ('3-9.1', '3-9.1'))
        def look(now, **ports):
            self.devices['3-9']['ports'] = {'3-9.' + k[1:]: dict(state='empty', peer='', error='usb_identification_failed', errorAt=at)
                                            for k, at in ports.items()}
            result = self.read(good, now)
            return result['slots'][1], [t['id'] for t in result['topology'] if t.get('condition')]
        self.devices.pop('3-9.1')
        row, failed = look(NOW + 9, p1=NOW + 5)
        self.assertEqual((row['reason'], row['condition'], row['location'], row['lastPortId']),
                         ('disconnected', 'missing', 'TV stand · port 1', '3-9.1'))
        self.assertNotIn('portId', row)
        self.assertEqual(failed, ['port-3-9.1'])
        # An error from while everything worked is only history.
        self.assertEqual(look(NOW + 9, p4=NOW - 3600)[1], [])
        # So is one from a port that names no missing device.
        self.devices['3-9.3'] = dict(device('3-9.3', B), usbId='0fcf:1009')
        self.assertEqual(look(NOW + 9, p4=NOW + 5)[1], [])

    def test_old_errors_go_with_the_hub_they_were_on(self):
        lines = '10.5 box kernel: usb 3-9-port4: unable to enumerate USB device\n11 box kernel: usb 3-9: USB disconnect, device number 5\n'
        self.assertEqual(hw.port_errors(lines), {})
        self.assertEqual(hw.port_errors(lines + lines.split('\n')[0]), {'3-9.4': ('usb_identification_failed', 10.5)})

    def names(self, result):
        return [(r['label'], r['location']) for r in result['slots']]

    def test_a_spare_never_takes_the_name_of_the_stick_in_use(self):
        self.slots[:] = [dict(id='coo', label='CooSpo receiver', usbId='0fcf:1008'), dict(id='gar', label='Garmin receiver', usbId='0fcf:1009')]
        self.build['roles'] = [role(hw.ANT, *self.slots)]
        self.swap(a=2, b=1)
        good = self.read()
        self.devices['3-9.1']['usbId'] = '0fcf:1008'
        self.assertEqual(self.names(self.read(good, NOW + 1)), [('CooSpo receiver', 'TV stand · port 2'), ('ANT+ receiver', 'TV stand · port 1')])
        # With no history and two alike there is no telling which is which.
        self.assertEqual([n for n, _ in self.names(self.read())], ['ANT+ receiver', 'ANT+ receiver'])

    def test_twins_and_an_unknown_stick(self):
        self.slots[:] = [dict(id=i, label=name, usbId='0fcf:1008', hub='hub', port=port) for i, name, port in (('b', 'Blue', 2), ('y', 'Yellow', 3))]
        self.build['roles'] = [role(hw.ANT, *self.slots)]
        self.devices.pop('3-9.1')
        self.devices.update({'3-9.3': device('3-9.3', B), '3-9.4': device('3-9.4', A)})
        self.assertEqual(self.names(self.read()), [('ANT+ receiver', 'TV stand · port 4'), ('Yellow', 'TV stand · port 3')])
        # Serials of their own let the names follow the sticks, even when swapped.
        self.devices.pop('3-9.4')
        self.devices['3-9.3']['serial'] = 'one'
        self.devices['3-9.2'] = dict(device('3-9.2', A), serial='two')
        good = self.read()
        self.devices['3-9.2']['serial'], self.devices['3-9.3']['serial'] = 'one', 'two'
        self.assertEqual(self.names(self.read(good, NOW + 1)), [('Blue', 'TV stand · port 3'), ('Yellow', 'TV stand · port 2')])
        self.devices['3-9.2']['serial'] = 'three'
        self.assertEqual(self.names(self.read(good, NOW + 1)), [('Blue', 'TV stand · port 3'), ('ANT+ receiver', 'TV stand · port 2')])

    def test_missing_receiver_keeps_where_it_last_worked(self):
        self.swap(a=3, b=1)
        good = self.read()
        self.devices.pop('3-9.3')
        row = self.read(good, NOW + 1)['slots'][0]
        self.assertEqual((row['location'], row['reason']), ('TV stand · port 3', 'disconnected'))

    def test_kernel_log_is_read_oldest_first(self):
        # journalctl --grep with -n prints the newest line first.
        with patch.object(hw, 'command', return_value='usb 3-9.2: New USB device found\n'
                          'usb 3-9.2: device descriptor read/64, error -110\n') as run:
            self.assertEqual(hw.port_errors(hw.kernel_lines()), {})
            self.assertIn('--reverse', run.call_args[0][0])
            self.assertIn('short-unix', run.call_args[0][0])

    def test_port_that_cannot_be_enabled_is_an_error(self):
        lines = 'usb 3-9.2-port3: Cannot enable. Maybe the USB cable is bad?\nusb usb3-port4: unable to enumerate USB device'
        self.assertEqual(hw.port_errors(lines), {'3-9.2.3': ('usb_identification_failed', None), '3-4': ('usb_identification_failed', None)})
        self.assertEqual(hw.port_errors(lines + '\nusb 3-9.2.3: New USB device found\nusb 3-4: USB disconnect'), {})

    def test_check_is_passed_to_the_watcher(self):
        with TemporaryDirectory() as root, patch.object(hw, 'RUN', Path(root)), patch.object(hw, 'wake_watcher') as wake:
            self.assertEqual(hw.handoff(dict(check=True), self.build, {}, self.observation, NOW)['state'], 'pending')
            self.assertEqual(hw.load(Path(root) / 'check.json'), dict(at=NOW))
            self.assertEqual(hw.handoff(dict(check=True, node=A), self.build, {}, self.observation, NOW)['state'], 'deferred')
            wake.assert_called_once_with()

    def test_attach_result_and_cooldown_follow_the_stick(self):
        self.swap(a=2, b=1)
        self.observation['bridge'] = ({A}, None)
        self.build['roles'][0]['recovery'] = dict(actions=['rescan', 'attach'], cooldownSeconds=300)
        self.observation.update(attach_at={B: NOW - 10}, result=dict(nodes=[B], at=hw.iso(NOW), state='requested', reason='attach'))
        result = self.read()
        self.assertEqual(result['slots'][1]['nextRetryAt'], hw.iso(NOW + 290))
        self.assertEqual(result['events'], [dict(slot='b', at=hw.iso(NOW), outcome='requested', reason='attach')])
        self.observation['attach_at'] = {'/dev/bus/usb/003/001': NOW - 10}
        self.assertIn('recover', self.read()['slots'][1]['actions'])

    def test_composite_and_service_failure(self):
        self.devices['3-9.1'].update(kinds={'audio-input', 'video-input', 'keypad'},
            nodes={'audio-input': ['mic'], 'video-input': ['cam'], 'keypad': ['keys']})
        self.observation.update(audio={'mic': 'muted'}, keypad=(None, 'service_failed'))
        self.build['roles'] = [role(kind, dict(id=kind, hub='hub', port=1))
                               for kind in ('audio-input', 'video-input', 'keypad')]
        result = self.read()
        self.assertEqual([s['reason'] for s in result['slots']], ['muted', 'frame_status_unknown', 'service_failed'])
        self.assertEqual(len(result['topology']), 2)

    def test_manual_request_rechecks_identity_and_cooldown(self):
        self.observation['bridge'] = (set(), None)
        self.assertEqual(self.read()['slots'][0]['actions'], ['check'])
        self.build['roles'][0]['recovery'] = dict(actions=['rescan'], cooldownSeconds=300)
        current = dict(self.read(), at=hw.iso(NOW), revision='boot.1')
        self.assertEqual(current['slots'][0]['actions'], ['check', 'recover'])
        with TemporaryDirectory() as root, patch.object(hw, 'RUN', Path(root)), \
                patch.object(hw, 'STATE', Path(root) / 'state.json'), \
                patch.object(hw, 'usb_devices', return_value=self.devices) as usb, \
                patch.object(hw, 'handles', return_value=(set(), None)) as owner:
            def send(**extra):
                request = dict(slot='a', revision='boot.1')
                request.update(extra)
                return hw.handoff(request, self.build, current, self.observation, NOW)
            self.assertEqual(send(revision='boot.0')['reason'], 'stale_revision')
            self.assertEqual(send(slot='b')['reason'], 'not_permitted')
            self.assertEqual(send(node=B)['reason'], 'invalid_request')
            usb.return_value = {**self.devices, '3-9.1': device('3-9.1', B)}
            self.assertEqual(send()['reason'], 'device_changed')
            usb.return_value = self.devices
            owner.return_value = ({A}, None)
            self.assertEqual(send()['reason'], 'already_open')
            owner.return_value = (set(), None)
            self.assertEqual(send()['state'], 'pending')
            receipt = Path(root) / 'request.json'
            self.assertEqual(receipt.stat().st_mode & 0o777, 0o600)
            self.assertEqual(hw.load(receipt)['node'], A)
            self.assertEqual(send()['reason'], 'busy')
            receipt.unlink()
            self.assertEqual(send()['reason'], 'cooldown')
        self.observation['result'] = dict(slot='a', at=hw.iso(NOW), state='deferred', reason='active_peer')
        after = self.read()
        self.assertEqual(self.read(after)['events'], [dict(slot='a', at=hw.iso(NOW), outcome='deferred', reason='active_peer')])

    def test_stalled_camera_display_mode_and_serial_disconnection(self):
        self.devices['3-9.1'].update(kinds={'video-input', 'serial'}, nodes={'video-input': ['cam']})
        display = device('drm-card0-HDMI-A-1', 'screen', {'display-output'})
        display.update(connector='HDMI-A-1', state='connected', enabled='enabled')
        self.devices[display['id']] = display
        self.observation.update(media=dict(at=hw.iso(NOW), node='cam', active=True, lastFrameAt=hw.iso(NOW - 6)),
                                modes={'HDMI-A-1': '1920x1080 60 Hz'})
        self.build['roles'] = [role(kind, dict(id=kind)) for kind in ('video-input', 'serial', 'display-output')]
        before = self.read()
        self.assertEqual(before['slots'][0]['reason'], 'frame_stalled')
        self.assertEqual(before['slots'][1]['reason'], 'reply_unknown')
        self.assertEqual(before['slots'][2]['function'], '1920x1080 60 Hz')
        self.devices.pop('3-9.1')
        self.observation['modes']['HDMI-A-1'] = '1280x720 30 Hz'
        after = self.read(before, NOW + 1)
        self.assertEqual(after['slots'][1]['presence'], 'missing')
        self.assertEqual(after['slots'][2]['lastChangedAt'], hw.iso(NOW + 1))

    def test_signal_redaction_and_retention(self):
        self.feed['receivers'][0].update(lastPacketAt=hw.iso(NOW - 1), rssiDbm=0,
            history=[dict(at=hw.iso(NOW), packets=9, gaps=1, maxGapMs=5010, rssiDbm=-78, hr=120, invalid=4, frozen=2, accepted=3)])
        result = self.read()
        self.assertNotIn('rssiDbm', result['slots'][0])
        self.assertEqual(result['history'][0]['rssiDbm'], -78)
        self.assertNotIn('hr', result['history'][0])
        self.assertEqual(result['history'][0]['accepted'], 3)
        stale = self.read(result, NOW + 86401)
        self.assertEqual(stale['roles'][0]['state'], 'unknown')
        self.assertEqual(stale['history'], [])


if __name__ == '__main__':
    unittest.main()
