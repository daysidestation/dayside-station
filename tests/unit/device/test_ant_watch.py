import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch, call

MODULE = Path(__file__).resolve().parents[3] / '__app_modules/wellness/fitness/linux/sensor-bridge'
sys.path.insert(0, str(MODULE))
import ant_watch as watch
sys.path.pop(0)

NODE = '/dev/bus/usb/003/034'
PEER = '/dev/bus/usb/003/035'


class Decisions(unittest.TestCase):
    def test_deleted_and_ambiguous(self):
        nodes, deleted = {NODE}, {NODE + ' (deleted)'}
        state, restart = watch.decide({}, 10, nodes, deleted, 100)
        self.assertFalse(restart)
        self.assertFalse(watch.decide(state, 10, nodes, deleted, 109)[1])
        self.assertTrue(watch.decide(state, 10, nodes, deleted, 110)[1])
        for seen, held in [(nodes, nodes | deleted), (set(), deleted),
                           (None, deleted), (nodes, None), ({PEER}, deleted)]:
            cleared, restart = watch.decide(state, 10, seen, held, 110)
            self.assertFalse(restart)
            self.assertFalse(watch.decide(cleared, 10, nodes, deleted, 111)[1])
        self.assertFalse(watch.decide(state, 11, nodes, deleted, 110)[1])

    def test_partial_and_cooldown(self):
        state = {}
        for now, pid, expected in [(100, 10, False), (110, 10, True),
                                   (120, 11, False), (409, 11, False), (410, 11, True)]:
            state, restart = watch.decide(state, pid, {NODE, PEER}, {NODE}, now)
            self.assertEqual(restart, expected)


class Watch(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        base = Path(tmp.name)
        self.usb, self.proc, self.state = base/'usb', base/'proc', base/'state'
        self.fd = self.proc/'10/fd'
        self.fd.mkdir(parents=True)
        (self.proc/'10/environ').write_bytes(b'HOME=/\0')
        boot = self.proc/'sys/kernel/random/boot_id'
        boot.parent.mkdir(parents=True)
        boot.write_text('boot')
        self.boot = boot
        self.device('3-2', '1234', '5678', 2)
        self.flag = self.usb/'3-2/3-2:1.0/3-2-port2/disable'
        self.flag.parent.mkdir(parents=True)
        self.flag.write_text('0')
        mocks = patch.multiple(watch, USB=self.usb, PROC=self.proc, STATE=self.state)
        mocks.start()
        self.addCleanup(mocks.stop)
        self.run_cmd = self.mock('subprocess.run')
        self.run_cmd.return_value.stdout = 'ActiveState=active\nMainPID=10\n'
        self.run_cmd.return_value.returncode = 0
        self.status = self.mock('port_status')
        self.status.return_value = 0x101
        self.descriptor = self.mock('hub_descriptor')
        self.descriptor.return_value = bytes([9, 0x29, 4, 1, 0, 50, 0])
        self.mock('time.sleep')
        self.log = self.mock('print')
        self.clock = self.mock('time.monotonic')

    def mock(self, name):
        p = patch('ant_watch.' + name)
        self.addCleanup(p.stop)
        return p.start()

    def device(self, key='3-2.2', vendor='0fcf', product='1008', number=34):
        path = self.usb/key
        path.mkdir(parents=True, exist_ok=True)
        for item, value in dict(idVendor=vendor, idProduct=product, busnum=3,
                                devnum=number, bDeviceClass='09' if key=='3-2' else '00').items():
            (path/item).write_text(str(value))

    def tick(self, *times):
        for now in times:
            self.clock.return_value = now
            watch.main()

    def restarts(self):
        return [c.args[0] for c in self.run_cmd.call_args_list if 'try-restart' in c.args[0]]

    def test_boot_and_restart(self):
        self.device('3-1', product='1007')
        self.tick(0, 10)
        self.device()
        self.tick(20)
        self.assertFalse(self.restarts())
        self.tick(30, 40, 50)
        self.assertEqual(self.restarts(), [['systemctl', 'try-restart', 'dayside-sensor-bridge.service']])

    def test_skip(self):
        self.device()
        env = self.proc/'10/environ'
        env.write_bytes(b'OTHER=y\0FITNESS_RECORDING_ANT_MODE=exact\0')
        self.tick(0, 10)
        env.write_bytes(b'X=Y\0')
        self.run_cmd.return_value.stdout = 'ActiveState=inactive\nMainPID=10\n'
        self.tick(20, 30)
        self.run_cmd.return_value.stdout = 'ActiveState=active\nMainPID=10\n'
        self.state.write_text('invalid')
        self.tick(40, 50)
        self.assertFalse(self.restarts())

    def test_incomplete_or_racing(self):
        self.device()
        self.tick(0)
        (self.usb/'3-2.2/idVendor').unlink()
        self.tick(10)
        self.device()
        self.tick(20)
        self.assertFalse(self.restarts())
        with patch.object(watch, 'bridge_pid', side_effect=[10, 11, 11]):
            self.tick(30)
        self.tick(40)
        self.assertFalse(self.restarts())

    def lose_peer(self):
        self.device('3-2.1', product='1009', number=35)
        self.device()
        (self.fd/'1').symlink_to(PEER)
        (self.fd/'2').symlink_to(NODE)
        self.tick(0)
        (self.fd/'2').unlink()
        (self.usb/'3-2.2').rename(self.usb/'gone')
        self.tick(10)

    def test_retry_and_restore(self):
        self.lose_peer()
        with patch.object(watch, 'set_disabled') as write:
            self.tick(39)
            write.assert_not_called()
            self.tick(40, 50, 80, 339)
            self.assertEqual(write.call_args_list, [call(self.flag, True), call(self.flag, False)])
            self.tick(340)
            self.assertEqual(write.call_count, 4)
        self.assertFalse(self.restarts())
        self.device()
        self.tick(350, 360, 370)
        self.assertEqual(len(self.restarts()), 1)
        self.assertIn('degraded', str(self.log.call_args_list))
        self.assertNotIn('restored', str(self.log.call_args_list))
        (self.fd/'2').symlink_to(NODE)
        self.tick(380, 390)
        self.assertIn('restored', str(self.log.call_args_list))

    def test_always_reenable(self):
        self.lose_peer()
        with patch.object(watch, 'set_disabled', side_effect=[OSError(), None]) as write:
            self.tick(40, 80)
            self.assertEqual(write.call_args_list, [call(self.flag, True), call(self.flag, False)])

    def test_require_independent_power_switching(self):
        for data in (None, b'', bytes([9, 0x29, 4, 1]),
                     bytes([9, 0x29, 4, 0, 0, 50, 0]),
                     bytes([9, 0x29, 4, 3, 0, 50, 0]),
                     bytes([9, 0x29, 1, 1, 0, 50, 0])):
            with self.subTest(data=data):
                self.descriptor.return_value = data
                self.state.write_text(json.dumps({'known': {'3-2.2': '1234:5678'}}))
                self.log.reset_mock()
                with patch.object(watch, 'set_disabled') as write:
                    self.tick(0, 30)
                    self.assertIn('degraded', str(self.log.call_args_list))
                    write.assert_not_called()

    def test_retry_failed_enable_only(self):
        self.lose_peer()
        def fail_enable(flag, disabled):
            if not disabled:
                raise OSError()
            flag.write_text('1')

        with patch.object(watch, 'set_disabled', side_effect=fail_enable):
            self.tick(40)
        self.assertEqual(self.flag.read_text(), '1')
        with patch.object(watch, 'set_disabled', wraps=watch.set_disabled) as write:
            self.tick(50, 60)
            write.assert_called_once_with(self.flag, False)
        self.assertEqual(self.flag.read_text(), '0')

    def interrupted_cycle(self):
        self.lose_peer()
        snapshots = []
        def interrupt(seconds):
            snapshots.append((self.state.read_bytes(), self.flag.read_text()))
        with patch.object(watch.time, 'sleep', side_effect=interrupt):
            self.tick(40)
        # Replay disk and sysfs as left by SIGKILL before finally.
        state, value = snapshots[0]
        self.state.write_bytes(state)
        self.flag.write_text(value)
        self.assertEqual(value, '1')

    def test_resume_interrupted_cycle(self):
        self.interrupted_cycle()
        self.tick(50)
        self.assertEqual(self.flag.read_text(), '0')
        self.flag.write_text('1')
        self.tick(60)
        self.assertEqual(self.flag.read_text(), '1')

    def test_never_restore_replaced_hub(self):
        self.interrupted_cycle()
        (self.usb/'3-2/devnum').write_text('5')
        self.tick(50)
        self.assertEqual(self.flag.read_text(), '1')

    def test_recheck_instance_after_persisting_attempt(self):
        self.lose_peer()
        save = watch.save
        def replace(state):
            save(state)
            (self.usb/'3-2/devnum').write_text('5')

        with patch.object(watch, 'save', side_effect=replace), patch.object(watch, 'set_disabled') as write:
            self.tick(40)
            write.assert_not_called()

    def test_recheck_hub_during_cycle(self):
        self.lose_peer()
        with patch.object(watch.time, 'sleep',
                          side_effect=lambda _: (self.usb/'3-2/devnum').write_text('5')):
            self.tick(40)
        self.assertEqual(self.flag.read_text(), '1')

    def test_unpowered_or_ambiguous(self):
        self.lose_peer()
        with patch.object(watch, 'set_disabled') as write:
            for start, status in enumerate((0, 1, 0x103, None, 0x111, 0x10100), 1):
                self.status.return_value = status
                self.tick(start * 100, start * 100 + 30)
            write.assert_not_called()

    def test_changed_hub_address_needs_new_hold(self):
        self.lose_peer()
        (self.usb/'3-2/devnum').write_text('3')
        with patch.object(watch, 'set_disabled') as write:
            self.tick(40, 69)
            write.assert_not_called()
            self.tick(70)
            self.assertEqual(write.call_args_list, [call(self.flag, True), call(self.flag, False)])

    def test_wrong_hub(self):
        self.lose_peer()
        (self.usb/'3-2/idProduct').write_text('ffff')
        with patch.object(watch, 'set_disabled') as write:
            self.tick(40, 70)
            write.assert_not_called()

    def test_absent_hub(self):
        self.lose_peer()
        (self.usb/'3-2').rename(self.usb/'removed')
        with patch.object(watch, 'set_disabled') as write:
            self.tick(40, 70)
            write.assert_not_called()

    def test_empty_once_until_ant_returns(self):
        self.status.return_value = 0x100
        self.lose_peer()
        with patch.object(watch, 'set_disabled') as write:
            self.tick(39)
            write.assert_not_called()
            self.tick(40, 50, 80, 340, 640)
            self.assertEqual(write.call_args_list, [call(self.flag, True), call(self.flag, False)])
            (self.usb/'gone').rename(self.usb/'3-2.2')
            (self.fd/'2').symlink_to(NODE)
            self.tick(650)
            (self.usb/'3-2.2').rename(self.usb/'gone')
            self.tick(660, 690)
            self.assertEqual(write.call_count, 4)
        self.assertFalse(self.restarts())

    def test_status_change_resets_hold_and_preserves_cooldown(self):
        self.lose_peer()
        self.status.return_value = 0x100
        with patch.object(watch, 'set_disabled') as write:
            self.tick(40, 69)
            write.assert_not_called()
            self.tick(70)
            self.status.return_value = 0x101
            self.tick(80, 110, 369)
            self.assertEqual(write.call_count, 2)
            self.tick(370)
            self.assertEqual(write.call_count, 4)

    def test_usb3_peer_occupied_or_unreadable(self):
        self.lose_peer()
        peer = self.usb/'4-3:1.0/4-3-port5'
        (self.flag.parent/'peer').symlink_to(peer)
        with patch.object(watch, 'set_disabled') as write:
            self.tick(40, 70)
            peer.mkdir(parents=True)
            (peer/'state').write_text('configured')
            self.tick(80, 110)
            (peer/'state').write_text('not attached')
            self.device('4-3.5', vendor='abcd', number=45)
            self.tick(120, 150)
            write.assert_not_called()
            (self.usb/'4-3.5').rename(self.usb/'old')
            self.tick(160, 190)
            self.assertEqual(write.call_args_list, [call(self.flag, True), call(self.flag, False)])

    def test_recheck_before_retry(self):
        self.lose_peer()
        with patch.object(watch, 'set_disabled') as write:
            self.status.side_effect = [0x101, 0]
            self.tick(40)
            write.assert_not_called()

    def test_root_and_unknown(self):
        self.device('3-3')
        (self.fd/'1').symlink_to(NODE)
        self.tick(0)
        (self.usb/'3-3').rename(self.usb/'lost')
        self.tick(10, 40)
        self.status.assert_not_called()
        self.assertFalse(self.restarts())

    def test_new_boot(self):
        self.lose_peer()
        self.boot.write_text('next')
        with patch.object(watch, 'set_disabled') as write:
            self.tick(50)
            write.assert_not_called()
            self.tick(80)
            self.assertEqual(write.call_count, 2)

    def test_other_device_disarms_port_until_ant_returns(self):
        self.lose_peer()
        self.device(vendor='feed')
        self.tick(40)
        (self.usb/'3-2.2').rename(self.usb/'away')
        with patch.object(watch, 'set_disabled') as write:
            self.tick(50, 80)
            write.assert_not_called()

    def test_missing_flag_or_racing_pid(self):
        self.lose_peer()
        self.flag.unlink()
        with patch.object(watch, 'set_disabled') as write:
            self.tick(40)
            self.flag.write_text('0')
            self.tick(50)
            with patch.object(watch, 'bridge_pid', side_effect=[10, 10, 10, 11]):
                self.tick(80)
            self.tick(90)
            write.assert_not_called()

    def test_deleted_link_and_persist_before_restart(self):
        self.device()
        (self.fd/'1').symlink_to(NODE + ' (deleted)')
        self.tick(0)
        def check(cmd, **kwargs):
            if 'try-restart' in cmd:
                self.assertEqual(json.loads(self.state.read_text())['restart'], 10)
                raise OSError()
            return self.run_cmd.return_value
        self.run_cmd.side_effect = check
        self.tick(10, 20, 30)
        self.assertEqual(len(self.restarts()), 1)

    def test_fresh_handles_cancel_restart(self):
        self.device()
        self.tick(0)
        read = watch.devices

        def refresh():
            if devices.call_count == 2:
                (self.fd/'1').symlink_to(NODE)
            return read()

        with patch.object(watch, 'devices', side_effect=refresh) as devices:
            self.tick(10)
        self.assertFalse(self.restarts())

    def test_units(self):
        service = (MODULE/'dayside-ant-watch.service').read_text()
        timer = (MODULE/'dayside-ant-watch.timer').read_text()
        manifest = (MODULE/'module.yml').read_text()
        for name in ('dayside-ant-watch.timer', 'dayside-ant-watch.service', 'ant_watch.py'):
            self.assertIn(name, manifest)
        for line in ('Type=oneshot', 'StateDirectoryMode=0700', '@RELEASE@/sensor-bridge/ant_watch.py'):
            self.assertIn(line, service)
        for line in ('OnUnitActiveSec=10s', 'AccuracySec=1s'):
            self.assertIn(line, timer)


class Packaged(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.health = Path(tmp.name)
        self.policy = dict(hubs=[dict(id='desk', chain='3-9')], roles=[dict(
            kind='ant-receiver', slots=[dict(id='second', hub='desk', port=3, usbId='0fcf:1009')],
            recovery=dict(actions=['attach'], cooldownSeconds=300))])
        for mock in (patch.object(watch, 'HEALTH', self.health), patch.object(watch, 'save')):
            mock.start()
            self.addCleanup(mock.stop)
        self.state = {}

    def tick(self, now, *sticks, live=(PEER,), pid=10, policy=None):
        """sticks are (port, product, node). True when one was handed to the bridge."""
        inventory = {'3-9': ('1234:0001', 'hub'), **{port: (usb, node) for port, usb, node in sticks}}
        sample = (pid, inventory, {port: node for port, _, node in sticks}, set(live), {})
        with patch.object(watch, 'observe', return_value=sample), patch.object(watch.time, 'time', return_value=now):
            return watch.coordinate(self.state, sample, self.policy if policy is None else policy)

    def test_attaches_a_stick_in_any_port_and_keeps_peer(self):
        stick = ('3-7.1', '0fcf:1008', NODE)
        self.assertFalse(self.tick(1000, stick, ('3-9.4', '0fcf:1008', PEER)))
        self.assertTrue(self.tick(1010, stick, ('3-9.4', '0fcf:1008', PEER)))
        self.assertEqual(json.loads((self.health/'attach.json').read_text()),
                         dict(time=1010000, sticks=[dict(node=NODE, usbId='0fcf:1008')]))
        self.assertEqual(json.loads((self.health/'result.json').read_text())['nodes'], [NODE])
        self.taken()
        self.assertFalse(self.tick(1100, stick))
        self.assertTrue(self.tick(1311, stick))

    def test_moving_twice_is_not_held_back_by_the_first_attach(self):
        self.tick(1000)
        self.assertTrue(self.tick(1010, ('3-9.3', '0fcf:1009', NODE)))
        self.assertTrue(self.tick(1020, ('3-9.1', '0fcf:1009', '/dev/bus/usb/003/036')))
        self.assertEqual(list(self.state['attach_at']), ['/dev/bus/usb/003/036'])

    def asked(self):
        return [stick['node'] for stick in json.loads((self.health/'attach.json').read_text())['sticks']]

    def taken(self):
        """The bridge reads the file, which removes it."""
        (self.health/'attach.json').unlink()

    def press(self, now):
        (self.health/'check.json').write_text(json.dumps(dict(at=now)))

    def test_two_sticks_plugged_in_together_are_handed_over_together(self):
        self.tick(1000, live=())
        self.assertTrue(self.tick(1010, ('3-9.1', '0fcf:1009', NODE), ('3-9.2', '0fcf:1008', PEER), live=()))
        self.assertEqual(self.asked(), [NODE, PEER])

    def test_a_second_stick_does_not_replace_a_request_nobody_read(self):
        first, second = ('3-9.1', '0fcf:1009', NODE), ('3-9.2', '0fcf:1008', PEER)
        self.tick(1000)
        self.tick(1020, first, live=())
        self.assertTrue(self.tick(1021.2, first, second, live=()))
        self.assertEqual(self.asked(), [NODE, PEER])
        # Still unread, so it is repeated with a new time.
        self.assertFalse(self.tick(1031, first, second, live=()))
        self.assertEqual(json.loads((self.health/'attach.json').read_text())['time'], 1031000)
        self.taken()
        self.assertFalse(self.tick(1041, first, second, live=()))
        self.assertFalse((self.health/'attach.json').exists())
        # A stick that has gone is not asked for again.
        self.tick(1400, first, second, live=())
        self.tick(1401, second, live=())
        self.assertEqual(self.asked(), [PEER])

    def test_a_loose_stick_is_left_alone_for_a_while(self):
        self.tick(1000)
        def drop(now, number, port='3-9.3'):
            attached = self.tick(now, (port, '0fcf:1009', f'/dev/bus/usb/003/{number:03d}'))
            (self.health/'attach.json').unlink(missing_ok=True)
            return attached
        self.assertEqual([drop(1010 + n, 40 + n) for n in range(5)], [True, True, True, False, False])
        self.assertTrue(drop(1016, 46, '3-9.1')) # another port is another matter
        self.press(1017)
        self.assertTrue(drop(1018, 47))
        self.assertFalse(drop(1019, 48))
        self.assertTrue(drop(1140, 49))

    def test_a_bridge_that_just_started_opens_its_own_sticks(self):
        self.tick(1000)
        self.assertFalse(self.tick(1010, ('3-9.3', '0fcf:1009', NODE), pid=11))
        self.assertFalse(self.tick(1012, ('3-9.3', '0fcf:1009', NODE), pid=11)) # woken early
        self.press(1013)
        (self.health/'request.json').write_text(json.dumps(dict(at=1013, node=NODE)))
        self.assertFalse(self.tick(1014, ('3-9.3', '0fcf:1009', NODE), pid=11)) # not even for a request
        self.assertTrue(self.tick(1020, ('3-9.3', '0fcf:1009', NODE), pid=11))
        # Nothing asked of the last bridge counts for the next one.
        self.assertFalse(self.tick(1021, ('3-9.3', '0fcf:1009', NODE), pid=12))
        self.assertFalse((self.health/'attach.json').exists())
        self.assertTrue(self.tick(1031, ('3-9.3', '0fcf:1009', NODE), pid=12))

    def test_a_new_stick_is_attached_on_the_first_look(self):
        for now in (1000, 1010, 1020):
            self.tick(now)
        self.assertTrue(self.tick(1021, ('3-9.3', '0fcf:1009', NODE)))

    def test_early_wakes_never_stop_the_timer(self):
        self.assertIn('StartLimitIntervalSec=0', (MODULE/'dayside-ant-watch.service').read_text())

    def test_check_again_gives_every_idle_stick_one_try(self):
        first, second = ('3-9.1', '0fcf:1009', NODE), ('3-9.2', '0fcf:1008', PEER)
        self.tick(1000)
        self.assertTrue(self.tick(1010, first, live=()))
        self.taken()
        self.assertTrue(self.tick(1025, first, second, live=()))
        self.taken()
        self.press(1029)
        # The second was tried four seconds ago and may still be opening.
        self.assertTrue(self.tick(1030, first, second, live=()))
        self.assertEqual(self.asked(), [NODE])
        self.taken()
        self.assertFalse((self.health/'check.json').exists())
        self.assertTrue(self.tick(1040, first, second, live=()))
        self.assertEqual(self.asked(), [PEER])
        self.taken()
        self.assertFalse(self.tick(1055, first, second, live=())) # one try for one press
        self.press(1000)
        self.assertFalse(self.tick(1100, first, second, live=()))

    def test_no_policy_or_no_bridge_attaches_nothing(self):
        stick = ('3-9.3', '0fcf:1009', NODE)
        for now in (1000, 1010):
            self.assertFalse(self.tick(now, stick, policy={}))
        self.assertFalse(watch.coordinate(self.state, None, self.policy))
        self.assertFalse((self.health/'attach.json').exists())


if __name__ == '__main__':
    unittest.main()
