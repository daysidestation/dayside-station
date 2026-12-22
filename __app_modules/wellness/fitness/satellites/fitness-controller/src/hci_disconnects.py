"""Why a Bluetooth link ended, as the radio reported it.

BlueZ and bleak only say that a device disconnected. The adapter says why, in
the HCI Disconnection Complete event: 0x08 the signal was lost, 0x13 the
device hung up, 0x16 this host hung up, 0x3e the link never got established.

Listen-only: a raw HCI socket filtered to that one event. Nothing is sent to
the adapter. Without the socket (no privilege, no adapter, not Linux) there is
no watch and links are logged without a reason.
"""
import fcntl
import socket
import struct

HCI_EVENT_PKT = 0x04
EVT_DISCONN_COMPLETE = 0x05
SOL_HCI = 0
HCI_FILTER = 2
HCIGETCONNLIST = 0x800448D4
MAX_CONNECTIONS = 16
CONN_INFO_SIZE = 16


def parse_disconnect(packet):
    """(handle, reason) of a completed disconnection, or None for anything else."""
    if len(packet) < 7 or packet[0] != HCI_EVENT_PKT or packet[1] != EVT_DISCONN_COMPLETE or packet[3] != 0:
        return None
    return packet[4] | (packet[5] << 8), packet[6]


def find_handle(raw, address):
    """The connection handle of `address` in a HCIGETCONNLIST reply, or None."""
    wanted = bytes.fromhex(address.replace(":", ""))[::-1]
    count = struct.unpack_from("<H", raw, 2)[0]
    for i in range(count):
        at = 4 + i * CONN_INFO_SIZE
        if bytes(raw[at + 2:at + 8]) == wanted:
            return struct.unpack_from("<H", raw, at)[0]
    return None


class DisconnectWatch:
    def __init__(self, sock, adapter=0):
        self.sock = sock
        self.adapter = adapter
        self.handle = None
        self.seen = []

    def _drain(self):
        try:
            while True:
                packet = self.sock.recv(260)
                if not packet:
                    return
                event = parse_disconnect(packet)
                if event:
                    self.seen.append(event)
        except OSError:  # BlockingIOError: nothing more; anything else: no reason to give
            pass

    def begin(self):
        """A new link attempt: forget earlier links."""
        self._drain()
        self.seen = []
        self.handle = None

    def locate(self, address):
        """Once connected, learn the link's handle so another device's drop is never taken for it."""
        try:
            raw = bytearray(struct.pack("<HH", self.adapter, MAX_CONNECTIONS) + bytes(MAX_CONNECTIONS * CONN_INFO_SIZE))
            fcntl.ioctl(self.sock.fileno(), HCIGETCONNLIST, raw)
            self.handle = find_handle(raw, address)
        except (OSError, ValueError):
            self.handle = None

    def reason(self):
        """This link's reason code. A link that failed before its handle was
        known gets one only when a single disconnection was seen meanwhile."""
        self._drain()
        if self.handle is not None:
            return next((reason for handle, reason in self.seen if handle == self.handle), None)
        return self.seen[0][1] if len(self.seen) == 1 else None


def _hci_socket(adapter):
    sock = socket.socket(socket.AF_BLUETOOTH, socket.SOCK_RAW, socket.BTPROTO_HCI)
    sock.setsockopt(SOL_HCI, HCI_FILTER, struct.pack("<IIIHxx", 1 << HCI_EVENT_PKT, 1 << EVT_DISCONN_COMPLETE, 0, 0))
    sock.bind((adapter,))
    sock.setblocking(False)
    return sock


def open_watch(adapter=0, make_socket=_hci_socket):
    """A watch, or None when this host cannot give one. Never raises."""
    try:
        return DisconnectWatch(make_socket(adapter), adapter)
    except Exception:
        return None
