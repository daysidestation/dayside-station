#!/usr/bin/env python3
"""web.py prewarm surface: POST /api/prewarm {slot|color, content_id?} and the
`prewarm` feature.

Same harness style as test_web_repeat.py: no HTTP server, the handler is built
with Handler.__new__, its I/O and the daemon call are stubbed. What the daemon
does (one Connect, the cache fetch, the 10 s dedupe) is tests/test_prewarm.sh.

Run: python3 tests/test_web_prewarm.py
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


def hub_answer(applied, skipped, **extra):
    out = {"ok": True, "action": "prewarm", "applied": applied, "skipped": skipped,
           "applied_count": len(applied), "skipped_count": len(skipped)}
    out.update(extra)
    return "[12:00:00] [cmd] log line\n" + json.dumps(out) + "\n"


WARM = hub_answer(["test-a"], [], link="connecting", caching=True, deduped=False)


class Harness:
    def __init__(self, devices, body=None, stdout=None, raise_on_run=None):
        self.answers = []
        self.runs = []
        self.sent = []
        self.devices = devices
        self.body = body
        self.stdout = stdout if stdout is not None else WARM
        self.raise_on_run = raise_on_run
        h = web.Handler.__new__(web.Handler)

        def read_body():
            if isinstance(self.body, Exception):
                raise self.body
            return self.body
        h._read_body = read_body
        h._json = lambda data, status=200: self.answers.append((data, status))
        h.path = "/api/prewarm"
        self.h = h

    def run(self, argv, **kw):
        self.runs.append((argv, kw))
        if self.raise_on_run:
            raise self.raise_on_run
        return subprocess.CompletedProcess(argv, 0, stdout=self.stdout, stderr="")

    def mpv(self, sock, cmd):
        self.sent.append(cmd)
        return {"error": "success"}

    def __enter__(self):
        self._saved = (web.mpv_command, web.read_devices, web.subprocess.run)
        web.mpv_command = self.mpv
        web.read_devices = lambda: self.devices
        web.subprocess.run = self.run
        return self

    def __exit__(self, *a):
        web.mpv_command, web.read_devices, web.subprocess.run = self._saved

    def last(self):
        return self.answers[-1]


DEVICES = [{"slot": 5, "color": "test-a"},
           {"slot": 6, "color": "test-p", "wind_down": {"fallback_queue": "1"}}]
HUB = str(web.BASE / "playback-hub.sh")


def post(body, **kw):
    with Harness(DEVICES, body=body, **kw) as t:
        t.h.do_POST()
    return t


# --- 200: by slot, by color, with and without content_id ---------------------
t = post({"slot": 5})
check(t.last() == ({"ok": True, "slot": 5, "color": "test-a", "link": "connecting",
                    "caching": True, "deduped": False}, 200), f"slot 5 answer {t.last()}")
check(t.runs and t.runs[0][0] == [HUB, "cmd", "prewarm", "test-a"], f"goes through the daemon {t.runs}")
check(t.runs[0][1].get("timeout", 99) <= 15, f"bounded wait {t.runs[0][1]}")
check(t.sent == [], f"web never talks to mpv {t.sent}")

t = post({"color": "test-a", "content_id": "900"})
check(t.last()[1] == 200 and t.last()[0]["slot"] == 5, f"by color {t.last()}")
check(t.runs[0][0] == [HUB, "cmd", "prewarm", "test-a", "900"], f"content_id is the positional {t.runs}")

t = post({"slot": 5, "content_id": "plex:900"})
check(t.runs[0][0][-1] == "plex:900", f"plex: id passes to the daemon {t.runs}")

# --- link: false is cache only (the daemon's --link false); true/absent is the default
t = post({"slot": 5, "content_id": "900", "link": False})
check(t.runs[0][0] == [HUB, "cmd", "prewarm", "test-a", "900", "--link", "false"], f"link false reaches the daemon {t.runs}")
t = post({"slot": 5, "link": True})
check(t.runs[0][0] == [HUB, "cmd", "prewarm", "test-a"], f"link true is the default, no flag {t.runs}")
t = post({"slot": 5}, stdout=hub_answer(["test-a"], [], link="held", caching=False, deduped=False))
check(t.last()[0]["link"] == "held", f"held passes through {t.last()}")
for bad in ("false", 0, 1, None, "no"):
    t = post({"slot": 5, "link": bad})
    if bad is None:
        check(t.last()[1] == 200, f"link null is absent {t.last()}")
        continue
    check(t.last()[1] == 400 and not t.runs, f"link {bad!r} -> 400 {t.last()}")

# --- dedupe: the daemon's answer passes through -------------------------------
t = post({"slot": 5}, stdout=hub_answer(["test-a"], [], link="connected", caching=False, deduped=True))
check(t.last() == ({"ok": True, "slot": 5, "color": "test-a", "link": "connected",
                    "caching": False, "deduped": True}, 200), f"deduped answer {t.last()}")

# --- 400: bad bodies ----------------------------------------------------------
for bad in ([], "x", None, {}, {"slot": 0}, {"slot": -1}, {"slot": "5"}, {"slot": True}, {"slot": 5.5},
            {"color": ""}, {"color": 7}, {"slot": 5, "content_id": ""}, {"slot": 5, "content_id": 900},
            {"slot": 5, "content_id": "a b"}, {"slot": 5, "content_id": "x" * 200},
            {"slot": 5, "color": "test-p"}):
    t = post(bad)
    check(t.last()[1] == 400 and t.last()[0]["ok"] is False and not t.runs, f"rejects {bad!r}: {t.last()}")
t = post(ValueError("not json"))
check(t.last()[1] == 400 and not t.runs, f"invalid JSON -> 400 {t.last()}")

# --- 404: unknown slot / color ------------------------------------------------
for unknown in ({"slot": 9}, {"color": "test-zz"}):
    t = post(unknown)
    check(t.last()[1] == 404 and not t.runs, f"unknown {unknown} -> 404 {t.last()}")

# --- 409: a wind-down profile slot -------------------------------------------
ns = {"color": "test-p", "reason": "not_supported", "message": "x"}
t = post({"slot": 6}, stdout=hub_answer([], [ns]))
check(t.last() == ({"ok": False, "error": "not_supported"}, 409), f"profile slot -> 409 {t.last()}")

# --- 5xx: the daemon failed ----------------------------------------------------
fl = {"color": "test-a", "reason": "failed", "message": "x"}
t = post({"slot": 5}, stdout=hub_answer([], [fl]))
check(t.last()[1] == 500 and t.last()[0]["error"] == "failed", f"failed -> 500 {t.last()}")
t = post({"slot": 5}, raise_on_run=subprocess.TimeoutExpired("x", 15))
check(t.last()[1] == 504, f"timeout -> 504 {t.last()}")

# --- one telemetry event per call ---------------------------------------------
(web.TELEMETRY_DIR / "spool.jsonl").unlink(missing_ok=True)
post({"slot": 5, "content_id": "900"})
evs = spool_events()
check(len(evs) == 1 and evs[0]["event"] == "playback-hub.web.prewarm"
      and evs[0]["data"].get("link") == "connecting" and evs[0]["data"].get("content_id") == "900",
      f"prewarm spools one event {evs}")

# --- feature -------------------------------------------------------------------
check("prewarm" in web.HUB_FEATURES, "prewarm advertised in HUB_FEATURES")

print(f"Ran {RAN}, failed {FAILED}")
sys.exit(1 if FAILED else 0)
