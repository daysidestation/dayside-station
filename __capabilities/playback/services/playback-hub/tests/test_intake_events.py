#!/usr/bin/env python3
"""intake_events.py: path -> source mapping, signal filter, the debounced
fan-out, and the D-Bus watcher behind fake modules (no real D-Bus).

Run: python3 tests/test_intake_events.py
"""
import queue
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import intake  # noqa: E402
import intake_events as ev  # noqa: E402

FAILS = []
def check(cond, msg):
    print(("ok   " if cond else "FAIL ") + msg)
    if not cond:
        FAILS.append(msg)


ENTRIES = intake.read_entries({"intake": [
    {"id": "kc-s24", "mac": "DC:69:E2:E5:AB:E8", "controller": "hci8"},
    {"id": "other", "mac": "11:22:33:44:55:66", "controller": "hci9"},
]})
DEV = "/org/bluez/hci8/dev_DC_69_E2_E5_AB_E8"

# --- source_for_path ---
check(ev.source_for_path(ENTRIES, DEV) == "kc-s24", "device path itself")
check(ev.source_for_path(ENTRIES, DEV + "/player0") == "kc-s24", "player under device")
check(ev.source_for_path(ENTRIES, DEV + "/sep3/fd27") == "kc-s24", "transport under device")
check(ev.source_for_path(ENTRIES, "/org/bluez/hci9/dev_11_22_33_44_55_66/player1") == "other",
      "second entry on another controller")
check(ev.source_for_path(ENTRIES, "/org/bluez/hci8/dev_AA_BB_CC_DD_EE_FF/player0") is None,
      "another device on the same controller")
check(ev.source_for_path(ENTRIES, "/org/bluez/hci9/dev_DC_69_E2_E5_AB_E8/player0") is None,
      "same MAC on a different controller is not the entry")
check(ev.source_for_path(ENTRIES, DEV + "X/player0") is None, "prefix trap: dev_X vs dev_XY")
check(ev.source_for_path(ENTRIES, "/org/bluez/hci8") is None, "controller path")
check(ev.source_for_path(ENTRIES, None) is None, "no path")
check(ev.source_for_path([], DEV) is None, "no entries")

# --- relevant ---
check(ev.relevant("org.bluez.MediaPlayer1", ["Status"]), "player Status")
check(ev.relevant("org.bluez.MediaPlayer1", ["Position"]), "player Position")
check(ev.relevant("org.bluez.MediaPlayer1", ["Track"]), "player Track")
check(not ev.relevant("org.bluez.MediaPlayer1", ["Shuffle", "Repeat"]), "player Shuffle/Repeat ignored")
check(ev.relevant("org.bluez.MediaTransport1", ["State"]), "transport State")
check(not ev.relevant("org.bluez.MediaTransport1", ["Volume"]), "transport Volume ignored")
check(ev.relevant("org.bluez.Device1", ["RSSI", "Connected"]), "device Connected among others")
check(not ev.relevant("org.bluez.Device1", ["RSSI"]), "device RSSI ignored")
check(ev.relevant("org.bluez.MediaControl1", ["Player"]), "control Player")
check(ev.relevant("org.bluez.MediaControl1", ["Connected"]), "control Connected")
check(not ev.relevant("org.bluez.Adapter1", ["Connected"]), "other interface ignored")
check(not ev.relevant("org.bluez.MediaPlayer1", []), "no keys")


# --- Broadcaster ---
class FakeTimer:
    """threading.Timer stand-in: records itself; the test fires it."""
    made = []

    def __init__(self, interval, fn, args=()):
        self.interval, self.fn, self.args = interval, fn, args
        self.started = False
        self.cancelled = False
        self.daemon = False
        FakeTimer.made.append(self)

    def start(self):
        self.started = True

    def cancel(self):
        self.cancelled = True

    def fire(self):
        self.fn(*self.args)


def drain(q):
    out = []
    while True:
        try:
            out.append(q.get_nowait())
        except queue.Empty:
            return out


FakeTimer.made = []
b = ev.Broadcaster(debounce_s=0.15, timer=FakeTimer)
q1, q2 = b.subscribe(), b.subscribe()
for _ in range(3):
    b.notify("kc-s24")
check(len(FakeTimer.made) == 1, f"burst of 3 -> one timer ({len(FakeTimer.made)})")
t = FakeTimer.made[0]
check(t.started and t.daemon and t.interval == 0.15, "timer started, daemon, debounce interval")
check(drain(q1) == [] and drain(q2) == [], "nothing emitted before the window closes")
t.fire()
check(drain(q1) == ["kc-s24"] and drain(q2) == ["kc-s24"], "one event fanned out to both subscribers")
b.notify("kc-s24")
check(len(FakeTimer.made) == 2, "a notify after the window opens a new one")
FakeTimer.made[1].fire()
check(drain(q1) == ["kc-s24"], "second window emits again")

FakeTimer.made = []
b.notify("kc-s24")
b.notify("other")
b.notify("other")
check(len(FakeTimer.made) == 2, "two sources -> two windows, not coalesced together")
for tm in FakeTimer.made:
    tm.fire()
check(sorted(drain(q1)) == ["kc-s24", "other"], "both sources emitted")
drain(q2)

b.unsubscribe(q2)
b.unsubscribe(q2)  # twice is harmless
FakeTimer.made = []
b.notify("kc-s24")
FakeTimer.made[0].fire()
check(drain(q2) == [] and drain(q1) == ["kc-s24"], "unsubscribed queue gets nothing")
check(b.subscriber_count() == 1, "one subscriber left")

small = ev.Broadcaster(maxsize=2, timer=FakeTimer)
qs = small.subscribe()
for sid in ("a", "b", "c"):
    FakeTimer.made = []
    small.notify(sid)
    FakeTimer.made[0].fire()
check(drain(qs) == ["b", "c"], "full queue drops the oldest")

# a real timer works too (end to end, short debounce)
real = ev.Broadcaster(debounce_s=0.01)
rq = real.subscribe()
real.notify("kc-s24")
real.notify("kc-s24")
got = rq.get(timeout=2)
check(got == "kc-s24", "real timer emits")
try:
    extra = rq.get(timeout=0.1)
except queue.Empty:
    extra = None
check(extra is None, "real timer coalesced the burst")


# --- what changed sets the window ---
class Clock:
    def __init__(self):
        self.t = 100.0

    def __call__(self):
        return self.t


def live(timers):
    return [t for t in timers if not t.cancelled]


clk = Clock()
FakeTimer.made = []
b = ev.Broadcaster(debounce_s=0.15, position_debounce_s=1.0, timer=FakeTimer, clock=clk)
q = b.subscribe()
# Position-only updates every 0.3 s across 0.9 s -> one window, one event
for i in range(4):
    clk.t = 100.0 + 0.3 * i
    b.notify("kc-s24", position_only=True)
check(len(FakeTimer.made) == 1 and FakeTimer.made[0].interval == 1.0,
      f"Position-only burst over 0.9 s -> one 1.0 s window {[t.interval for t in FakeTimer.made]}")
check(drain(q) == [], "nothing before the Position window closes")
FakeTimer.made[0].fire()
check(drain(q) == ["kc-s24"], "Position burst -> one event")

# Status during a pending Position window: emitted within 0.15 s
FakeTimer.made = []
clk.t = 200.0
b.notify("kc-s24", position_only=True)
clk.t = 200.2
b.notify("kc-s24")  # Status
pos_t = FakeTimer.made[0]
check(pos_t.cancelled, "pending Position window cancelled")
fast = live(FakeTimer.made)
check(len(fast) == 1 and fast[0].interval == 0.15 and fast[0].started,
      f"Status re-arms at 0.15 s {[(t.interval, t.cancelled) for t in FakeTimer.made]}")
pos_t.fire()  # a cancelled timer that fires anyway (race) emits nothing
check(drain(q) == [], "stale Position timer emits nothing")
fast[0].fire()
check(drain(q) == ["kc-s24"], "Status emitted from the short window")
# more Position after that opens a fresh slow window
clk.t = 200.4
b.notify("kc-s24", position_only=True)
check(FakeTimer.made[-1].interval == 1.0 and not FakeTimer.made[-1].cancelled, "fresh Position window")
FakeTimer.made[-1].fire()
drain(q)

# Position inside a pending Status window does not stretch it
FakeTimer.made = []
clk.t = 300.0
b.notify("kc-s24")
clk.t = 300.05
b.notify("kc-s24", position_only=True)
check(len(FakeTimer.made) == 1 and not FakeTimer.made[0].cancelled and FakeTimer.made[0].interval == 0.15,
      "Position during a Status window keeps the short window")
# a Status during a Status window keeps the earlier deadline
clk.t = 300.1
b.notify("kc-s24")
check(len(FakeTimer.made) == 1, "Status during Status window absorbed")
FakeTimer.made[0].fire()
check(drain(q) == ["kc-s24"], "one event")

# two sources independent
FakeTimer.made = []
clk.t = 400.0
b.notify("kc-s24", position_only=True)
b.notify("other")
check(len(FakeTimer.made) == 2 and not any(t.cancelled for t in FakeTimer.made),
      "a Status on one source leaves the other's Position window alone")
byint = {t.interval: t for t in FakeTimer.made}
byint[0.15].fire()
check(drain(q) == ["other"], "fast source emitted alone")
byint[1.0].fire()
check(drain(q) == ["kc-s24"], "slow source emitted on its own window")


# --- start_dbus_watcher ---
logs = []
def failing_importer():
    raise ImportError("No module named 'dbus'")

res = ev.start_dbus_watcher(lambda: ENTRIES, ev.Broadcaster(timer=FakeTimer),
                            log=logs.append, importer=failing_importer)
check(res is None, "import failure -> None")
check(len(logs) == 1 and logs[0].startswith("intake.events.unavailable ") and "dbus" in logs[0],
      f"one unavailable log {logs}")


CURRENT = {"bus": None}


class FakeBus:
    def __init__(self, name):
        self.name = name
        self.receivers = []
        self.exit_on_disconnect = []
        self.on_disconnect = []
        self.closed = False

    def set_exit_on_disconnect(self, v):
        self.exit_on_disconnect.append(v)

    def add_signal_receiver(self, handler, **kw):
        self.receivers.append((handler, kw))

    def call_on_disconnection(self, cb):
        self.on_disconnect.append(cb)

    def close(self):
        self.closed = True


class FakeDbus:
    """SystemBus() follows a script: a FakeBus is returned, an Exception raised."""

    def __init__(self, script):
        self.script = list(script)
        self.calls = []

    def SystemBus(self, **kw):
        self.calls.append(kw)
        item = self.script.pop(0)
        if isinstance(item, Exception):
            raise item
        CURRENT["bus"] = item
        return item


MAINLOOP_MARK = object()
mainloop_calls = []
def FakeDBusGMainLoop(*a, **kw):
    mainloop_calls.append((a, kw))
    return MAINLOOP_MARK


class FakeLoop:
    """run() follows a script: "disconnect" fires the bus's disconnection
    callback (which must quit the loop), "die" raises."""
    script = []
    quits = 0

    def run(self):
        step = FakeLoop.script.pop(0)
        if step == "die":
            raise RuntimeError("loop died")
        if step == "disconnect":
            for cb in CURRENT["bus"].on_disconnect:
                cb(CURRENT["bus"])

    def quit(self):
        FakeLoop.quits += 1


class FakeGLib:
    MainLoop = FakeLoop


class SyncThread:
    def __init__(self, target, name=None, daemon=None):
        self.target, self.daemon = target, daemon

    def start(self):
        self.target()


notified = []
flags = []
class SpyBroadcaster:
    def notify(self, sid, position_only=False):
        notified.append(sid)
        flags.append(position_only)


# bus unavailable at start: logged once, no thread
logs = []
fd = FakeDbus([RuntimeError("no system bus")])
res = ev.start_dbus_watcher(lambda: ENTRIES, ev.Broadcaster(timer=FakeTimer), log=logs.append,
                            importer=lambda: (fd, FakeDBusGMainLoop, FakeGLib), thread_factory=SyncThread)
check(res is None and logs == ["intake.events.unavailable no system bus"], f"bus unavailable -> None, logged {logs}")

# run 1: bus1, phone signals, bus disconnects -> reconnect
# run 2: connect fails -> retried
# run 3: bus2, the loop dies -> retried; then bounded
bus1, bus2 = FakeBus("bus1"), FakeBus("bus2")
fd = FakeDbus([bus1, RuntimeError("bus gone"), bus2])
FakeLoop.script = ["disconnect", "die"]
mainloop_calls.clear()
logs, sleeps = [], []
res = ev.start_dbus_watcher(lambda: ENTRIES, SpyBroadcaster(), log=logs.append,
                            importer=lambda: (fd, FakeDBusGMainLoop, FakeGLib),
                            thread_factory=SyncThread, sleep=sleeps.append, max_restarts=3)
check(res is not None and res.daemon is True, "watcher thread returned, daemon")
check(mainloop_calls and all("set_as_default" not in kw and not a for a, kw in mainloop_calls),
      f"DBusGMainLoop never set as the process default {mainloop_calls}")
check(len(fd.calls) == 3 and all(kw == {"private": True, "mainloop": MAINLOOP_MARK} for kw in fd.calls),
      f"private connection with an explicit mainloop, every attempt {fd.calls}")
check(bus1.exit_on_disconnect == [False] and bus2.exit_on_disconnect == [False],
      "exit on disconnect turned off on every connection")
check(len(bus1.on_disconnect) == 1 and len(bus2.on_disconnect) == 1, "disconnection watched on every connection")
check(FakeLoop.quits == 1, f"disconnection quits the loop ({FakeLoop.quits})")
check(len(bus1.receivers) == 1 and len(bus2.receivers) == 1, "receiver re-added after reconnect")
check(bus1.closed and bus2.closed, "connections closed before retrying")
check(logs == ["intake.events.bus.disconnected", "intake.events.connect.failed bus gone",
               "intake.events.loop.failed loop died", "intake.events.loop.gave_up"], f"log sequence {logs}")
check(sleeps == [5, 5, 5], f"5 s between attempts {sleeps}")

handler, kw = bus1.receivers[0]
check(kw == {"signal_name": "PropertiesChanged", "dbus_interface": "org.freedesktop.DBus.Properties",
             "bus_name": "org.bluez", "path_keyword": "path"}, f"receiver filter {kw}")
handler("org.bluez.MediaPlayer1", {"Status": "paused"}, [], path=DEV + "/player0")
handler("org.bluez.MediaTransport1", {"State": "idle"}, [], path=DEV + "/sep3/fd27")
handler("org.bluez.Device1", {"Connected": False}, [], path="/org/bluez/hci9/dev_11_22_33_44_55_66")
handler("org.bluez.MediaPlayer1", {"Shuffle": "off"}, [], path=DEV + "/player0")
handler("org.bluez.MediaPlayer1", {"Status": "paused"}, [], path="/org/bluez/hci8/dev_AA_BB_CC_DD_EE_FF/player0")
handler("org.bluez.MediaPlayer1", {}, ["Track"], path=DEV + "/player0")
check(notified == ["kc-s24", "kc-s24", "other", "kc-s24"], f"handler maps and filters {notified}")
check(flags == [False, False, False, False], f"non-Position changes are not position_only {flags}")
notified.clear(); flags.clear()
handler("org.bluez.MediaPlayer1", {"Position": 1}, [], path=DEV + "/player0")
handler("org.bluez.MediaPlayer1", {"Position": 2, "Shuffle": "off"}, [], path=DEV + "/player0")
handler("org.bluez.MediaPlayer1", {"Position": 3, "Status": "playing"}, [], path=DEV + "/player0")
check(flags == [True, True, False], f"position_only only when Position is the only relevant key {flags}")

# a loop that returns without a disconnection is logged as exited
bus3 = FakeBus("bus3")
FakeLoop.script = ["return"]
logs3 = []
ev.start_dbus_watcher(lambda: ENTRIES, SpyBroadcaster(), log=logs3.append,
                      importer=lambda: (FakeDbus([bus3]), FakeDBusGMainLoop, FakeGLib),
                      thread_factory=SyncThread, sleep=lambda s: None, max_restarts=1)
check(logs3 == ["intake.events.loop.exited", "intake.events.loop.gave_up"], f"plain exit logged {logs3}")


def boom():
    raise RuntimeError("config broken")

bus4 = FakeBus("bus4")
FakeLoop.script = ["return"]
logs4 = []
ev.start_dbus_watcher(boom, SpyBroadcaster(), log=logs4.append,
                      importer=lambda: (FakeDbus([bus4]), FakeDBusGMainLoop, FakeGLib),
                      thread_factory=SyncThread, sleep=lambda s: None, max_restarts=1)
bus4.receivers[0][0]("org.bluez.MediaPlayer1", {"Status": "paused"}, [], path=DEV + "/player0")
check(any(l.startswith("intake.events.handler.failed config broken") for l in logs4),
      f"handler error logged, not raised {logs4}")

print("\n%d failure(s)" % len(FAILS))
sys.exit(1 if FAILS else 0)
