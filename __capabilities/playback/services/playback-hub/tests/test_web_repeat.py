#!/usr/bin/env python3
"""web.py repeat surface: POST /api/playback/<slot>/repeat, /api/play's
`repeat` and `start_seconds`, the per-slot `repeat` status word and the
`repeat` feature.

Same harness style as test_web_remote.py: no HTTP server, the handler is built
with Handler.__new__, its I/O and the daemon call are stubbed.

Run: python3 tests/test_web_repeat.py
"""
import json
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import web  # noqa: E402

web.TELEMETRY_DIR = Path(tempfile.mkdtemp(prefix="hub-tel-"))

FAILED = 0
RAN = 0


def check(cond, msg):
    global FAILED, RAN
    RAN += 1
    if not cond:
        FAILED += 1
        print(f"  FAIL: {msg}")


def spool_events():
    p = web.TELEMETRY_DIR / "spool.jsonl"
    return [json.loads(line) for line in p.read_text().splitlines()] if p.exists() else []


def hub_answer(applied, skipped):
    return "[12:00:00] [cmd] log line\n" + json.dumps({
        "ok": True, "action": "repeat", "applied": applied, "skipped": skipped,
        "applied_count": len(applied), "skipped_count": len(skipped)}) + "\n"


class Harness:
    def __init__(self, slots_dir, devices, body=None, stdout=None):
        self.answers = []
        self.runs = []
        self.sent = []
        self.slots_dir = slots_dir
        self.devices = devices
        self.body = body or {}
        self.stdout = stdout if stdout is not None else hub_answer(["test-a"], [])
        h = web.Handler.__new__(web.Handler)
        h._read_body = lambda: self.body
        h._json = lambda data, status=200: self.answers.append((data, status))
        self.h = h

    def run(self, argv, **kw):
        self.runs.append((argv, kw))
        return subprocess.CompletedProcess(argv, 0, stdout=self.stdout, stderr="")

    def mpv(self, sock, cmd):
        self.sent.append(cmd)
        return {"error": "success"}

    def __enter__(self):
        self._saved = (web.mpv_command, web.read_devices, web.subprocess.run, web.SLOTS_DIR)
        web.mpv_command = self.mpv
        web.read_devices = lambda: self.devices
        web.subprocess.run = self.run
        web.SLOTS_DIR = self.slots_dir
        return self

    def __exit__(self, *a):
        web.mpv_command, web.read_devices, web.subprocess.run, web.SLOTS_DIR = self._saved

    def last(self):
        return self.answers[-1]


DEVICES = [{"slot": 5, "color": "test-a"},
           {"slot": 6, "color": "test-p", "wind_down": {"fallback_queue": "1"}}]
HUB = [*web.HUB_COMMAND]

with tempfile.TemporaryDirectory() as td:
    slots = Path(td)
    for n in (5, 6):
        (slots / str(n)).mkdir()

    # --- POST /api/playback/<slot>/repeat ---------------------------------
    for mode in ("off", "all", "one"):
        with Harness(slots, DEVICES, body={"mode": mode}) as t:
            t.h._playback(5, "repeat")
            check(t.last() == ({"ok": True, "mode": mode}, 200), f"repeat {mode} answer {t.last()}")
            check(t.runs and t.runs[0][0] == [*HUB, "repeat", "test-a", mode],
                  f"repeat {mode} goes through the daemon {t.runs}")
            check(t.sent == [], f"repeat {mode}: web never talks to mpv itself {t.sent}")
    for bad in ("forever", "", None, 1, True, ["one"], "ONE"):
        with Harness(slots, DEVICES, body={"mode": bad}) as t:
            t.h._playback(5, "repeat")
            check(t.last()[1] == 400 and t.last()[0]["ok"] is False and not t.runs,
                  f"repeat rejects {bad!r}: {t.last()}")
    with Harness(slots, DEVICES, body={"mode": "one"}) as t:
        t.h._playback(9, "repeat")
        check(t.last()[1] == 404 and not t.runs, f"repeat unknown slot -> 404 {t.last()}")
    ns = {"color": "test-p", "reason": "not_supported", "message": "x"}
    with Harness(slots, DEVICES, body={"mode": "one"}, stdout=hub_answer([], [ns])) as t:
        t.h._playback(6, "repeat")
        check(t.last() == ({"ok": False, "error": "not_supported"}, 409), f"profile slot -> 409 {t.last()}")
    fl = {"color": "test-a", "reason": "failed", "message": "x"}
    with Harness(slots, DEVICES, body={"mode": "one"}, stdout=hub_answer([], [fl])) as t:
        t.h._playback(5, "repeat")
        check(t.last()[1] == 500 and t.last()[0]["error"] == "failed", f"mpv refused -> 500 {t.last()}")
    (web.TELEMETRY_DIR / "spool.jsonl").unlink(missing_ok=True)
    with Harness(slots, DEVICES, body={"mode": "off"}) as t:
        t.h._playback(5, "repeat")
    evs = spool_events()
    check(len(evs) == 1 and evs[0]["event"] == "playback-hub.web.repeat"
          and evs[0]["data"].get("mode") == "off", f"repeat spools one event with the mode {evs}")

    # --- POST /api/playback/<slot>/shuffle --------------------------------
    for on, word in ((True, "on"), (False, "off")):
        with Harness(slots, DEVICES, body={"on": on}) as t:
            t.h._playback(5, "shuffle")
            check(t.last() == ({"ok": True, "on": on}, 200), f"shuffle {word} answer {t.last()}")
            check(t.runs and t.runs[0][0] == [*HUB, "shuffle", "test-a", word], f"shuffle {word} goes through the daemon {t.runs}")
    for bad in ("yes", None, 1):
        with Harness(slots, DEVICES, body={"on": bad}) as t:
            t.h._playback(5, "shuffle")
            check(t.last()[1] == 400 and not t.runs, f"shuffle rejects {bad!r}: {t.last()}")
    for reason in ("not_supported", "not_playing"):
        said = hub_answer([], [{"color": "test-a", "reason": reason, "message": "x"}])
        with Harness(slots, DEVICES, body={"on": True}, stdout=said) as t:
            t.h._playback(5, "shuffle")
            check(t.last() == ({"ok": False, "error": reason}, 409), f"shuffle {reason} -> 409 {t.last()}")
    check(web.slot_shuffle(slots / "5") is None, "no .shuffle -> not said")
    for text, answer in (('{"on": true}', True), ('{"on": false}', False), ('[]', None), ('{"on": 1}', None)):
        (slots / "5" / ".shuffle").write_text(text)
        check(web.slot_shuffle(slots / "5") is answer, f".shuffle {text} -> {answer}")

    # --- /api/play: repeat + start_seconds -----------------------------------
    play_out = hub_answer(["test-a"], [])

    def play(body):
        with Harness(slots, DEVICES, body=body, stdout=play_out) as t:
            t.h._post_play()
        return t

    t = play({"action": "play", "target": "test-a", "content_id": "1", "repeat": "one", "start_seconds": 95})
    argv = t.runs[-1][0]
    check(argv[argv.index("--repeat") + 1] == "one", f"repeat reaches the command line {argv}")
    check(argv[argv.index("--start-seconds") + 1] == "95", f"start_seconds reaches the command line {argv}")
    t = play({"action": "play", "target": "test-a", "content_id": "1", "start_seconds": 42.5})
    argv = t.runs[-1][0]
    check(argv[argv.index("--start-seconds") + 1] == "42.5", f"fractional start_seconds {argv}")
    t = play({"action": "play", "target": "test-a", "content_id": "1", "start_seconds": 0})
    argv = t.runs[-1][0]
    check(argv[argv.index("--start-seconds") + 1] == "0", f"zero start_seconds {argv}")
    t = play({"action": "play", "target": "test-a", "content_id": "1"})
    check("--repeat" not in t.runs[-1][0] and "--start-seconds" not in t.runs[-1][0],
          f"no repeat/start_seconds -> no flags {t.runs[-1][0]}")
    for bad in ("forever", 3, True, ""):
        (web.TELEMETRY_DIR / "spool.jsonl").unlink(missing_ok=True)
        t = play({"action": "play", "target": "test-a", "content_id": "1", "repeat": bad})
        check(t.last()[1] == 200 and "--repeat" not in t.runs[-1][0], f"bad repeat {bad!r} ignored, play goes on")
        e = spool_events()[-1]
        check("repeat_ignored" in e["data"], f"bad repeat {bad!r} noted on the event {e['data']}")
    for bad in (-1, "10", True, float("nan"), float("inf")):
        (web.TELEMETRY_DIR / "spool.jsonl").unlink(missing_ok=True)
        t = play({"action": "play", "target": "test-a", "content_id": "1", "start_seconds": bad})
        check(t.last()[1] == 200 and "--start-seconds" not in t.runs[-1][0],
              f"bad start_seconds {bad!r} ignored, play goes on")
        e = spool_events()[-1]
        check("start_seconds_ignored" in e["data"], f"bad start_seconds {bad!r} noted {e['data']}")

    # --- status + features -------------------------------------------------------
    check(web.slot_repeat(slots / "5") == "all", "no .repeat -> all")
    (slots / "5" / ".repeat").write_text("one\n")
    check(web.slot_repeat(slots / "5") == "one", ".repeat one -> one")
    (slots / "5" / ".repeat").write_text("sideways\n")
    check(web.slot_repeat(slots / "5") == "all", "garbage .repeat -> all")
    check(web.slot_repeat(slots / "nope") == "all", "missing slot dir -> all")
    check("repeat" in web.HUB_FEATURES, "repeat advertised in HUB_FEATURES")

# slot_status carries the word (device with no BT, no player).
with tempfile.TemporaryDirectory() as td:
    slots = Path(td)
    (slots / "5").mkdir()
    (slots / "5" / ".repeat").write_text("off\n")
    saved = (web.SLOTS_DIR, web.is_connected)
    web.SLOTS_DIR = slots
    web.is_connected = lambda mac: False
    try:
        st = web.slot_status({"slot": 5, "color": "test-a", "mac": "mac-test-5", "name": "speaker-test"})
        check(st.get("repeat") == "off", f"slot status repeat {st.get('repeat')!r}")
        (slots / "5" / ".repeat").unlink()
        st = web.slot_status({"slot": 5, "color": "test-a", "mac": "mac-test-5", "name": "speaker-test"})
        check(st.get("repeat") == "all", f"slot status default repeat {st.get('repeat')!r}")
        check(st.get("repeat_supported") is True, f"plain lane supports repeat {st.get('repeat_supported')!r}")
        st = web.slot_status({"slot": 5, "color": "test-p", "mac": "mac-test-5", "name": "speaker-test",
                              "wind_down": {"fallback_queue": "1"}})
        check(st.get("repeat_supported") is False, f"profile lane refuses repeat {st.get('repeat_supported')!r}")
    finally:
        web.SLOTS_DIR, web.is_connected = saved

print(f"Ran {RAN}, failed {FAILED}")
sys.exit(1 if FAILED else 0)
