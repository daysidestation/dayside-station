import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "src"))
import hci_disconnects as hci  # noqa: E402


def disconnect(handle, reason, status=0):
    return bytes([0x04, 0x05, 0x04, status, handle & 0xFF, handle >> 8, reason])


class FakeSocket:
    def __init__(self, *packets):
        self.packets = list(packets)

    def recv(self, _size):
        if not self.packets:
            raise BlockingIOError()
        return self.packets.pop(0)


class Parse(unittest.TestCase):
    def test_disconnection_complete(self):
        self.assertEqual(hci.parse_disconnect(disconnect(0x0E01, 0x08)), (0x0E01, 0x08))

    def test_anything_else_is_ignored(self):
        self.assertIsNone(hci.parse_disconnect(b""))
        self.assertIsNone(hci.parse_disconnect(b"\x04\x3e\x04\x00\x01\x00\x08"))
        self.assertIsNone(hci.parse_disconnect(disconnect(1, 0x08, status=2)))

    def test_handle_for_address(self):
        row = bytes([0x01, 0x0E, 0xC7, 0xD7, 0xE2, 0x36, 0xD7, 0xD9, 0x80, 1, 1, 0, 0, 0, 0, 0])
        raw = b"\x00\x00\x01\x00" + row
        self.assertEqual(hci.find_handle(raw, "d9:d7:36:e2:d7:c7"), 0x0E01)
        self.assertIsNone(hci.find_handle(raw, "00:00:00:00:00:01"))


class Watch(unittest.TestCase):
    def test_reason_of_the_links_own_handle(self):
        w = hci.DisconnectWatch(FakeSocket(disconnect(1, 0x13), disconnect(2, 0x08)))
        w.handle = 2
        self.assertEqual(w.reason(), 0x08)

    def test_without_a_handle_one_event_is_ours_and_two_are_unknown(self):
        self.assertEqual(hci.DisconnectWatch(FakeSocket(disconnect(1, 0x3E))).reason(), 0x3E)
        self.assertIsNone(hci.DisconnectWatch(FakeSocket(disconnect(1, 0x3E), disconnect(2, 0x13))).reason())
        self.assertIsNone(hci.DisconnectWatch(FakeSocket()).reason())

    def test_begin_drops_what_an_earlier_link_left(self):
        w = hci.DisconnectWatch(FakeSocket(disconnect(1, 0x13)))
        w.handle = 1
        w.begin()
        self.assertIsNone(w.reason())

    def test_a_dead_socket_is_no_reason_not_an_error(self):
        class Dead:
            def recv(self, _size):
                raise OSError("adapter gone")
        self.assertIsNone(hci.DisconnectWatch(Dead()).reason())

    def test_no_bluetooth_socket_means_no_watch(self):
        def refuse(*_args):
            raise PermissionError()
        self.assertIsNone(hci.open_watch(make_socket=refuse))


if __name__ == "__main__":
    unittest.main()
