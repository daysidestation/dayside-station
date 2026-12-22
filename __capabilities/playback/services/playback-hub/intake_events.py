"""Push for audio intake: BlueZ PropertiesChanged signals -> per-source events.

The watcher listens on the system bus for property changes under each intake
entry's device path (player, transport, device, control), and the Broadcaster
fans the source id out to every subscriber (web.py's SSE clients) after a
short debounce, so one play/pause burst (Position, Status, Position within
~50 ms) becomes one event.

Pure helpers need no D-Bus; dbus/gi are imported only by start_dbus_watcher.
"""
import queue
import threading
import time

RELEVANT = {
    "org.bluez.MediaPlayer1": {"Status", "Track", "Position"},
    "org.bluez.MediaTransport1": {"State"},
    "org.bluez.Device1": {"Connected"},
    "org.bluez.MediaControl1": {"Player", "Connected"},
}


def source_for_path(entries, path):
    """The id of the entry whose device_path is `path` or an ancestor of it."""
    if not path:
        return None
    path = str(path)
    for e in entries or []:
        dev = e.get("device_path")
        if dev and (path == dev or path.startswith(dev + "/")):
            return e["id"]
    return None


def relevant(interface, changed_keys):
    """True when a change to these properties can change the state view."""
    wanted = RELEVANT.get(str(interface))
    return bool(wanted) and any(str(k) in wanted for k in changed_keys or ())


def position_only(interface, changed_keys):
    """True when the only relevant change is a player's Position."""
    keys = {str(k) for k in changed_keys or ()} & RELEVANT.get(str(interface), set())
    return str(interface) == "org.bluez.MediaPlayer1" and keys == {"Position"}


class Broadcaster:
    """Thread-safe fan-out of source ids to subscriber queues.

    notify() opens a debounce window per source and the id is emitted once
    when it closes. The window depends on what changed: Position-only
    updates (the phone sends them every few hundred ms while playing) wait
    `position_debounce_s`; anything else (Status, Track, State, Connected,
    Player) waits `debounce_s`, and pulls in a pending Position window, so a
    status change is never held back by one. A notify never pushes a pending
    deadline later. Fixed windows, not trailing ones: latency is bounded
    even if signals keep coming. Subscribers read the current state when
    they handle the event, so changes inside the window are included.

    Queues are bounded; a full queue drops its oldest id so a slow client
    never blocks the D-Bus thread."""

    def __init__(self, debounce_s=0.15, position_debounce_s=1.0, maxsize=64,
                 timer=threading.Timer, clock=time.monotonic):
        self.debounce_s = debounce_s
        self.position_debounce_s = position_debounce_s
        self.maxsize = maxsize
        self._timer = timer
        self._clock = clock
        self._lock = threading.Lock()
        self._subs = []
        self._pending = {}  # source id -> (timer, deadline, token)

    def subscribe(self):
        q = queue.Queue(maxsize=self.maxsize)
        with self._lock:
            self._subs.append(q)
        return q

    def unsubscribe(self, q):
        with self._lock:
            if q in self._subs:
                self._subs.remove(q)

    def subscriber_count(self):
        with self._lock:
            return len(self._subs)

    def notify(self, source_id, position_only=False):
        window = self.position_debounce_s if position_only else self.debounce_s
        with self._lock:
            deadline = self._clock() + window
            pending = self._pending.get(source_id)
            if pending is not None:
                if deadline >= pending[1]:
                    return  # the open window closes sooner; it covers this
                pending[0].cancel()
            token = object()  # tells this window from a cancelled one
            t = self._timer(window, self._emit, (source_id, token))
            t.daemon = True
            self._pending[source_id] = (t, deadline, token)
        t.start()

    def _emit(self, source_id, token):
        with self._lock:
            pending = self._pending.get(source_id)
            if pending is None or pending[2] is not token:
                return  # a cancelled timer that fired anyway
            del self._pending[source_id]
            subs = list(self._subs)
        for q in subs:
            _put_drop_oldest(q, source_id)


def _put_drop_oldest(q, item):
    for _ in range(3):  # a consumer can race us; give up rather than spin
        try:
            q.put_nowait(item)
            return
        except queue.Full:
            try:
                q.get_nowait()
            except queue.Empty:
                pass


def _import_dbus():
    import dbus
    from dbus.mainloop.glib import DBusGMainLoop
    from gi.repository import GLib
    return dbus, DBusGMainLoop, GLib


def _connect(dbus, DBusGMainLoop):
    """A private system-bus connection on its own GLib main-loop integration.

    Never the shared bus and never a process-wide default main loop:
    slot_link.py opens and closes private SystemBus connections from request
    threads, and with a default loop set those attach to this watcher's loop;
    libdbus then _exit()s the whole process (status 1, no traceback) when the
    shared connection drops. A private connection with exit-on-disconnect off
    keeps a bus problem inside this watcher."""
    bus = dbus.SystemBus(private=True, mainloop=DBusGMainLoop())
    bus.set_exit_on_disconnect(False)
    return bus


def start_dbus_watcher(get_entries, broadcaster, log=print, importer=_import_dbus,
                       thread_factory=threading.Thread, sleep=time.sleep, max_restarts=1000):
    """Watch BlueZ PropertiesChanged on the system bus in a daemon thread.

    Returns the thread, or None when dbus/gi or the system bus is unavailable
    at start (logged once; the hub works without push and the backend keeps
    polling). Each attempt connects, adds the receiver and runs a GLib main
    loop until the bus disconnects or the loop dies; then the connection is
    closed and, after 5 s, the next attempt reconnects (at most
    `max_restarts` attempts)."""
    try:
        dbus, DBusGMainLoop, GLib = importer()
        first = _connect(dbus, DBusGMainLoop)
    except Exception as err:
        log("intake.events.unavailable %s" % err)
        return None

    def on_changed(interface, changed, invalidated, path=None):
        try:
            keys = list(changed or {}) + list(invalidated or [])
            if not relevant(interface, keys):
                return
            sid = source_for_path(get_entries(), path)
            if sid:
                broadcaster.notify(sid, position_only=position_only(interface, keys))
        except Exception as err:
            log("intake.events.handler.failed %s" % err)

    def attempt(bus):
        loop = GLib.MainLoop()
        dropped = []

        def on_disconnect(_conn):
            dropped.append(True)
            loop.quit()

        bus.call_on_disconnection(on_disconnect)
        bus.add_signal_receiver(on_changed, signal_name="PropertiesChanged",
                                dbus_interface="org.freedesktop.DBus.Properties",
                                bus_name="org.bluez", path_keyword="path")
        loop.run()
        log("intake.events.bus.disconnected" if dropped else "intake.events.loop.exited")

    def run():
        bus = first
        for _ in range(max_restarts):
            try:
                if bus is None:
                    try:
                        bus = _connect(dbus, DBusGMainLoop)
                    except Exception as err:
                        log("intake.events.connect.failed %s" % err)
                if bus is not None:
                    attempt(bus)
            except Exception as err:
                log("intake.events.loop.failed %s" % err)
            finally:
                if bus is not None:
                    try:
                        bus.close()
                    except Exception:
                        pass
                bus = None
            sleep(5)
        log("intake.events.loop.gave_up")

    t = thread_factory(target=run, name="intake-events", daemon=True)
    t.start()
    return t
