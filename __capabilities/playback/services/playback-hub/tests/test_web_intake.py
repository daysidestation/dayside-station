#!/usr/bin/env python3
"""web.py intake API: list, state, command, the live MP3 stream and routing.

Stdlib + the project's own web module only. No HTTP server is started: the
handler is built with Handler.__new__ and its I/O methods are replaced, so the
tests call the route methods directly. intake's D-Bus calls and the stream
process are replaced with fakes.

Run: python3 tests/test_web_intake.py
"""
import signal
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import web  # noqa: E402

FAILED = 0
RAN = 0


def check(cond, msg):
    global FAILED, RAN
    RAN += 1
    if not cond:
        FAILED += 1
        print(f"  FAIL: {msg}")


DOC = {"intake": [{"id": "kc-s24", "name": "KC's S24",
                   "mac": "DC:69:E2:E5:AB:E8", "controller": "hci8"}]}
STATE = {"status": "playing", "position_ms": 1000,
         "track": {"title": "T", "artist": "A", "album": "B", "duration_ms": 5000}}


class Harness:
    def __init__(self, body=None, connected=True, accept=True):
        self.answers = []
        self.commands = []
        self.body = body
        self.connected = connected
        self.accept = accept
        h = web.Handler.__new__(web.Handler)
        h._read_body = lambda: self.body
        h._json = lambda data, status=200: self.answers.append((data, status))
        self.h = h

    def send_command(self, entry, command):
        self.commands.append((entry["id"], command))
        return self.accept

    def read_state(self, entry):
        self.state_reads += 1
        return STATE

    def __enter__(self):
        self.state_reads = 0
        self._saved = (web._load_config_doc, web.intake.read_state,
                       web.intake.is_connected, web.intake.send_command)
        web._load_config_doc = lambda: DOC
        web.intake.read_state = self.read_state
        web.intake.is_connected = lambda entry: self.connected
        web.intake.send_command = self.send_command
        return self

    def __exit__(self, *a):
        (web._load_config_doc, web.intake.read_state,
         web.intake.is_connected, web.intake.send_command) = self._saved

    def last(self):
        return self.answers[-1]


# --- list ---------------------------------------------------------------------
with Harness(connected=False) as t:
    t.h._intake_list()
    data, status = t.last()
    check(status == 200, f"list 200 {t.last()}")
    srcs = data.get("sources")
    check(isinstance(srcs, list) and len(srcs) == 1, f"one source {data}")
    s = srcs[0]
    check(s["id"] == "kc-s24" and s["name"] == "KC's S24", f"id and name {s}")
    check(s["state"] is None and t.state_reads == 0, "disconnected -> state None, read_state not called")
    check(s["connected"] is False, "connected from is_connected")
with Harness(connected=True) as t:
    t.h._intake_list()
    s = t.last()[0]["sources"][0]
    check(s["state"] == STATE and t.state_reads == 1, "connected -> state from read_state")
    check(isinstance(s["sampled_at"], int) and s["sampled_at"] > 1_600_000_000_000, f"sampled_at ms {s}")
    check(set(s) == {"id", "name", "connected", "state", "sampled_at"}, f"view keys {set(s)}")

# --- state --------------------------------------------------------------------
with Harness() as t:
    t.h._intake_state("kc-s24")
    data, status = t.last()
    check(status == 200 and data["id"] == "kc-s24" and data["connected"] is True
          and data["state"] == STATE, f"state view {t.last()}")
    t.h._intake_state("nope")
    check(t.last() == ({"ok": False, "error": "unknown intake source"}, 404), f"state unknown 404 {t.last()}")

# --- command ------------------------------------------------------------------
with Harness(body={"command": "pause"}) as t:
    t.h._intake_command("kc-s24")
    check(t.last() == ({"ok": True}, 200), f"command ok {t.last()}")
    check(t.commands == [("kc-s24", "pause")], f"fake saw pause {t.commands}")
for body in ({"command": "bogus"}, {}, None, ["pause"], "pause", {"command": None}, {"command": ["pause"]}):
    with Harness(body=body) as t:
        t.h._intake_command("kc-s24")
        check(t.last() == ({"ok": False, "error": "unknown command"}, 400) and t.commands == [],
              f"command body {body!r} -> 400, no call: {t.last()} {t.commands}")
with Harness(body={"command": "next"}, accept=False) as t:
    t.h._intake_command("kc-s24")
    check(t.last() == ({"ok": False, "error": "phone did not accept the command"}, 502), f"refused 502 {t.last()}")
with Harness(body={"command": "pause"}) as t:
    t.h._intake_command("nope")
    check(t.last()[1] == 404 and t.commands == [], f"command unknown 404 {t.last()}")
# invalid JSON in the request body: treated as no command
with Harness() as t:
    del t.h._read_body
    t.h.headers = {"Content-Length": "5"}
    t.h.rfile = __import__("io").BytesIO(b"{bad!")
    t.h._intake_command("kc-s24")
    check(t.last() == ({"ok": False, "error": "unknown command"}, 400) and t.commands == [],
          f"invalid JSON -> 400 {t.last()}")


# --- stream -------------------------------------------------------------------
class FakeStdout:
    def __init__(self, chunks):
        self.chunks = list(chunks)

    def read1(self, n):
        return self.chunks.pop(0) if self.chunks else b""


class FakeProc:
    pid = 4242

    def __init__(self, chunks):
        self.stdout = FakeStdout(chunks)
        self.waited = False

    def wait(self, timeout=None):
        self.waited = True
        return 0


class Wfile:
    def __init__(self, fail_after=None):
        self.data = b""
        self.writes = 0
        self.fail_after = fail_after

    def write(self, b):
        if self.fail_after is not None and self.writes >= self.fail_after:
            raise BrokenPipeError()
        self.writes += 1
        self.data += b


def run_stream(iid, chunks, fail_after=None, popen_error=None):
    spawned, killed, headers, codes = [], [], [], []
    proc = FakeProc(chunks)

    def popen(argv, **kw):
        spawned.append((argv, kw))
        if popen_error:
            raise popen_error
        return proc

    saved = (web._popen, web.os.killpg)
    web._popen = popen
    web.os.killpg = lambda pid, sig: killed.append((pid, sig))
    try:
        with Harness() as t:
            h = t.h
            h.wfile = Wfile(fail_after)
            h.send_response = lambda code: codes.append(code)
            h.send_header = lambda k, v: headers.append((k, v))
            h.end_headers = lambda: None
            h._intake_stream(iid)
            return dict(spawned=spawned, killed=killed, headers=headers, codes=codes,
                        data=h.wfile.data, proc=proc, answers=t.answers)
    finally:
        web._popen, web.os.killpg = saved


r = run_stream("kc-s24", [b"ID3", b"abc", b"def"])
check(r["codes"] == [200], f"stream 200 {r['codes']}")
check(("Content-Type", "audio/mpeg") in r["headers"], f"audio/mpeg {r['headers']}")
check(("Cache-Control", "no-store") in r["headers"], f"no-store {r['headers']}")
check(r["data"] == b"ID3abcdef", f"stream bytes copied {r['data']!r}")
check(len(r["spawned"]) == 1, "one process")
argv, kw = r["spawned"][0]
check(argv == web.intake.stream_argv(web.intake.read_entries(DOC)[0]), f"stream argv {argv}")
check(kw.get("start_new_session") is True, "own process group")
check(r["killed"] == [(4242, signal.SIGKILL)], f"group killed on EOF {r['killed']}")
check(r["proc"].waited, "process reaped")

r = run_stream("kc-s24", [b"a", b"b", b"c"], fail_after=1)
check(r["data"] == b"a", f"stopped at disconnect {r['data']!r}")
check(r["killed"] == [(4242, signal.SIGKILL)], f"group killed on BrokenPipe {r['killed']}")
check(r["proc"].waited, "process reaped after disconnect")

r = run_stream("nope", [b"x"])
check(r["spawned"] == [] and r["killed"] == [], "unknown id -> no process")
check(r["answers"] == [({"ok": False, "error": "unknown intake source"}, 404)], f"stream unknown 404 {r['answers']}")

r = run_stream("kc-s24", [])
check(r["codes"] == [] and r["headers"] == [], f"empty pipeline: no headers sent {r['codes']}")
check(r["answers"] == [({"ok": False, "error": "no audio from intake"}, 503)], f"empty pipeline -> 503 {r['answers']}")
check(r["killed"] == [(4242, signal.SIGKILL)] and r["proc"].waited, f"empty pipeline: group killed {r['killed']}")

r = run_stream("kc-s24", [b"x"], popen_error=OSError("no sh"))
check(r["answers"] == [({"ok": False, "error": "stream failed to start"}, 500)], f"spawn fails -> 500 {r['answers']}")
check(r["killed"] == [] and r["codes"] == [], "spawn fails -> nothing to kill, no headers")

# --- events (SSE) -------------------------------------------------------------
import json as _json  # noqa: E402
import queue as _queue  # noqa: E402


class ScriptQueue:
    """Subscriber queue stand-in: get() returns the script's items in order;
    "EMPTY" raises queue.Empty (the 15 s timeout)."""

    def __init__(self, script):
        self.script = list(script)
        self.timeouts = []

    def get(self, timeout=None):
        self.timeouts.append(timeout)
        item = self.script.pop(0) if self.script else "EMPTY"
        if item == "EMPTY":
            raise _queue.Empty()
        return item


class FakeBroadcaster:
    def __init__(self, q):
        self.q = q
        self.unsubscribed = []

    def subscribe(self):
        return self.q

    def unsubscribe(self, q):
        self.unsubscribed.append(q)


class SseWfile(Wfile):
    def __init__(self, fail_after=None):
        super().__init__(fail_after)
        self.flushes = 0

    def flush(self):
        self.flushes += 1


def run_events(script, fail_after, error=BrokenPipeError):
    q = ScriptQueue(script)
    fb = FakeBroadcaster(q)
    headers, codes = [], []
    saved = web.INTAKE_EVENTS
    web.INTAKE_EVENTS = fb
    try:
        with Harness() as t:
            h = t.h
            h.wfile = SseWfile(fail_after)
            if error is not BrokenPipeError:
                orig = h.wfile.write

                def write(b, orig=orig):
                    if h.wfile.writes >= fail_after:
                        raise error()
                    return orig(b)
                h.wfile.write = write
            h.send_response = lambda code: codes.append(code)
            h.send_header = lambda k, v: headers.append((k, v))
            h.end_headers = lambda: None
            h._intake_events()
            return dict(q=q, fb=fb, headers=headers, codes=codes, wfile=h.wfile,
                        text=h.wfile.data.decode(), state_reads=t.state_reads)
    finally:
        web.INTAKE_EVENTS = saved


def frames(text):
    return [f for f in text.split("\n\n") if f]


r = run_events(["kc-s24", "EMPTY", "gone-id", "kc-s24"], fail_after=4)
check(r["codes"] == [200], f"events 200 {r['codes']}")
check(("Content-Type", "text/event-stream") in r["headers"], f"event-stream {r['headers']}")
check(("Cache-Control", "no-store") in r["headers"], f"no-store {r['headers']}")
check(("X-Accel-Buffering", "no") in r["headers"], f"no proxy buffering {r['headers']}")
fs = frames(r["text"])
check(len(fs) == 4, f"hello, intake, ping, intake {fs}")
check(fs[0] == 'event: hello\ndata: {"sources": ["kc-s24"]}', f"hello first {fs[0]!r}")
ev1 = fs[1].split("\n")
check(ev1[0] == "event: intake" and ev1[1].startswith("data: "), f"intake event {fs[1]!r}")
view = _json.loads(ev1[1][len("data: "):])
check(view["id"] == "kc-s24" and view["connected"] is True and view["state"] == STATE
      and set(view) == {"id", "name", "connected", "state", "sampled_at"}, f"intake event carries the view {view}")
check(fs[2] == ": ping", f"timeout -> ping {fs[2]!r}")
check(fs[3].startswith("event: intake\n"), "vanished id skipped, next event sent")
check(r["state_reads"] == 2, f"view read per event, not for the vanished id {r['state_reads']}")
check(r["q"].timeouts and all(x == 15 for x in r["q"].timeouts), f"waits 15 s {r['q'].timeouts}")
check(r["wfile"].flushes >= 4, f"flushed after writes {r['wfile'].flushes}")
check(r["fb"].unsubscribed == [r["q"]], "BrokenPipe -> unsubscribed once")

r = run_events([], fail_after=1, error=ConnectionResetError)
check(frames(r["text"]) == ['event: hello\ndata: {"sources": ["kc-s24"]}'], f"reset on ping {r['text']!r}")
check(r["fb"].unsubscribed == [r["q"]], "ConnectionReset -> unsubscribed")

r = run_events([], fail_after=0)
check(r["text"] == "" and r["fb"].unsubscribed == [r["q"]], "client gone before hello -> unsubscribed")

check("intake_events" in web.HUB_FEATURES, "intake_events advertised in HUB_FEATURES")
check(isinstance(web.INTAKE_EVENTS, web.intake_events.Broadcaster), "module-level broadcaster")

# --- features -----------------------------------------------------------------
check("intake" in web.HUB_FEATURES, "intake advertised in HUB_FEATURES")


# --- routing ------------------------------------------------------------------
def route(method, path):
    seen = []
    h = web.Handler.__new__(web.Handler)
    h.path = path
    h._intake_list = lambda: seen.append(("list",))
    h._intake_state = lambda iid: seen.append(("state", iid))
    h._intake_stream = lambda iid: seen.append(("stream", iid))
    h._intake_command = lambda iid: seen.append(("command", iid))
    h._intake_events = lambda: seen.append(("events",))
    h._player_events = lambda: seen.append(("player events",))
    h.send_error = lambda code, *a: seen.append(("error", code))
    getattr(h, method)()
    return seen


check(route("do_GET", "/api/intake") == [("list",)], "GET /api/intake -> list")
check(route("do_GET", "/api/intake/events") == [("events",)], "GET events route")
check(route("do_GET", "/api/intake/events/state") == [("state", "events")], "4-segment routes unchanged by the events route")
check(route("do_GET", "/api/events") == [("player events",)], "GET player events route")
check(route("do_POST", "/api/intake/events") == [("error", 404)], "POST events -> 404")
check(route("do_GET", "/api/intake/kc-s24/state") == [("state", "kc-s24")], "GET state route")
check(route("do_GET", "/api/intake/kc-s24/stream.mp3?t=1") == [("stream", "kc-s24")], "GET stream route")
check(route("do_POST", "/api/intake/kc-s24/command") == [("command", "kc-s24")], "POST command route")
check(route("do_GET", "/api/intake/kc-s24/bogus") == [("error", 404)], "GET bogus -> 404")
check(route("do_GET", "/api/intake/kc-s24/command") == [("error", 404)], "GET command -> 404")
check(route("do_POST", "/api/intake/kc-s24/state") == [("error", 404)], "POST state -> 404")
check(route("do_GET", "/api/intake/kc-s24/state/extra") == [("error", 404)], "extra segment -> 404")

print(f"Ran {RAN}, failed {FAILED}")
sys.exit(1 if FAILED else 0)
